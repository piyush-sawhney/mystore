from __future__ import annotations

import json
import uuid
from typing import Any

from psycopg import AsyncConnection
from psycopg.types.json import Jsonb
from psycopg_pool import AsyncConnectionPool

from app.db.context import admin_transaction
from app.errors import AppError
from app.middleware.auth import AuthUser

_SORTS = {
    "newest": "m.created_at DESC, m.id DESC",
    "oldest": "m.created_at ASC, m.id ASC",
    "gmv": "u.gmv_paise_total DESC NULLS LAST",
    "revenue": "revenue_collected_paise DESC NULLS LAST",
    "name": "m.display_name ASC",
}

def _audit_json(value: Any) -> Jsonb:
    """JSONB that tolerates datetimes coming back from Postgres rows."""
    return Jsonb(value, dumps=lambda item: json.dumps(item, default=str))


async def _require_merchant(conn: AsyncConnection, merchant_id: uuid.UUID) -> None:
    row = await (
        await conn.execute("SELECT 1 FROM merchants WHERE id = %s", (merchant_id,))
    ).fetchone()
    if row is None:
        raise AppError(404, "MERCHANT_NOT_FOUND", "Merchant not found", "Check the id.")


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


async def list_merchants(
    pool: AsyncConnectionPool,
    user: AuthUser,
    *,
    q: str | None,
    status: str | None,
    plan_code: str | None,
    attention: str | None,
    sort: str,
    limit: int,
    offset: int,
) -> dict[str, Any]:
    ensure_platform_admin(user)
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
            "s.plan_code = 'micro_free' AND COALESCE(q.quarterly_accepted_orders, 0) >= 8"
        )
    elif attention == "dormant":
        # Activated (>=10 accepted orders ever) but silent for 30+ days.
        clauses.append(
            "EXISTS (SELECT 1 FROM merchant_usage_snapshots u2 "
            "WHERE u2.merchant_id = m.id AND u2.orders_accepted_total >= 10 "
            "AND u2.last_order_at < now() - interval '30 days')"
        )
    where = " AND ".join(clauses)
    # The count query only needs the resolver join for the near_cap filter.
    count_join = (
        "LEFT JOIN app.admin_quarterly_accepted_orders() q ON q.merchant_id = m.id"
        if attention == "near_cap"
        else ""
    )
    # Trial endings are the most urgent queue, whatever the requested sort.
    order = (
        "s.trial_ends_at ASC, m.id ASC"
        if attention == "trial_ending"
        else _SORTS.get(sort, _SORTS["newest"])
    )
    async with admin_transaction(pool, user_id=user.user_id) as conn:
        rows = await (
            await conn.execute(
                f"""
                SELECT m.id, m.slug, m.display_name, m.status, m.currency, m.timezone,
                       m.created_at, m.updated_at,
                       s.plan_code, s.billing_interval,
                       s.status AS subscription_status, s.trial_ends_at,
                       s.current_period_end, s.comp_until, s.comp_plan_code,
                       s.extra_staff_seats,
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
                SELECT id, actor_user_id, action, details, created_at
                FROM admin_audit_log
                WHERE target_merchant_id = %s
                ORDER BY created_at DESC, id DESC
                LIMIT 50
                """,
                (merchant_id,),
            )
        ).fetchall()
    return {
        "merchant": dict(merchant),
        "subscription": dict(subscription) if subscription else None,
        "usage": dict(usage) if usage else None,
        "audit": [dict(row) for row in audit],
    }


async def update_merchant_entitlements(
    pool: AsyncConnectionPool,
    user: AuthUser,
    merchant_id: uuid.UUID,
    payload: dict[str, Any],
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
        await conn.execute(
            """
            INSERT INTO admin_audit_log (actor_user_id, action, target_merchant_id, details)
            VALUES (%s, 'update_entitlements', %s, %s)
            """,
            (
                user.user_id,
                merchant_id,
                _audit_json({"before": dict(existing), "after": values}),
            ),
        )
    return dict(row) if row else {}


async def record_manual_payment(
    pool: AsyncConnectionPool,
    user: AuthUser,
    merchant_id: uuid.UUID,
    payload: dict[str, Any],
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
        await conn.execute(
            """
            INSERT INTO admin_audit_log (actor_user_id, action, target_merchant_id, details)
            VALUES (%s, 'manual_payment', %s, %s)
            """,
            (
                user.user_id,
                merchant_id,
                _audit_json(
                    {
                        "amount_paise": int(payload["amount_paise"]),
                        "plan_code": payload["plan_code"],
                        "billing_interval": payload["billing_interval"],
                        "utr": payload["utr"],
                        "note": payload.get("note"),
                        "invoice_id": str(row["id"]) if row else None,
                    }
                ),
            ),
        )
    return dict(row) if row else {}


async def extend_subscription(
    pool: AsyncConnectionPool,
    user: AuthUser,
    merchant_id: uuid.UUID,
    *,
    days: int,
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
        await conn.execute(
            """
            INSERT INTO admin_audit_log (actor_user_id, action, target_merchant_id, details)
            VALUES (%s, 'extend_subscription', %s, %s)
            """,
            (
                user.user_id,
                merchant_id,
                _audit_json(
                    {
                        "days": days,
                        "plan_code": row["plan_code"],
                        "status": row["status"],
                        "trial_ends_at": row["trial_ends_at"],
                        "current_period_end": row["current_period_end"],
                    }
                ),
            ),
        )
    return dict(row)


async def set_extra_seats(
    pool: AsyncConnectionPool,
    user: AuthUser,
    merchant_id: uuid.UUID,
    *,
    seats: int,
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
        await conn.execute(
            """
            INSERT INTO admin_audit_log (actor_user_id, action, target_merchant_id, details)
            VALUES (%s, 'set_extra_seats', %s, %s)
            """,
            (
                user.user_id,
                merchant_id,
                _audit_json({"seats": seats, "plan_code": row["plan_code"]}),
            ),
        )
    return dict(row)


async def set_storage_packs(
    pool: AsyncConnectionPool,
    user: AuthUser,
    merchant_id: uuid.UUID,
    *,
    packs: int,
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
        await conn.execute(
            """
            INSERT INTO admin_audit_log (actor_user_id, action, target_merchant_id, details)
            VALUES (%s, 'set_storage_packs', %s, %s)
            """,
            (
                user.user_id,
                merchant_id,
                _audit_json({"packs": packs, "plan_code": row["plan_code"]}),
            ),
        )
    return dict(row)


async def set_merchant_status(    pool: AsyncConnectionPool,
    user: AuthUser,
    merchant_id: uuid.UUID,
    *,
    status: str,
    reason: str | None,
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
        await conn.execute(
            """
            INSERT INTO admin_audit_log (actor_user_id, action, target_merchant_id, details)
            VALUES (%s, 'set_merchant_status', %s, %s)
            """,
            (user.user_id, merchant_id, _audit_json({"status": status, "reason": reason})),
        )
    return {"status": row["status"]}


async def platform_stats(pool: AsyncConnectionPool, user: AuthUser) -> dict[str, Any]:
    """Platform-wide counts and sums for the overview (no tenant rows)."""
    ensure_platform_admin(user)
    async with admin_transaction(pool, user_id=user.user_id) as conn:
        row = await (
            await conn.execute("SELECT * FROM app.admin_platform_stats()")
        ).fetchone()
    return dict(row) if row else {}


async def daily_series(pool: AsyncConnectionPool, user: AuthUser) -> list[dict[str, Any]]:
    """60 days of new shops / revenue / accepted orders per day (frontend shows last 30 vs prior 30)."""
    ensure_platform_admin(user)
    async with admin_transaction(pool, user_id=user.user_id) as conn:
        rows = await (
            await conn.execute("SELECT * FROM app.admin_daily_series()")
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


async def list_audit(
    pool: AsyncConnectionPool,
    user: AuthUser,
    *,
    merchant_id: uuid.UUID | None,
    action: str | None,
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
    where = " AND ".join(clauses)
    async with admin_transaction(pool, user_id=user.user_id) as conn:
        rows = await (
            await conn.execute(
                f"""
                SELECT id, actor_user_id, action, target_merchant_id, details, created_at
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
    return {
        "items": [dict(row) for row in rows],
        "total": int(total["c"] if total else 0),
        "limit": limit,
        "offset": offset,
    }
