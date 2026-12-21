"""Subscription lifecycle, referral credit holds and account deletion."""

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
             WHERE plan_code = 'trial_90_plus_90'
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
             WHERE plan_code IN ('base_qtr_v1', 'base_yr_v1')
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
              AND plan_code IN ('base_qtr_v1', 'base_yr_v1')
              AND current_period_end IS NOT NULL
              AND current_period_end > now()
              AND current_period_end <= now() + interval '7 days'
              AND (last_renewal_nudge_at IS NULL
                   OR last_renewal_nudge_at < now() - interval '14 days')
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
                "body": "Your plan ends in a few days. Renew to keep unlimited orders.",
                "url": "/app/billing",
                "tag": "renewal-nudge",
            },
        )
        await conn.execute(
            "UPDATE merchant_subscriptions SET last_renewal_nudge_at = now() "
            "WHERE merchant_id = %s",
            (row["merchant_id"],),
        )

    return {
        "trial_expired": len(trial_expired),
        "entered_grace": len(entered_grace),
        "grace_expired": len(grace_expired),
        "renewal_nudges": len(renewal_rows),
    }


async def referral_rewards(conn: AsyncConnection, settings: Settings) -> dict[str, Any]:
    """Release matured 7-day referral holds into the credit ledger."""
    rows = await (
        await conn.execute(
            """
            SELECT r.id, r.referrer_merchant_id, r.referred_merchant_id,
                   r.amount_paise, r.paid_invoice_id
            FROM referral_rewards r
            LEFT JOIN billing_invoices i ON i.id = r.paid_invoice_id
            WHERE r.status = 'pending_hold'
              AND r.unlocks_at IS NOT NULL
              AND r.unlocks_at <= now()
              AND (i.id IS NULL OR i.status = 'paid')
              AND NOT EXISTS (
                  SELECT 1 FROM billing_credit_ledger l
                  WHERE l.referral_reward_id = r.id AND l.source = 'referral_reward'
              )
            ORDER BY r.unlocks_at
            LIMIT 50
            FOR UPDATE OF r SKIP LOCKED
            """
        )
    ).fetchall()
    released = 0
    for row in rows:
        if int(row["amount_paise"]) <= 0:
            await conn.execute(
                "UPDATE referral_rewards SET status = 'legacy' WHERE id = %s",
                (row["id"],),
            )
            continue
        inserted = await (
            await conn.execute(
                """
                INSERT INTO billing_credit_ledger
                    (merchant_id, delta_paise, source, referral_reward_id, note)
                VALUES (%s, %s, 'referral_reward', %s, 'Referral credit unlocked')
                ON CONFLICT DO NOTHING
                RETURNING id
                """,
                (row["referrer_merchant_id"], int(row["amount_paise"]), row["id"]),
            )
        ).fetchone()
        if inserted is None:
            continue
        await conn.execute(
            "UPDATE referral_rewards SET status = 'released', released_at = now() "
            "WHERE id = %s",
            (row["id"],),
        )
        released += 1
        owners = await (
            await conn.execute(
                "SELECT user_id FROM merchant_members "
                "WHERE merchant_id = %s AND is_active = true AND role = 'owner'",
                (row["referrer_merchant_id"],),
            )
        ).fetchall()
        await dispatch_push(
            conn,
            settings,
            merchant_id=row["referrer_merchant_id"],
            user_ids=[owner["user_id"] for owner in owners],
            category="recurring_due",
            payload={
                "title": "Referral credit added",
                "body": "A business that discovered us via your page just upgraded - "
                "credit has been added to your next renewal!",
                "url": "/app/billing",
                "tag": "referral-credit",
            },
        )
    return {"matured": len(rows), "released": released}


async def account_deletions(conn: AsyncConnection, settings: Settings) -> dict[str, Any]:
    """Anonymise shops whose 15-day cool-off has ended."""
    rows = await (
        await conn.execute(
            """
            SELECT id FROM merchants
            WHERE deletion_scheduled_for IS NOT NULL
              AND deletion_scheduled_for <= now()
            ORDER BY deletion_scheduled_for
            LIMIT 50
            """
        )
    ).fetchall()
    for row in rows:
        await conn.execute("SELECT app.anonymize_merchant(%s)", (row["id"],))
    return {"anonymized": len(rows)}


async def invoice_deliveries(conn: AsyncConnection, settings: Settings) -> dict[str, Any]:
    """Email/PDF delivery outbox.

    Rows are queued when an invoice is paid. There is no email provider in this
    deployment yet, so queued rows are left untouched for the provider worker
    that will replace this stub.
    """
    row = await (
        await conn.execute(
            "SELECT count(*) AS queued FROM billing_invoice_deliveries WHERE status = 'queued'"
        )
    ).fetchone()
    return {"queued": int(row["queued"] if row else 0), "sent": 0}
