"""Subscription lifecycle transitions and referral reward grants."""

from __future__ import annotations

from typing import Any

from psycopg import AsyncConnection

from app.config import Settings
from app.worker.jobs.push import dispatch_push


async def billing_lifecycle(conn: AsyncConnection, settings: Settings) -> dict[str, Any]:
    trial_expired = await (
        await conn.execute(
            """
            UPDATE merchant_subscriptions
               SET status = 'downgraded'
             WHERE plan_code = 'trial_90d'
               AND status = 'trialing'
               AND trial_ends_at <= now()
            RETURNING merchant_id
            """
        )
    ).fetchall()
    entered_grace = await (
        await conn.execute(
            """
            UPDATE merchant_subscriptions
               SET status = 'grace_period',
                   grace_until = COALESCE(current_period_end, now()) + interval '7 days'
             WHERE plan_code IN ('solo', 'shop_pro')
               AND status = 'active'
               AND current_period_end IS NOT NULL
               AND current_period_end <= now()
            RETURNING merchant_id
            """
        )
    ).fetchall()
    grace_expired = await (
        await conn.execute(
            """
            UPDATE merchant_subscriptions
               SET status = 'downgraded'
             WHERE status = 'grace_period'
               AND grace_until IS NOT NULL
               AND grace_until <= now()
            RETURNING merchant_id
            """
        )
    ).fetchall()

    # Nudge owners once when the paid period has seven days or less left.
    renewal_rows = await (
        await conn.execute(
            """
            SELECT merchant_id, current_period_end
            FROM merchant_subscriptions
            WHERE status = 'active'
              AND current_period_end IS NOT NULL
              AND current_period_end > now()
              AND current_period_end <= now() + interval '7 days'
              AND (last_renewal_nudge_at IS NULL OR last_renewal_nudge_at < now() - interval '14 days')
            LIMIT 50
            """
        )
    ).fetchall()
    for row in renewal_rows:
        owners = await (
            await conn.execute(
                "SELECT user_id FROM merchant_members "
                "WHERE merchant_id = %s AND is_active = true AND role = 'owner'",
                (row["merchant_id"],),
            )
        ).fetchall()
        await dispatch_push(
            conn,
            settings,
            merchant_id=row["merchant_id"],
            user_ids=[owner["user_id"] for owner in owners],
            category="recurring_due",
            payload={
                "title": "Plan renews soon",
                "body": "Renew to keep Shop Pro features without interruption.",
                "url": f"/m/{row['merchant_id']}/billing",
                "tag": "billing-renewal",
            },
        )
        await conn.execute(
            "UPDATE merchant_subscriptions SET last_renewal_nudge_at = now() WHERE merchant_id = %s",
            (row["merchant_id"],),
        )

    return {
        "trial_expired": len(trial_expired),
        "entered_grace": len(entered_grace),
        "grace_expired": len(grace_expired),
        "renewal_nudges": len(renewal_rows),
    }


async def referral_rewards(conn: AsyncConnection, settings: Settings) -> dict[str, Any]:
    candidates = await (
        await conn.execute(
            """
            SELECT m.id AS referred_merchant_id, m.referred_by_merchant_id,
                   count(o.id) AS qualifying_orders
            FROM merchants m
            JOIN orders o
              ON o.merchant_id = m.id
             AND o.order_status IN ('confirmed', 'in_progress', 'completed')
            WHERE m.referred_by_merchant_id IS NOT NULL
              AND NOT EXISTS (
                  SELECT 1 FROM referral_rewards r
                  WHERE r.referred_merchant_id = m.id
              )
            GROUP BY m.id, m.referred_by_merchant_id
            HAVING count(o.id) >= 3
            LIMIT 50
            """
        )
    ).fetchall()
    granted = 0
    for row in candidates:
        inserted = await (
            await conn.execute(
                """
                INSERT INTO referral_rewards
                    (referrer_merchant_id, referred_merchant_id, reward_days,
                     qualifying_orders_count)
                VALUES (%s, %s, 30, %s)
                ON CONFLICT (referred_merchant_id) DO NOTHING
                RETURNING id
                """,
                (
                    row["referred_by_merchant_id"],
                    row["referred_merchant_id"],
                    int(row["qualifying_orders"]),
                ),
            )
        ).fetchone()
        if inserted is None:
            continue
        granted += 1
        await conn.execute(
            """
            UPDATE merchant_subscriptions
               SET trial_ends_at = CASE
                       WHEN plan_code = 'trial_90d' AND status = 'trialing'
                       THEN trial_ends_at + interval '30 days'
                       ELSE trial_ends_at END,
                   current_period_end = CASE
                       WHEN plan_code IN ('solo', 'shop_pro') AND status = 'active'
                       THEN COALESCE(current_period_end, now()) + interval '30 days'
                       ELSE current_period_end END
             WHERE merchant_id = %s
            """,
            (row["referred_by_merchant_id"],),
        )
    return {"candidates": len(candidates), "granted": granted}
