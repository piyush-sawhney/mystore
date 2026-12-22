from __future__ import annotations

import uuid
from typing import Any

from psycopg.types.json import Jsonb
from psycopg_pool import AsyncConnectionPool

from app.db.context import admin_transaction
from app.errors import AppError
from app.middleware.auth import AuthUser

_SORTS = {
    "newest": "m.created_at DESC, m.id DESC",
    "oldest": "m.created_at ASC, m.id ASC",
    "gmv": "u.gmv_paise_total DESC NULLS LAST",
    "name": "m.display_name ASC",
}


def ensure_platform_admin(user: AuthUser) -> None:
    if not user.is_platform_admin:
        raise AppError(
            403,
            "ADMIN_FORBIDDEN",
            "Admin access required",
            "This account is not a platform administrator.",
        )


async def list_merchants(
    pool: AsyncConnectionPool,
    user: AuthUser,
    *,
    q: str | None,
    status: str | None,
    plan_code: str | None,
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
    where = " AND ".join(clauses)
    order = _SORTS.get(sort, _SORTS["newest"])
    async with admin_transaction(pool, user_id=user.user_id) as conn:
        rows = await (
            await conn.execute(
                f"""
                SELECT m.id, m.slug, m.display_name, m.status, m.currency, m.timezone,
                       m.created_at, m.updated_at,
                       s.plan_code, s.billing_interval,
                       s.status AS subscription_status, s.trial_ends_at,
                       s.current_period_end, s.comp_until, s.comp_plan_code,
                       COALESCE(u.orders_confirmed_total, 0) AS orders_confirmed_total,
                       COALESCE(u.gmv_paise_total, 0) AS gmv_paise_total,
                       COALESCE(u.active_items, 0) AS active_items,
                       COALESCE(u.manual_orders_this_month, 0) AS manual_orders_this_month,
                       COALESCE(u.khata_debits_this_month, 0) AS khata_debits_this_month,
                       u.last_order_at
                FROM merchants m
                LEFT JOIN merchant_subscriptions s ON s.merchant_id = m.id
                LEFT JOIN merchant_usage_snapshots u ON u.merchant_id = m.id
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
    values = {key: value for key, value in payload.items() if value is not None}
    if not values:
        raise AppError(
            422, "ADMIN_NO_CHANGES", "Nothing to update", "Change at least one field."
        )
    async with admin_transaction(pool, user_id=user.user_id) as conn:
        exists = await (
            await conn.execute(
                "SELECT 1 FROM merchants WHERE id = %s", (merchant_id,)
            )
        ).fetchone()
        if exists is None:
            raise AppError(404, "MERCHANT_NOT_FOUND", "Merchant not found", "Check the id.")
        assignments = []
        params: list[Any] = []
        for column in ("comp_until", "comp_plan_code", "plan_limits", "override_notes"):
            if column in values:
                assignments.append(f"{column} = %s")
                value = values[column]
                params.append(Jsonb(value) if column == "plan_limits" else value)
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
            (user.user_id, merchant_id, Jsonb(values)),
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
                Jsonb(
                    {
                        "amount_paise": int(payload["amount_paise"]),
                        "plan_code": payload["plan_code"],
                        "billing_interval": payload["billing_interval"],
                        "utr": payload["utr"],
                        "invoice_id": str(row["id"]) if row else None,
                    }
                ),
            ),
        )
    return dict(row) if row else {}


async def growth_metrics(
    pool: AsyncConnectionPool,
    user: AuthUser,
) -> dict[str, Any]:
    """Activation and weekly-habit KPIs for the founder dashboard."""
    ensure_platform_admin(user)
    async with admin_transaction(pool, user_id=user.user_id) as conn:
        row = await (
            await conn.execute(
                """
                WITH cohort AS (
                    SELECT m.id, m.created_at
                    FROM merchants m
                    WHERE m.created_at >= now() - interval '90 days'
                ), scored AS (
                    SELECT c.id,
                           (SELECT count(*) FROM orders o
                             WHERE o.merchant_id = c.id
                               AND o.confirmed_at IS NOT NULL
                               AND o.confirmed_at <= c.created_at + interval '30 days'
                           ) AS orders_30d
                    FROM cohort c
                ), activated AS (
                    SELECT id FROM scored WHERE orders_30d >= 10
                )
                SELECT (SELECT count(*) FROM cohort) AS cohort_size,
                       (SELECT count(*) FROM activated) AS activated,
                       (SELECT count(*) FROM activated a
                         WHERE (
                            (SELECT count(*) FROM orders o
                              WHERE o.merchant_id = a.id
                                AND o.confirmed_at >= now() - interval '7 days')
                            + (SELECT count(*) FROM slot_bookings b
                                WHERE b.merchant_id = a.id
                                  AND b.created_at >= now() - interval '7 days')
                         ) >= 3) AS weekly_habit
                """
            )
        ).fetchone()
    cohort_size = int(row["cohort_size"]) if row else 0
    activated = int(row["activated"]) if row else 0
    weekly = int(row["weekly_habit"]) if row else 0
    return {
        "window_days": 90,
        "cohort_size": cohort_size,
        "activated": activated,
        "activation_rate_pct": round(activated * 100 / cohort_size, 1) if cohort_size else 0.0,
        "weekly_active_habit_pct": round(weekly * 100 / activated, 1) if activated else 0.0,
        "definition": {
            "activated": "10 confirmed orders within 30 days of signup",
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
