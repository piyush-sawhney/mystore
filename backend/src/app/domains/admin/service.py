from __future__ import annotations

import csv
import io
import json
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

from psycopg import AsyncConnection
from psycopg import errors as pg_errors
from psycopg.types.json import Jsonb
from psycopg_pool import AsyncConnectionPool

from app.db.context import admin_transaction
from app.domains.billing.entitlements import resolve_effective_entitlements
from app.errors import AppError
from app.middleware.auth import AuthUser

_SORT_COLUMNS = {
    "gmv": "u.gmv_paise_total",
    "revenue": "revenue_collected_paise",
    "name": "m.display_name",
    "orders": "COALESCE(u.orders_accepted_total, 0)",
    "last_order": "u.last_order_at",
    "trial_end": "s.trial_ends_at",
    "period_end": "s.current_period_end",
}

_FORCED_FEATURE_KEYS = (
    "gst_invoicing",
    "cost_price",
    "message_templates_edit",
    "recurring_bills",
    "money_tasks",
)
_FORCED_FEATURE_LIST = ", ".join(f"'{key}'" for key in _FORCED_FEATURE_KEYS)
_OVERRIDDEN_SQL = (
    "s.plan_limits IS NOT NULL AND jsonb_typeof(s.plan_limits) = 'object' "
    "AND EXISTS (SELECT 1 FROM jsonb_object_keys(s.plan_limits) AS k "
    f"WHERE k NOT IN ({_FORCED_FEATURE_LIST}))"
)

_AUTH_EVENT_GROUPS: tuple[tuple[str, tuple[str, ...]], ...] = (
    ("logins", ("login",)),
    ("login_failures", ("login_failed",)),
    ("mfa_verifies", ("mfa_verify",)),
    ("mfa_failures", ("mfa_verify_failed",)),
    ("registrations", ("register",)),
    ("password_resets", ("password_reset",)),
    ("passkey_events", ("passkey_added", "passkey_removed")),
    ("session_revocations", ("session_revoked", "logout_all")),
    ("rate_limited", ("rate_limited",)),
    ("admin_access_denied", ("admin_access_denied",)),
)

_BURST_WARNING_THRESHOLD = 20


def _audit_json(value: Any) -> Jsonb:
    """JSONB that tolerates datetimes coming back from Postgres rows."""
    return Jsonb(value, dumps=lambda item: json.dumps(item, default=str))


def _iso(value: Any) -> Any:
    if isinstance(value, datetime):
        return value.isoformat()
    return value


async def _require_merchant(conn: AsyncConnection, merchant_id: uuid.UUID) -> None:
    row = await (
        await conn.execute("SELECT 1 FROM merchants WHERE id = %s", (merchant_id,))
    ).fetchone()
    if row is None:
        raise AppError(404, "MERCHANT_NOT_FOUND", "Merchant not found", "Check the id.")


async def _write_audit(
    conn: AsyncConnection,
    *,
    user: AuthUser,
    action: str,
    merchant_id: uuid.UUID | None,
    details: dict[str, Any],
    actor_ip: str | None = None,
    actor_user_agent: str | None = None,
) -> None:
    await conn.execute(
        """
        INSERT INTO admin_audit_log
            (actor_user_id, action, target_merchant_id, details, actor_ip, actor_user_agent)
        VALUES (%s, %s, %s, %s, %s::inet, %s)
        """,
        (
            user.user_id,
            action,
            merchant_id,
            _audit_json(details),
            actor_ip or None,
            (actor_user_agent or "")[:300] or None,
        ),
    )


def ensure_platform_admin(user: AuthUser) -> None:
    if not user.is_platform_admin:
        raise AppError(
            403,
            "ADMIN_FORBIDDEN",
            "Admin access required",
            "This account is not a platform administrator.",
        )


def ensure_admin_mfa(user: AuthUser) -> None:
    """The admin surface needs an enrolled authenticator AND a session that
    actually passed it - a session stolen before MFA was enabled stays out."""
    if not user.mfa_enabled:
        raise AppError(
            403,
            "ADMIN_MFA_REQUIRED",
            "Two-factor authentication required",
            "Set up Google Authenticator for this account first.",
        )
    if not user.session_mfa_verified:
        raise AppError(
            403,
            "ADMIN_MFA_REQUIRED",
            "Two-factor authentication required",
            "Sign in again with your authenticator code.",
        )


def _order_clause(sort: str, sort_dir: str | None, attention: str | None) -> str:
    if attention == "trial_ending" and sort == "newest":
        return "s.trial_ends_at ASC NULLS LAST, m.id ASC"
    if sort in ("newest", "oldest"):
        direction = "DESC" if sort == "newest" else "ASC"
        if sort_dir:
            direction = sort_dir.upper()
        return f"m.created_at {direction}, m.id {direction}"
    if sort == "name":
        direction = (sort_dir or "asc").upper()
        return f"m.display_name {direction}, m.id ASC"
    column = _SORT_COLUMNS.get(sort, _SORT_COLUMNS["gmv"])
    direction = (sort_dir or "desc").upper()
    return f"{column} {direction} NULLS LAST, m.id DESC"


def _merchant_filters(
    *,
    q: str | None,
    status: str | None,
    plan_code: str | None,
    attention: str | None,
) -> tuple[str, list[Any]]:
    clauses = ["1 = 1"]
    params: list[Any] = []
    if q:
        clauses.append("(m.slug ILIKE %s OR m.display_name ILIKE %s)")
        like = f"%{q.strip()}%"
        params.extend([like, like])
    if status:
        clauses.append("m.status = %s")
        params.append(status)
    if plan_code:
        clauses.append("s.plan_code = %s")
        params.append(plan_code)
    if attention == "trial_ending":
        clauses.append(
            "s.status = 'trialing' AND s.trial_ends_at BETWEEN now() AND now() + interval '7 days'"
        )
    elif attention == "grace":
        clauses.append("s.status = 'grace_period'")
    elif attention == "paying":
        clauses.append("s.plan_code IN ('base_qtr_v1', 'base_yr_v1') AND s.status = 'active'")
    elif attention == "suspended":
        clauses.append("m.status = 'suspended'")
    elif attention == "renewing":
        clauses.append(
            "s.plan_code IN ('base_qtr_v1', 'base_yr_v1') AND s.status = 'active' "
            "AND s.current_period_end BETWEEN now() AND now() + interval '7 days'"
        )
    elif attention == "near_cap":
        # Micro-free shops within 2 orders of the quarterly cap (default 10): upgrade-ready.
        # q is app.admin_quarterly_accepted_orders() (0069): app_admin has no
        # grant on orders, so the count must come from that resolver.
        clauses.append(
            "s.plan_code = 'micro_free' AND COALESCE(q.quarterly_accepted_orders, 0) >= "
            "GREATEST((SELECT micro_free_order_cap FROM platform_billing_config WHERE id) - 2, 1)"
        )
    elif attention == "dormant":
        # Activated (>=10 accepted orders ever) but silent for 30+ days.
        clauses.append(
            "EXISTS (SELECT 1 FROM merchant_usage_snapshots u2 "
            "WHERE u2.merchant_id = m.id AND u2.orders_accepted_total >= 10 "
            "AND u2.last_order_at < now() - interval '30 days')"
        )
    elif attention == "comped":
        clauses.append("s.comp_until IS NOT NULL AND s.comp_until > now()")
    elif attention == "overridden":
        clauses.append(_OVERRIDDEN_SQL)
    elif attention == "new_7d":
        clauses.append("m.created_at >= now() - interval '7 days'")
    return " AND ".join(clauses), params


async def list_merchants(
    pool: AsyncConnectionPool,
    user: AuthUser,
    *,
    q: str | None,
    status: str | None,
    plan_code: str | None,
    attention: str | None,
    sort: str,
    sort_dir: str | None = None,
    limit: int,
    offset: int,
) -> dict[str, Any]:
    ensure_platform_admin(user)
    where, params = _merchant_filters(
        q=q, status=status, plan_code=plan_code, attention=attention
    )
    # The count query only needs the resolver join for the near_cap filter.
    count_join = (
        "LEFT JOIN app.admin_quarterly_accepted_orders() q ON q.merchant_id = m.id"
        if attention == "near_cap"
        else ""
    )
    order = _order_clause(sort, sort_dir, attention)
    async with admin_transaction(pool, user_id=user.user_id) as conn:
        rows = await (
            await conn.execute(
                f"""
                SELECT m.id, m.slug, m.display_name, m.status, m.currency, m.timezone,
                       m.created_at, m.updated_at,
                       s.plan_code, s.billing_interval,
                       s.status AS subscription_status, s.trial_ends_at,
                       s.current_period_end, s.comp_until, s.comp_plan_code,
                       s.extra_staff_seats, s.extra_storage_packs,
                       (s.comp_until IS NOT NULL AND s.comp_until > now()) AS comp_active,
                       ({_OVERRIDDEN_SQL}) AS has_overrides,
                       COALESCE(u.orders_accepted_total, 0) AS orders_accepted_total,
                       COALESCE(u.gmv_paise_total, 0) AS gmv_paise_total,
                       COALESCE(u.active_items, 0) AS active_items,
                       COALESCE(u.manual_orders_this_month, 0) AS manual_orders_this_month,
                       COALESCE(u.khata_debits_this_month, 0) AS khata_debits_this_month,
                       u.last_order_at,
                       (SELECT COALESCE(sum(gross_amount_paise), 0) FROM billing_invoices bi
                         WHERE bi.merchant_id = m.id AND bi.status = 'paid')
                           AS revenue_collected_paise,
                       COALESCE(q.quarterly_accepted_orders, 0) AS quarterly_accepted_orders
                FROM merchants m
                LEFT JOIN merchant_subscriptions s ON s.merchant_id = m.id
                LEFT JOIN merchant_usage_snapshots u ON u.merchant_id = m.id
                LEFT JOIN app.admin_quarterly_accepted_orders() q ON q.merchant_id = m.id
                WHERE {where}
                ORDER BY {order}
                LIMIT %s OFFSET %s
                """,
                [*params, limit, offset],
            )
        ).fetchall()
        total = await (
            await conn.execute(
                f"""
                SELECT count(*) AS c
                FROM merchants m
                LEFT JOIN merchant_subscriptions s ON s.merchant_id = m.id
                {count_join}
                WHERE {where}
                """,
                params,
            )
        ).fetchone()
    return {
        "items": [dict(row) for row in rows],
        "total": int(total["c"] if total else 0),
        "limit": limit,
        "offset": offset,
    }


def _csv_cell(value: Any) -> str:
    if value is None:
        return ""
    text = value.isoformat() if hasattr(value, "isoformat") else str(value)
    # Spreadsheet formula injection guard for free-text columns.
    if text[:1] in ("=", "+", "-", "@"):
        return "'" + text
    return text


async def export_merchants_csv(
    pool: AsyncConnectionPool,
    user: AuthUser,
    *,
    q: str | None,
    status: str | None,
    plan_code: str | None,
    attention: str | None,
    sort: str,
    sort_dir: str | None = None,
    actor_ip: str | None = None,
    actor_user_agent: str | None = None,
) -> str:
    """CSV of the currently filtered shop list (first 5,000 rows), audited."""
    ensure_platform_admin(user)
    where, params = _merchant_filters(
        q=q, status=status, plan_code=plan_code, attention=attention
    )
    order = _order_clause(sort, sort_dir, attention)
    async with admin_transaction(pool, user_id=user.user_id) as conn:
        rows = await (
            await conn.execute(
                f"""
                SELECT m.id, m.slug, m.display_name, m.status,
                       s.plan_code, s.status AS subscription_status,
                       s.trial_ends_at, s.current_period_end, s.comp_until,
                       s.extra_staff_seats, s.extra_storage_packs,
                       COALESCE(u.orders_accepted_total, 0) AS orders_accepted_total,
                       COALESCE(q.quarterly_accepted_orders, 0) AS quarterly_accepted_orders,
                       COALESCE(u.gmv_paise_total, 0) AS gmv_paise_total,
                       (SELECT COALESCE(sum(gross_amount_paise), 0) FROM billing_invoices bi
                         WHERE bi.merchant_id = m.id AND bi.status = 'paid')
                           AS revenue_collected_paise,
                       COALESCE(u.active_items, 0) AS active_items,
                       u.last_order_at, m.created_at
                FROM merchants m
                LEFT JOIN merchant_subscriptions s ON s.merchant_id = m.id
                LEFT JOIN merchant_usage_snapshots u ON u.merchant_id = m.id
                LEFT JOIN app.admin_quarterly_accepted_orders() q ON q.merchant_id = m.id
                WHERE {where}
                ORDER BY {order}
                LIMIT 5000
                """,
                params,
            )
        ).fetchall()
        await _write_audit(
            conn,
            user=user,
            action="export_merchants",
            merchant_id=None,
            details={
                "filters": {
                    "q": q,
                    "status": status,
                    "plan_code": plan_code,
                    "attention": attention,
                    "sort": sort,
                    "sort_dir": sort_dir,
                },
                "rows": len(rows),
            },
            actor_ip=actor_ip,
            actor_user_agent=actor_user_agent,
        )
    columns = [
        "id",
        "slug",
        "display_name",
        "status",
        "plan_code",
        "subscription_status",
        "trial_ends_at",
        "current_period_end",
        "comp_until",
        "extra_staff_seats",
        "extra_storage_packs",
        "orders_accepted_total",
        "quarterly_accepted_orders",
        "gmv_paise_total",
        "revenue_collected_paise",
        "active_items",
        "last_order_at",
        "created_at",
    ]
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(columns)
    for row in rows:
        writer.writerow([_csv_cell(row[column]) for column in columns])
    return buffer.getvalue()


async def merchant_detail(
    pool: AsyncConnectionPool, user: AuthUser, merchant_id: uuid.UUID
) -> dict[str, Any]:
    ensure_platform_admin(user)
    async with admin_transaction(pool, user_id=user.user_id) as conn:
        merchant = await (
            await conn.execute(
                """
                SELECT id, slug, display_name, status, currency, timezone,
                       created_at, updated_at
                FROM merchants WHERE id = %s
                """,
                (merchant_id,),
            )
        ).fetchone()
        if merchant is None:
            raise AppError(404, "MERCHANT_NOT_FOUND", "Merchant not found", "Check the id.")
        subscription = await (
            await conn.execute(
                "SELECT * FROM merchant_subscriptions WHERE merchant_id = %s",
                (merchant_id,),
            )
        ).fetchone()
        usage = await (
            await conn.execute(
                "SELECT * FROM merchant_usage_snapshots WHERE merchant_id = %s",
                (merchant_id,),
            )
        ).fetchone()
        audit = await (
            await conn.execute(
                """
                SELECT id, actor_user_id, action, details, created_at,
                       host(actor_ip) AS actor_ip, actor_user_agent
                FROM admin_audit_log
                WHERE target_merchant_id = %s
                ORDER BY created_at DESC, id DESC
                LIMIT 50
                """,
                (merchant_id,),
            )
        ).fetchall()
        usage_aggregates = await (
            await conn.execute(
                "SELECT * FROM app.admin_merchant_usage(%s)", (merchant_id,)
            )
        ).fetchone()
        platform_row = await (
            await conn.execute(
                """
                SELECT trial_days, trial_bonus_days, trial_bonus_orders,
                       micro_free_order_cap, micro_free_storage_mb,
                       is_gst_registered, gst_rate_bps
                FROM platform_billing_config WHERE id
                """
            )
        ).fetchone()
        invoices = await (
            await conn.execute(
                """
                SELECT id, payment_purpose, target_plan_code, target_interval,
                       status, gross_amount_paise, subtotal_paise,
                       net_payable_paise, payment_method,
                       razorpay_payment_id, platform_invoice_number,
                       paid_at, created_at
                FROM billing_invoices
                WHERE merchant_id = %s
                ORDER BY created_at DESC, id DESC
                LIMIT 50
                """,
                (merchant_id,),
            )
        ).fetchall()
        credit_rows = await (
            await conn.execute(
                """
                SELECT id, delta_paise, source, note, created_by, created_at
                FROM billing_credit_ledger
                WHERE merchant_id = %s
                ORDER BY created_at DESC, id DESC
                LIMIT 50
                """,
                (merchant_id,),
            )
        ).fetchall()
        credit_balance = await (
            await conn.execute(
                """
                SELECT COALESCE(sum(delta_paise), 0) AS balance
                FROM billing_credit_ledger WHERE merchant_id = %s
                """,
                (merchant_id,),
            )
        ).fetchone()
        plan_defaults = await (
            await conn.execute(
                """
                SELECT plan_code, billing_interval, display_name,
                       base_price_paise, included_seats, included_storage_mb,
                       default_limits
                FROM billing_plans
                WHERE is_active = true AND kind = 'base'
                ORDER BY sort_order ASC, plan_code ASC
                """
            )
        ).fetchall()

    platform_defaults = dict(platform_row) if platform_row else {}
    aggregates = dict(usage_aggregates) if usage_aggregates else {}
    entitlements = None
    if subscription:
        entitlement = resolve_effective_entitlements(
            dict(subscription),
            active_seats_count=int(aggregates.get("seats_active") or 0),
            quarterly_accepted_orders=int(
                aggregates.get("quarterly_accepted_orders") or 0
            ),
            storage_bytes_used=int(aggregates.get("storage_bytes_used") or 0),
            micro_free_order_cap=int(platform_defaults.get("micro_free_order_cap") or 10),
            micro_free_storage_mb=int(platform_defaults.get("micro_free_storage_mb") or 25),
        )
        entitlements = entitlement.as_dict()
        entitlements["max_storage_bytes"] = entitlement.max_storage_bytes
    return {
        "merchant": dict(merchant),
        "subscription": dict(subscription) if subscription else None,
        "usage": dict(usage) if usage else None,
        "audit": [dict(row) for row in audit],
        "usage_aggregates": aggregates,
        "entitlements": entitlements,
        "invoices": [dict(row) for row in invoices],
        "credit_ledger": [dict(row) for row in credit_rows],
        "credit_balance_paise": int(credit_balance["balance"] if credit_balance else 0),
        "plan_defaults": [dict(row) for row in plan_defaults],
        "platform_defaults": platform_defaults,
    }


async def update_merchant_entitlements(
    pool: AsyncConnectionPool,
    user: AuthUser,
    merchant_id: uuid.UUID,
    payload: dict[str, Any],
    *,
    actor_ip: str | None = None,
    actor_user_agent: str | None = None,
) -> dict[str, Any]:
    ensure_platform_admin(user)
    values = dict(payload)
    if not values:
        raise AppError(
            422, "ADMIN_NO_CHANGES", "Nothing to update", "Change at least one field."
        )
    async with admin_transaction(pool, user_id=user.user_id) as conn:
        existing = await (
            await conn.execute(
                """
                SELECT m.id, s.comp_until, s.comp_plan_code, s.plan_limits, s.override_notes
                FROM merchants m
                LEFT JOIN merchant_subscriptions s ON s.merchant_id = m.id
                WHERE m.id = %s
                """,
                (merchant_id,),
            )
        ).fetchone()
        if existing is None:
            raise AppError(404, "MERCHANT_NOT_FOUND", "Merchant not found", "Check the id.")
        assignments = []
        params: list[Any] = []
        for column in ("comp_until", "comp_plan_code", "plan_limits", "override_notes"):
            if column in values:
                assignments.append(f"{column} = %s")
                value = values[column]
                if column == "plan_limits":
                    params.append(Jsonb(value if value is not None else {}))
                else:
                    params.append(value)
        params.append(merchant_id)
        row = await (
            await conn.execute(
                f"""
                UPDATE merchant_subscriptions
                   SET {", ".join(assignments)}
                 WHERE merchant_id = %s
                RETURNING *
                """,
                params,
            )
        ).fetchone()
        await _write_audit(
            conn,
            user=user,
            action="update_entitlements",
            merchant_id=merchant_id,
            details={"before": dict(existing), "after": values},
            actor_ip=actor_ip,
            actor_user_agent=actor_user_agent,
        )
    return dict(row) if row else {}


async def record_manual_payment(
    pool: AsyncConnectionPool,
    user: AuthUser,
    merchant_id: uuid.UUID,
    payload: dict[str, Any],
    *,
    actor_ip: str | None = None,
    actor_user_agent: str | None = None,
) -> dict[str, Any]:
    """Pilot bridge: record a bank/UPI transfer while Razorpay KYC is pending."""
    ensure_platform_admin(user)
    async with admin_transaction(pool, user_id=user.user_id) as conn:
        exists = await (
            await conn.execute(
                "SELECT 1 FROM merchants WHERE id = %s", (merchant_id,)
            )
        ).fetchone()
        if exists is None:
            raise AppError(404, "MERCHANT_NOT_FOUND", "Merchant not found", "Check the id.")
        row = await (
            await conn.execute(
                """
                SELECT * FROM app.admin_record_manual_payment(
                    %s, %s, %s, %s, %s, %s, %s
                )
                """,
                (
                    merchant_id,
                    int(payload["amount_paise"]),
                    payload["plan_code"],
                    payload["billing_interval"],
                    payload["utr"],
                    payload.get("note"),
                    user.user_id,
                ),
            )
        ).fetchone()
        await _write_audit(
            conn,
            user=user,
            action="manual_payment",
            merchant_id=merchant_id,
            details={
                "amount_paise": int(payload["amount_paise"]),
                "plan_code": payload["plan_code"],
                "billing_interval": payload["billing_interval"],
                "utr": payload["utr"],
                "note": payload.get("note"),
                "invoice_id": str(row["id"]) if row else None,
            },
            actor_ip=actor_ip,
            actor_user_agent=actor_user_agent,
        )
    return dict(row) if row else {}


async def extend_subscription(
    pool: AsyncConnectionPool,
    user: AuthUser,
    merchant_id: uuid.UUID,
    *,
    days: int,
    actor_ip: str | None = None,
    actor_user_agent: str | None = None,
) -> dict[str, Any]:
    """Add days to the running trial or paid period (support gesture)."""
    ensure_platform_admin(user)
    async with admin_transaction(pool, user_id=user.user_id) as conn:
        await _require_merchant(conn, merchant_id)
        row = await (
            await conn.execute(
                "SELECT * FROM app.admin_extend_subscription(%s, %s)",
                (merchant_id, days),
            )
        ).fetchone()
        await _write_audit(
            conn,
            user=user,
            action="extend_subscription",
            merchant_id=merchant_id,
            details={
                "days": days,
                "plan_code": row["plan_code"],
                "status": row["status"],
                "trial_ends_at": row["trial_ends_at"],
                "current_period_end": row["current_period_end"],
            },
            actor_ip=actor_ip,
            actor_user_agent=actor_user_agent,
        )
    return dict(row)


async def set_extra_seats(
    pool: AsyncConnectionPool,
    user: AuthUser,
    merchant_id: uuid.UUID,
    *,
    seats: int,
    actor_ip: str | None = None,
    actor_user_agent: str | None = None,
) -> dict[str, Any]:
    ensure_platform_admin(user)
    async with admin_transaction(pool, user_id=user.user_id) as conn:
        await _require_merchant(conn, merchant_id)
        row = await (
            await conn.execute(
                "SELECT * FROM app.admin_set_extra_seats(%s, %s)",
                (merchant_id, seats),
            )
        ).fetchone()
        await _write_audit(
            conn,
            user=user,
            action="set_extra_seats",
            merchant_id=merchant_id,
            details={"seats": seats, "plan_code": row["plan_code"]},
            actor_ip=actor_ip,
            actor_user_agent=actor_user_agent,
        )
    return dict(row)


async def set_storage_packs(
    pool: AsyncConnectionPool,
    user: AuthUser,
    merchant_id: uuid.UUID,
    *,
    packs: int,
    actor_ip: str | None = None,
    actor_user_agent: str | None = None,
) -> dict[str, Any]:
    ensure_platform_admin(user)
    async with admin_transaction(pool, user_id=user.user_id) as conn:
        await _require_merchant(conn, merchant_id)
        row = await (
            await conn.execute(
                "SELECT * FROM app.admin_set_storage_packs(%s, %s)",
                (merchant_id, packs),
            )
        ).fetchone()
        await _write_audit(
            conn,
            user=user,
            action="set_storage_packs",
            merchant_id=merchant_id,
            details={"packs": packs, "plan_code": row["plan_code"]},
            actor_ip=actor_ip,
            actor_user_agent=actor_user_agent,
        )
    return dict(row)


async def set_merchant_status(
    pool: AsyncConnectionPool,
    user: AuthUser,
    merchant_id: uuid.UUID,
    *,
    status: str,
    reason: str | None,
    actor_ip: str | None = None,
    actor_user_agent: str | None = None,
) -> dict[str, Any]:
    ensure_platform_admin(user)
    async with admin_transaction(pool, user_id=user.user_id) as conn:
        await _require_merchant(conn, merchant_id)
        row = await (
            await conn.execute(
                "SELECT app.admin_set_merchant_status(%s, %s) AS status",
                (merchant_id, status),
            )
        ).fetchone()
        await _write_audit(
            conn,
            user=user,
            action="set_merchant_status",
            merchant_id=merchant_id,
            details={"status": status, "reason": reason},
            actor_ip=actor_ip,
            actor_user_agent=actor_user_agent,
        )
    return {"status": row["status"]}


async def change_plan(
    pool: AsyncConnectionPool,
    user: AuthUser,
    merchant_id: uuid.UUID,
    *,
    plan_code: str,
    period_end: datetime | None,
    days: int | None,
    reason: str,
    actor_ip: str | None = None,
    actor_user_agent: str | None = None,
) -> dict[str, Any]:
    """Direct plan override (audited, no invoice). Money received must be
    recorded through record_manual_payment instead."""
    ensure_platform_admin(user)
    now = datetime.now(UTC)
    resolved_end: datetime | None
    if period_end is not None:
        resolved_end = period_end
    elif days is not None:
        resolved_end = now + timedelta(days=days)
    else:
        resolved_end = None
    if resolved_end is not None and resolved_end <= now:
        raise AppError(
            422,
            "ADMIN_PERIOD_INVALID",
            "Invalid period end",
            "Choose a date in the future.",
        )
    async with admin_transaction(pool, user_id=user.user_id) as conn:
        await _require_merchant(conn, merchant_id)
        before = await (
            await conn.execute(
                """
                SELECT plan_code, billing_interval, status, trial_ends_at,
                       current_period_end, comp_until, comp_plan_code
                FROM merchant_subscriptions WHERE merchant_id = %s
                """,
                (merchant_id,),
            )
        ).fetchone()
        if before is None:
            raise AppError(
                404, "SUBSCRIPTION_NOT_FOUND", "Subscription not found", "Shop has no subscription row."
            )
        row = await (
            await conn.execute(
                "SELECT * FROM app.admin_set_subscription_plan(%s, %s, %s)",
                (merchant_id, plan_code, resolved_end),
            )
        ).fetchone()
        await _write_audit(
            conn,
            user=user,
            action="change_plan",
            merchant_id=merchant_id,
            details={
                "reason": reason,
                "plan_code": plan_code,
                "period_end": resolved_end,
                "before": {
                    key: _iso(value) for key, value in dict(before).items()
                },
                "after": {
                    "plan_code": row["plan_code"],
                    "billing_interval": row["billing_interval"],
                    "status": row["status"],
                    "trial_ends_at": _iso(row["trial_ends_at"]),
                    "current_period_end": _iso(row["current_period_end"]),
                },
            },
            actor_ip=actor_ip,
            actor_user_agent=actor_user_agent,
        )
    return dict(row)


async def reset_overrides(
    pool: AsyncConnectionPool,
    user: AuthUser,
    merchant_id: uuid.UUID,
    *,
    reason: str,
    actor_ip: str | None = None,
    actor_user_agent: str | None = None,
) -> dict[str, Any]:
    ensure_platform_admin(user)
    async with admin_transaction(pool, user_id=user.user_id) as conn:
        await _require_merchant(conn, merchant_id)
        before = await (
            await conn.execute(
                """
                SELECT comp_until, comp_plan_code, plan_limits, override_notes,
                       extra_staff_seats, extra_storage_packs
                FROM merchant_subscriptions WHERE merchant_id = %s
                """,
                (merchant_id,),
            )
        ).fetchone()
        if before is None:
            raise AppError(
                404, "SUBSCRIPTION_NOT_FOUND", "Subscription not found", "Shop has no subscription row."
            )
        row = await (
            await conn.execute(
                "SELECT * FROM app.admin_reset_overrides(%s)", (merchant_id,)
            )
        ).fetchone()
        await _write_audit(
            conn,
            user=user,
            action="reset_overrides",
            merchant_id=merchant_id,
            details={
                "reason": reason,
                "before": {key: _iso(value) for key, value in dict(before).items()},
                "after": {
                    "extra_staff_seats": row["extra_staff_seats"],
                    "extra_storage_packs": row["extra_storage_packs"],
                },
            },
            actor_ip=actor_ip,
            actor_user_agent=actor_user_agent,
        )
    return dict(row)


async def adjust_credit(
    pool: AsyncConnectionPool,
    user: AuthUser,
    merchant_id: uuid.UUID,
    *,
    delta_paise: int,
    note: str,
    actor_ip: str | None = None,
    actor_user_agent: str | None = None,
) -> dict[str, Any]:
    ensure_platform_admin(user)
    async with admin_transaction(pool, user_id=user.user_id) as conn:
        await _require_merchant(conn, merchant_id)
        row = await (
            await conn.execute(
                "SELECT * FROM app.admin_adjust_credit(%s, %s, %s)",
                (merchant_id, delta_paise, note),
            )
        ).fetchone()
        await _write_audit(
            conn,
            user=user,
            action="adjust_credit",
            merchant_id=merchant_id,
            details={
                "delta_paise": delta_paise,
                "note": note,
                "ledger_id": str(row["id"]) if row else None,
            },
            actor_ip=actor_ip,
            actor_user_agent=actor_user_agent,
        )
    return dict(row) if row else {}


_DB_ADMIN_ERRORS: dict[str, tuple[int, str, str, str]] = {
    "ACCESS_DENIED": (
        403,
        "ADMIN_FORBIDDEN",
        "Admin access required",
        "This account is not a platform administrator.",
    ),
    "CONTROL_KEY_INVALID": (
        422,
        "CONTROL_KEY_INVALID",
        "Unknown control",
        "Choose a supported platform control.",
    ),
    "CONTROL_REASON_REQUIRED": (
        422,
        "CONTROL_REASON_REQUIRED",
        "Reason required",
        "Give a reason of at least 3 characters.",
    ),
    "ITEM_NOT_FOUND": (
        404,
        "ITEM_NOT_FOUND",
        "Item not found",
        "The item may have been deleted.",
    ),
    "ITEM_BLOCK_REASON_INVALID": (
        422,
        "ITEM_BLOCK_REASON_INVALID",
        "Invalid reason",
        "Choose a supported policy category.",
    ),
    "ITEM_BLOCK_MESSAGE_REQUIRED": (
        422,
        "ITEM_BLOCK_MESSAGE_REQUIRED",
        "Message required",
        "Write a short message for the shop.",
    ),
    "ITEM_BLOCK_NOTE_TOO_LONG": (
        422,
        "ITEM_BLOCK_NOTE_TOO_LONG",
        "Note too long",
        "Keep the internal note under 2,000 characters.",
    ),
    "UNBLOCK_REASON_REQUIRED": (
        422,
        "UNBLOCK_REASON_REQUIRED",
        "Reason required",
        "Give a reason of at least 3 characters.",
    ),
    "ITEM_NOT_BLOCKED": (
        409,
        "ITEM_NOT_BLOCKED",
        "Item is not blocked",
        "Refresh — the block may already have been lifted.",
    ),
}


def _raise_admin_db_error(exc: pg_errors.RaiseException) -> None:
    message = (exc.diag.message_primary or str(exc).splitlines()[0] or "").strip()
    mapped = _DB_ADMIN_ERRORS.get(message)
    if mapped is None:
        raise exc
    status_code, code, title, detail = mapped
    raise AppError(status_code, code, title, detail) from exc


async def list_platform_controls(
    pool: AsyncConnectionPool, user: AuthUser
) -> list[dict[str, Any]]:
    ensure_platform_admin(user)
    async with admin_transaction(pool, user_id=user.user_id) as conn:
        rows = await (
            await conn.execute(
                """
                SELECT key, enabled, reason, updated_by, updated_at
                FROM platform_controls
                ORDER BY key
                """
            )
        ).fetchall()
    return [dict(row) for row in rows]


async def set_platform_control(
    pool: AsyncConnectionPool,
    user: AuthUser,
    control_key: str,
    *,
    enabled: bool,
    reason: str,
    actor_ip: str | None = None,
    actor_user_agent: str | None = None,
) -> dict[str, Any]:
    """Flip a platform kill switch and record who did it and why."""
    ensure_platform_admin(user)
    async with admin_transaction(pool, user_id=user.user_id) as conn:
        before = await (
            await conn.execute(
                "SELECT enabled FROM platform_controls WHERE key = %s", (control_key,)
            )
        ).fetchone()
        row = None
        try:
            row = await (
                await conn.execute(
                    "SELECT * FROM app.admin_set_platform_control(%s, %s, %s)",
                    (control_key, enabled, reason),
                )
            ).fetchone()
        except pg_errors.RaiseException as exc:
            _raise_admin_db_error(exc)
        await _write_audit(
            conn,
            user=user,
            action="set_platform_control",
            merchant_id=None,
            details={
                "key": control_key,
                "before": {"enabled": bool(before["enabled"]) if before else None},
                "after": {"enabled": bool(row["enabled"]) if row else enabled},
                "reason": reason,
            },
            actor_ip=actor_ip,
            actor_user_agent=actor_user_agent,
        )
    return dict(row) if row else {}


async def list_admin_items(
    pool: AsyncConnectionPool,
    user: AuthUser,
    *,
    q: str | None,
    merchant_id: uuid.UUID | None,
    block_status: str,
    limit: int,
    offset: int,
) -> dict[str, Any]:
    ensure_platform_admin(user)
    async with admin_transaction(pool, user_id=user.user_id) as conn:
        rows = await (
            await conn.execute(
                "SELECT * FROM app.admin_list_items(%s, %s, %s, %s, %s)",
                (q, merchant_id, block_status, limit, offset),
            )
        ).fetchall()
    items = [dict(row) for row in rows]
    total = int(items[0]["total"]) if items else 0
    for item in items:
        item.pop("total", None)
    return {"items": items, "total": total, "limit": limit, "offset": offset}


async def block_admin_item(
    pool: AsyncConnectionPool,
    user: AuthUser,
    item_id: uuid.UUID,
    *,
    reason_code: str,
    merchant_message: str,
    internal_note: str | None,
    actor_ip: str | None = None,
    actor_user_agent: str | None = None,
) -> dict[str, Any]:
    ensure_platform_admin(user)
    async with admin_transaction(pool, user_id=user.user_id) as conn:
        row = None
        try:
            row = await (
                await conn.execute(
                    "SELECT * FROM app.admin_block_item(%s, %s, %s, %s)",
                    (item_id, reason_code, merchant_message, internal_note),
                )
            ).fetchone()
        except pg_errors.RaiseException as exc:
            _raise_admin_db_error(exc)
        assert row is not None
        await _write_audit(
            conn,
            user=user,
            action="block_item",
            merchant_id=row["merchant_id"],
            details={
                "item_id": str(item_id),
                "reason_code": reason_code,
                "merchant_message": merchant_message,
                "internal_note": internal_note,
            },
            actor_ip=actor_ip,
            actor_user_agent=actor_user_agent,
        )
    return dict(row) if row else {}


async def unblock_admin_item(
    pool: AsyncConnectionPool,
    user: AuthUser,
    item_id: uuid.UUID,
    *,
    reason: str,
    actor_ip: str | None = None,
    actor_user_agent: str | None = None,
) -> dict[str, Any]:
    ensure_platform_admin(user)
    async with admin_transaction(pool, user_id=user.user_id) as conn:
        row = None
        try:
            row = await (
                await conn.execute(
                    "SELECT * FROM app.admin_unblock_item(%s, %s)", (item_id, reason)
                )
            ).fetchone()
        except pg_errors.RaiseException as exc:
            _raise_admin_db_error(exc)
        assert row is not None
        await _write_audit(
            conn,
            user=user,
            action="unblock_item",
            merchant_id=row["merchant_id"],
            details={"item_id": str(item_id), "reason": reason},
            actor_ip=actor_ip,
            actor_user_agent=actor_user_agent,
        )
    return dict(row) if row else {}


def _report_bounds(
    since: datetime | None, until: datetime | None
) -> tuple[datetime, datetime]:
    end = until or datetime.now(UTC)
    start = since or end - timedelta(days=30)
    if start >= end:
        raise AppError(
            422,
            "REPORT_RANGE_INVALID",
            "Invalid date range",
            "The start of the range must be before the end.",
        )
    return start, end


async def _shop_report_rows(
    conn: AsyncConnection,
    *,
    since: datetime,
    until: datetime,
    q: str | None,
    status: str,
    limit: int,
    offset: int,
) -> list[Any]:
    return await (
        await conn.execute(
            "SELECT * FROM app.admin_shop_report(%s, %s, %s, %s, %s, %s)",
            (since, until, q, status, limit, offset),
        )
    ).fetchall()


async def shop_report(
    pool: AsyncConnectionPool,
    user: AuthUser,
    *,
    since: datetime | None,
    until: datetime | None,
    q: str | None,
    status: str,
    limit: int,
    offset: int,
) -> dict[str, Any]:
    ensure_platform_admin(user)
    start, end = _report_bounds(since, until)
    async with admin_transaction(pool, user_id=user.user_id) as conn:
        rows = await _shop_report_rows(
            conn, since=start, until=end, q=q, status=status, limit=limit, offset=offset
        )
    items = [dict(row) for row in rows]
    total = int(items[0]["total"]) if items else 0
    for item in items:
        item.pop("total", None)
    return {
        "items": items,
        "total": total,
        "limit": limit,
        "offset": offset,
        "since": _iso(start),
        "until": _iso(end),
    }


async def _item_report_rows(
    conn: AsyncConnection,
    *,
    since: datetime,
    until: datetime,
    q: str | None,
    merchant_id: uuid.UUID | None,
    block_status: str,
    limit: int,
    offset: int,
) -> list[Any]:
    return await (
        await conn.execute(
            "SELECT * FROM app.admin_item_report(%s, %s, %s, %s, %s, %s, %s)",
            (since, until, q, merchant_id, block_status, limit, offset),
        )
    ).fetchall()


async def item_report(
    pool: AsyncConnectionPool,
    user: AuthUser,
    *,
    since: datetime | None,
    until: datetime | None,
    q: str | None,
    merchant_id: uuid.UUID | None,
    block_status: str,
    limit: int,
    offset: int,
) -> dict[str, Any]:
    ensure_platform_admin(user)
    start, end = _report_bounds(since, until)
    async with admin_transaction(pool, user_id=user.user_id) as conn:
        rows = await _item_report_rows(
            conn,
            since=start,
            until=end,
            q=q,
            merchant_id=merchant_id,
            block_status=block_status,
            limit=limit,
            offset=offset,
        )
    items = [dict(row) for row in rows]
    total = int(items[0]["total"]) if items else 0
    for item in items:
        item.pop("total", None)
    return {
        "items": items,
        "total": total,
        "limit": limit,
        "offset": offset,
        "since": _iso(start),
        "until": _iso(end),
    }


def _rows_to_csv(rows: list[Any], columns: list[str]) -> str:
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(columns)
    for row in rows:
        item = dict(row)
        writer.writerow([_csv_cell(item.get(column)) for column in columns])
    return buffer.getvalue()


async def export_shop_report_csv(
    pool: AsyncConnectionPool,
    user: AuthUser,
    *,
    since: datetime | None,
    until: datetime | None,
    q: str | None,
    status: str,
    actor_ip: str | None = None,
    actor_user_agent: str | None = None,
) -> str:
    ensure_platform_admin(user)
    start, end = _report_bounds(since, until)
    async with admin_transaction(pool, user_id=user.user_id) as conn:
        rows = await _shop_report_rows(
            conn, since=start, until=end, q=q, status=status, limit=5000, offset=0
        )
        await _write_audit(
            conn,
            user=user,
            action="export_report_shops",
            merchant_id=None,
            details={
                "filters": {
                    "since": _iso(start),
                    "until": _iso(end),
                    "q": q,
                    "status": status,
                },
                "rows": len(rows),
            },
            actor_ip=actor_ip,
            actor_user_agent=actor_user_agent,
        )
    columns = [
        "merchant_id",
        "slug",
        "display_name",
        "status",
        "plan_code",
        "subscription_status",
        "created_at",
        "orders_count",
        "gmv_paise",
        "revenue_paise",
        "active_items",
        "blocked_items",
        "last_order_at",
    ]
    return _rows_to_csv(rows, columns)


async def export_item_report_csv(
    pool: AsyncConnectionPool,
    user: AuthUser,
    *,
    since: datetime | None,
    until: datetime | None,
    q: str | None,
    merchant_id: uuid.UUID | None,
    block_status: str,
    actor_ip: str | None = None,
    actor_user_agent: str | None = None,
) -> str:
    ensure_platform_admin(user)
    start, end = _report_bounds(since, until)
    async with admin_transaction(pool, user_id=user.user_id) as conn:
        rows = await _item_report_rows(
            conn,
            since=start,
            until=end,
            q=q,
            merchant_id=merchant_id,
            block_status=block_status,
            limit=5000,
            offset=0,
        )
        await _write_audit(
            conn,
            user=user,
            action="export_report_items",
            merchant_id=None,
            details={
                "filters": {
                    "since": _iso(start),
                    "until": _iso(end),
                    "q": q,
                    "merchant_id": str(merchant_id) if merchant_id else None,
                    "block_status": block_status,
                },
                "rows": len(rows),
            },
            actor_ip=actor_ip,
            actor_user_agent=actor_user_agent,
        )
    columns = [
        "item_id",
        "merchant_id",
        "merchant_name",
        "item_name",
        "category_name",
        "visibility",
        "is_blocked",
        "block_reason_code",
        "orders_count",
        "units_sold",
        "sales_paise",
        "last_sold_at",
    ]
    return _rows_to_csv(rows, columns)


async def platform_stats(pool: AsyncConnectionPool, user: AuthUser) -> dict[str, Any]:
    """Platform-wide counts and sums for the overview (no tenant rows)."""
    ensure_platform_admin(user)
    async with admin_transaction(pool, user_id=user.user_id) as conn:
        row = await (
            await conn.execute("SELECT * FROM app.admin_platform_stats()")
        ).fetchone()
    return dict(row) if row else {}


async def daily_series(
    pool: AsyncConnectionPool, user: AuthUser, *, days: int = 60
) -> list[dict[str, Any]]:
    """Daily new shops / revenue / accepted orders (frontend picks its window)."""
    ensure_platform_admin(user)
    async with admin_transaction(pool, user_id=user.user_id) as conn:
        rows = await (
            await conn.execute("SELECT * FROM app.admin_daily_series(%s)", (days,))
        ).fetchall()
    return [dict(row) for row in rows]


async def growth_metrics(
    pool: AsyncConnectionPool,
    user: AuthUser,
) -> dict[str, Any]:
    """Activation and weekly-habit KPIs for the founder dashboard."""
    ensure_platform_admin(user)
    async with admin_transaction(pool, user_id=user.user_id) as conn:
        # Aggregates over tenant tables live in a SECURITY DEFINER resolver:
        # app_admin has no grants on orders/slot_bookings by design.
        row = await (
            await conn.execute("SELECT * FROM app.admin_growth_metrics()")
        ).fetchone()
        # Trial -> paid conversion: of shops whose trial has ended, the share
        # with at least one paid platform invoice.
        conv = await (
            await conn.execute(
                """
                SELECT count(*) AS finished,
                       count(*) FILTER (
                           WHERE EXISTS (
                               SELECT 1 FROM billing_invoices bi
                               WHERE bi.merchant_id = s.merchant_id AND bi.status = 'paid'
                           )
                       ) AS converted
                FROM merchant_subscriptions s
                WHERE s.trial_ends_at IS NOT NULL AND s.trial_ends_at < now()
                """
            )
        ).fetchone()
    cohort_size = int(row["cohort_size"]) if row else 0
    activated = int(row["activated"]) if row else 0
    weekly = int(row["weekly_habit"]) if row else 0
    finished = int(conv["finished"]) if conv else 0
    converted = int(conv["converted"]) if conv else 0
    return {
        "window_days": 90,
        "cohort_size": cohort_size,
        "activated": activated,
        "activation_rate_pct": round(activated * 100 / cohort_size, 1) if cohort_size else 0.0,
        "weekly_active_habit_pct": round(weekly * 100 / activated, 1) if activated else 0.0,
        "trial_finished": finished,
        "trial_converted": converted,
        "paid_conversion_pct": round(converted * 100 / finished, 1) if finished else 0.0,
        "definition": {
            "activated": "10 accepted orders within 90 days of signup (the trial quarter)",
            "weekly_habit": "activated merchants with 3+ orders/bookings in the last 7 days",
        },
    }


async def _list_admins(conn: AsyncConnection) -> list[dict[str, Any]]:
    rows = await (
        await conn.execute("SELECT * FROM app.admin_list_admins()")
    ).fetchall()
    return [dict(row) for row in rows]


async def list_admins(
    pool: AsyncConnectionPool, user: AuthUser
) -> list[dict[str, Any]]:
    ensure_platform_admin(user)
    async with admin_transaction(pool, user_id=user.user_id) as conn:
        admins = await _list_admins(conn)
    for admin in admins:
        admin["is_you"] = str(admin["id"]) == str(user.user_id)
    return admins


async def plans_overview(pool: AsyncConnectionPool, user: AuthUser) -> dict[str, Any]:
    """Active plan catalog + platform billing defaults for the override forms."""
    ensure_platform_admin(user)
    async with admin_transaction(pool, user_id=user.user_id) as conn:
        plans = await (
            await conn.execute(
                """
                SELECT plan_code, billing_interval, display_name,
                       base_price_paise, included_seats, included_storage_mb,
                       period_days, default_limits
                FROM billing_plans
                WHERE is_active = true
                ORDER BY sort_order ASC, plan_code ASC
                """
            )
        ).fetchall()
        config = await (
            await conn.execute(
                """
                SELECT trial_days, trial_bonus_days, trial_bonus_orders,
                       micro_free_order_cap, micro_free_storage_mb,
                       is_gst_registered, gst_rate_bps,
                       updated_at
                FROM platform_billing_config WHERE id
                """
            )
        ).fetchone()
    return {
        "plans": [dict(row) for row in plans],
        "config": dict(config) if config else {},
    }


async def list_audit(
    pool: AsyncConnectionPool,
    user: AuthUser,
    *,
    merchant_id: uuid.UUID | None,
    action: str | None,
    actor_user_id: uuid.UUID | None = None,
    since: datetime | None = None,
    until: datetime | None = None,
    limit: int,
    offset: int,
) -> dict[str, Any]:
    ensure_platform_admin(user)
    clauses = ["1 = 1"]
    params: list[Any] = []
    if merchant_id:
        clauses.append("target_merchant_id = %s")
        params.append(merchant_id)
    if action:
        clauses.append("action = %s")
        params.append(action)
    if actor_user_id:
        clauses.append("actor_user_id = %s")
        params.append(actor_user_id)
    if since:
        clauses.append("created_at >= %s")
        params.append(since)
    if until:
        clauses.append("created_at <= %s")
        params.append(until)
    where = " AND ".join(clauses)
    async with admin_transaction(pool, user_id=user.user_id) as conn:
        rows = await (
            await conn.execute(
                f"""
                SELECT id, actor_user_id, action, target_merchant_id, details,
                       created_at, host(actor_ip) AS actor_ip, actor_user_agent
                FROM admin_audit_log
                WHERE {where}
                ORDER BY created_at DESC, id DESC
                LIMIT %s OFFSET %s
                """,
                [*params, limit, offset],
            )
        ).fetchall()
        total = await (
            await conn.execute(
                f"SELECT count(*) AS c FROM admin_audit_log WHERE {where}", params
            )
        ).fetchone()
        admins = await _list_admins(conn)
    actor_emails = {str(admin["id"]): admin["email"] for admin in admins}
    items = []
    for row in rows:
        item = dict(row)
        item["actor_email"] = actor_emails.get(str(item.get("actor_user_id")))
        items.append(item)
    return {
        "items": items,
        "total": int(total["c"] if total else 0),
        "limit": limit,
        "offset": offset,
    }


async def export_audit_csv(
    pool: AsyncConnectionPool,
    user: AuthUser,
    *,
    merchant_id: uuid.UUID | None,
    action: str | None,
    actor_user_id: uuid.UUID | None = None,
    since: datetime | None = None,
    until: datetime | None = None,
    actor_ip: str | None = None,
    actor_user_agent: str | None = None,
) -> str:
    """CSV of the filtered admin audit log (first 10,000 rows), audited."""
    ensure_platform_admin(user)
    clauses = ["1 = 1"]
    params: list[Any] = []
    if merchant_id:
        clauses.append("target_merchant_id = %s")
        params.append(merchant_id)
    if action:
        clauses.append("action = %s")
        params.append(action)
    if actor_user_id:
        clauses.append("actor_user_id = %s")
        params.append(actor_user_id)
    if since:
        clauses.append("created_at >= %s")
        params.append(since)
    if until:
        clauses.append("created_at <= %s")
        params.append(until)
    where = " AND ".join(clauses)
    async with admin_transaction(pool, user_id=user.user_id) as conn:
        rows = await (
            await conn.execute(
                f"""
                SELECT id, created_at, action, actor_user_id, target_merchant_id,
                       host(actor_ip) AS actor_ip, details
                FROM admin_audit_log
                WHERE {where}
                ORDER BY created_at DESC, id DESC
                LIMIT 10000
                """,
                params,
            )
        ).fetchall()
        admins = await _list_admins(conn)
        actor_emails = {str(admin["id"]): admin["email"] for admin in admins}
        await _write_audit(
            conn,
            user=user,
            action="export_audit",
            merchant_id=None,
            details={
                "filters": {
                    "merchant_id": str(merchant_id) if merchant_id else None,
                    "action": action,
                    "actor_user_id": str(actor_user_id) if actor_user_id else None,
                    "since": _iso(since),
                    "until": _iso(until),
                },
                "rows": len(rows),
            },
            actor_ip=actor_ip,
            actor_user_agent=actor_user_agent,
        )
    columns = [
        "id",
        "created_at",
        "action",
        "actor_user_id",
        "actor_email",
        "target_merchant_id",
        "actor_ip",
        "details",
    ]
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(columns)
    for row in rows:
        item = dict(row)
        item["actor_email"] = actor_emails.get(str(item.get("actor_user_id")))
        item["details"] = json.dumps(item.get("details") or {}, default=str)
        writer.writerow([_csv_cell(item.get(column)) for column in columns])
    return buffer.getvalue()


def _auth_counts(row: Any) -> dict[str, int]:
    if row is None:
        return {name: 0 for name, _ in _AUTH_EVENT_GROUPS}
    return {name: int(row[name] or 0) for name, _ in _AUTH_EVENT_GROUPS}


async def _auth_counts_since(
    conn: AsyncConnection, interval: str
) -> dict[str, int]:
    selects = []
    for name, events in _AUTH_EVENT_GROUPS:
        placeholders = ", ".join(["%s"] * len(events))
        selects.append(
            f"count(*) FILTER (WHERE event IN ({placeholders})) AS {name}"
        )
    params: list[Any] = []
    for _, events in _AUTH_EVENT_GROUPS:
        params.extend(events)
    params.append(interval)
    row = await (
        await conn.execute(
            f"""
            SELECT {", ".join(selects)}
            FROM auth_events
            WHERE created_at >= now() - %s::interval
            """,
            params,
        )
    ).fetchone()
    return _auth_counts(row)


def _auth_event_dict(row: Any) -> dict[str, Any]:
    item = dict(row)
    email_hash = item.pop("email_hash", None)
    item["email_hash_prefix"] = email_hash[:8] if email_hash else None
    return item


async def list_auth_events(
    pool: AsyncConnectionPool,
    user: AuthUser,
    *,
    event: str | None,
    since: datetime | None,
    until: datetime | None,
    ip: str | None,
    limit: int,
    offset: int,
) -> dict[str, Any]:
    ensure_platform_admin(user)
    clauses = ["1 = 1"]
    params: list[Any] = []
    if event:
        clauses.append("e.event = %s")
        params.append(event)
    if since:
        clauses.append("e.created_at >= %s")
        params.append(since)
    if until:
        clauses.append("e.created_at <= %s")
        params.append(until)
    if ip:
        clauses.append("host(e.ip_address) = %s")
        params.append(ip.strip())
    where = " AND ".join(clauses)
    async with admin_transaction(pool, user_id=user.user_id) as conn:
        rows = await (
            await conn.execute(
                f"""
                SELECT e.id, e.event, host(e.ip_address) AS ip_address,
                       e.user_agent, e.email_hash, e.metadata, e.created_at
                FROM auth_events e
                WHERE {where}
                ORDER BY e.created_at DESC, e.id DESC
                LIMIT %s OFFSET %s
                """,
                [*params, limit, offset],
            )
        ).fetchall()
        total = await (
            await conn.execute(
                f"SELECT count(*) AS c FROM auth_events e WHERE {where}", params
            )
        ).fetchone()
    return {
        "items": [_auth_event_dict(row) for row in rows],
        "total": int(total["c"] if total else 0),
        "limit": limit,
        "offset": offset,
    }


async def security_overview(
    pool: AsyncConnectionPool, user: AuthUser, settings: Any
) -> dict[str, Any]:
    ensure_platform_admin(user)
    async with admin_transaction(pool, user_id=user.user_id) as conn:
        admins = await _list_admins(conn)
        last_24h = await _auth_counts_since(conn, "24 hours")
        last_7d = await _auth_counts_since(conn, "7 days")
        last_30d = await _auth_counts_since(conn, "30 days")
        last_hour_row = await (
            await conn.execute(
                """
                SELECT count(*) AS failures
                FROM auth_events
                WHERE event = 'login_failed'
                  AND created_at >= now() - interval '1 hour'
                """
            )
        ).fetchone()
        top_ips = await (
            await conn.execute(
                """
                SELECT host(ip_address) AS ip_address, count(*) AS failures
                FROM auth_events
                WHERE event = 'login_failed'
                  AND created_at >= now() - interval '24 hours'
                GROUP BY 1
                ORDER BY 2 DESC, 1 ASC NULLS LAST
                LIMIT 10
                """
            )
        ).fetchall()
        recent = await (
            await conn.execute(
                """
                SELECT id, event, host(ip_address) AS ip_address,
                       user_agent, email_hash, metadata, created_at
                FROM auth_events
                ORDER BY created_at DESC, id DESC
                LIMIT 25
                """
            )
        ).fetchall()
    for admin in admins:
        admin["is_you"] = str(admin["id"]) == str(user.user_id)
    failed_last_hour = int(last_hour_row["failures"] or 0) if last_hour_row else 0
    allowlist = list(getattr(settings, "admin_allowed_cidr_list", []) or [])
    return {
        "posture": {
            "app_env": str(getattr(settings, "app_env", "development")),
            "admin_host_configured": bool(getattr(settings, "admin_host", None)),
            "admin_host": getattr(settings, "admin_host", None),
            "network_allowlist_configured": bool(allowlist),
            "network_allowlist_count": len(allowlist),
            "admin_rate_limit_per_minute": int(
                getattr(settings, "admin_rate_limit_per_minute", 120)
            ),
            "auth_rate_limit_enabled": bool(
                getattr(settings, "auth_rate_limit_enabled", True)
            ),
            "mfa_secret_key_configured": bool(
                getattr(settings, "mfa_secret_key", None)
            ),
        },
        "admins": admins,
        "metrics": {
            "last_24h": last_24h,
            "last_7d": last_7d,
            "last_30d": last_30d,
        },
        "top_failed_ips": [dict(row) for row in top_ips],
        "recent_events": [_auth_event_dict(row) for row in recent],
        "failed_logins_last_hour": failed_last_hour,
        "burst_warning": failed_last_hour >= _BURST_WARNING_THRESHOLD,
    }
