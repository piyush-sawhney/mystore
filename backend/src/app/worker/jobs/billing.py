"""Subscription lifecycle and account deletion."""

from __future__ import annotations

from typing import Any, cast

from psycopg import AsyncConnection

from app.config import Settings
from app.email import invoice_email, send_email, smtp_configured
from app.message_templates import render_push_template
from app.security import format_inr
from app.worker.jobs.push import dispatch_push


async def _owner_user_ids(conn: AsyncConnection, merchant_id: Any) -> list[Any]:
    owners = await (
        await conn.execute(
            "SELECT user_id FROM merchant_members "
            "WHERE merchant_id = %s AND is_active = true AND role = 'owner'",
            (merchant_id,),
        )
    ).fetchall()
    return [owner["user_id"] for owner in owners]


async def _renewal_price(conn: AsyncConnection) -> str:
    """Cheapest active Base quarterly price from the plan catalog (never hardcoded)."""
    row = await (
        await conn.execute(
            """
            SELECT base_price_paise FROM billing_plans
            WHERE plan_code = 'base_qtr_v1' AND is_active = true
            ORDER BY version DESC LIMIT 1
            """
        )
    ).fetchone()
    return format_inr(int(row["base_price_paise"])) if row else ""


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
                "body": render_push_template(
                    "push_renewal_nudge", renewal_price=await _renewal_price(conn)
                ),
                "url": "/app/billing",
                "tag": "renewal-nudge",
            },
        )
        await conn.execute(
            "UPDATE merchant_subscriptions SET last_renewal_nudge_at = now() "
            "WHERE merchant_id = %s",
            (row["merchant_id"],),
        )

    # Trial-ending nudges anchored to trial_ends_at (15d and 3d) so both the
    # Day-90 and Day-180 (90+90 bonus) cohorts are covered. Marker columns
    # stamped below make each nudge one-shot.
    trial_nudges = 0
    renewal_price = await _renewal_price(conn)
    for marker, low_days, high_days in (
        ("trial_nudge_15d_at", 14, 15),
        ("trial_nudge_3d_at", 2, 3),
    ):
        rows = await (
            await conn.execute(
                f"""
                SELECT s.merchant_id,
                       ceil(extract(epoch from (s.trial_ends_at - now())) / 86400)::int AS days_left,
                       (SELECT count(*) FROM orders o
                         WHERE o.merchant_id = s.merchant_id
                           AND o.accepted_at IS NOT NULL
                           AND o.order_status IN ('accepted', 'completed')) AS orders,
                       (SELECT COALESCE(sum(o.grand_total_paise), 0) FROM orders o
                         WHERE o.merchant_id = s.merchant_id
                           AND o.accepted_at IS NOT NULL
                           AND o.order_status IN ('accepted', 'completed')) AS gmv
                FROM merchant_subscriptions s
                WHERE s.plan_code = 'trial_90_plus_90' AND s.status = 'trialing'
                  AND s.{marker} IS NULL
                  AND s.trial_ends_at > now() + (%s || ' days')::interval
                  AND s.trial_ends_at <= now() + (%s || ' days')::interval
                ORDER BY s.trial_ends_at
                LIMIT 50
                """,
                (str(low_days), str(high_days)),
            )
        ).fetchall()
        for row in rows:
            await dispatch_push(
                conn,
                settings,
                merchant_id=row["merchant_id"],
                user_ids=await _owner_user_ids(conn, row["merchant_id"]),
                category="recurring_due",
                payload={
                    "title": "Free trial ending soon",
                    "body": render_push_template(
                        "push_trial_ending",
                        days_left=int(row["days_left"]),
                        orders=int(row["orders"]),
                        gmv=format_inr(int(row["gmv"])),
                        renewal_price=renewal_price,
                    ),
                    "url": "/app/billing",
                    "tag": f"trial-ending-{int(row['days_left'])}",
                },
            )
            await conn.execute(
                f"UPDATE merchant_subscriptions SET {marker} = now() WHERE merchant_id = %s",
                (row["merchant_id"],),
            )
            trial_nudges += 1

    # Trial bonus: one push when the 90+90 grant lands (any confirm path).
    bonus_nudges = 0
    bonus_rows = await (
        await conn.execute(
            """
            SELECT merchant_id FROM merchant_subscriptions
            WHERE plan_code = 'trial_90_plus_90'
              AND trial_bonus_granted_at IS NOT NULL
              AND trial_bonus_notified_at IS NULL
            ORDER BY trial_bonus_granted_at
            LIMIT 50
            """
        )
    ).fetchall()
    if bonus_rows:
        cfg = await (
            await conn.execute(
                "SELECT trial_bonus_orders FROM platform_billing_config WHERE id"
            )
        ).fetchone()
        bonus_orders = int(cfg["trial_bonus_orders"]) if cfg else 10
        for row in bonus_rows:
            await dispatch_push(
                conn,
                settings,
                merchant_id=row["merchant_id"],
                user_ids=await _owner_user_ids(conn, row["merchant_id"]),
                category="recurring_due",
                payload={
                    "title": "Trial bonus unlocked",
                    "body": render_push_template(
                        "push_trial_bonus_unlocked", bonus_orders=bonus_orders
                    ),
                    "url": "/app/billing",
                    "tag": "trial-bonus",
                },
            )
            await conn.execute(
                "UPDATE merchant_subscriptions SET trial_bonus_notified_at = now() "
                "WHERE merchant_id = %s",
                (row["merchant_id"],),
            )
            bonus_nudges += 1

    # Micro-free quarterly order limit approaching (>= cap-2, once per quarter).
    limit_nudges = 0
    cfg = await (
        await conn.execute(
            "SELECT micro_free_order_cap FROM platform_billing_config WHERE id"
        )
    ).fetchone()
    order_cap = int(cfg["micro_free_order_cap"]) if cfg else 10
    if order_cap > 2:
        rows = await (
            await conn.execute(
                """
                SELECT s.merchant_id,
                       (date_trunc('quarter', now() AT TIME ZONE 'Asia/Kolkata')::date)
                           AS period_start,
                       (SELECT count(*) FROM orders o
                         WHERE o.merchant_id = s.merchant_id
                           AND o.accepted_at IS NOT NULL
                           AND o.order_status IN ('accepted', 'completed')
                           AND o.accepted_at >= date_trunc(
                                'quarter', now() AT TIME ZONE 'Asia/Kolkata'
                           ) AT TIME ZONE 'Asia/Kolkata') AS used_count
                FROM merchant_subscriptions s
                WHERE s.status = 'downgraded'
                  AND (s.comp_until IS NULL OR s.comp_until <= now())
                  AND (s.order_limit_notified_period IS NULL
                       OR s.order_limit_notified_period
                          < date_trunc('quarter', now() AT TIME ZONE 'Asia/Kolkata')::date)
                LIMIT 100
                """
            )
        ).fetchall()
        for row in rows:
            used = int(row["used_count"])
            if not (order_cap - 2 <= used < order_cap):
                continue
            await dispatch_push(
                conn,
                settings,
                merchant_id=row["merchant_id"],
                user_ids=await _owner_user_ids(conn, row["merchant_id"]),
                category="recurring_due",
                payload={
                    "title": "Free orders almost used",
                    "body": render_push_template(
                        "push_order_limit_approaching",
                        orders_used=used,
                        orders_limit=order_cap,
                    ),
                    "url": "/app/billing",
                    "tag": "order-limit-approaching",
                },
            )
            await conn.execute(
                "UPDATE merchant_subscriptions SET order_limit_notified_period = %s "
                "WHERE merchant_id = %s",
                (row["period_start"], row["merchant_id"]),
            )
            limit_nudges += 1

    return {
        "trial_expired": len(trial_expired),
        "entered_grace": len(entered_grace),
        "grace_expired": len(grace_expired),
        "renewal_nudges": len(renewal_rows),
        "trial_nudges": trial_nudges,
        "trial_bonus_nudges": bonus_nudges,
        "order_limit_nudges": limit_nudges,
    }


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
    """Drain the platform-invoice email outbox through SMTP.

    Without SMTP configuration the rows stay queued (the current behaviour),
    so a deployment can turn email on later without losing receipts.
    """
    queued_row = cast(
        dict[str, Any] | None,
        await (
            await conn.execute(
                "SELECT count(*) AS queued FROM billing_invoice_deliveries WHERE status = 'queued'"
            )
        ).fetchone(),
    )
    queued = int(queued_row["queued"] if queued_row else 0)
    if not smtp_configured(settings):
        return {"queued": queued, "sent": 0, "skipped": "smtp_not_configured"}

    rows = cast(
        list[dict[str, Any]],
        await (
            await conn.execute(
                """
                SELECT d.id AS delivery_id, d.recipient_email,
                       i.merchant_id, i.platform_invoice_number, i.is_gst_invoice,
                       i.gross_amount_paise, i.taxable_amount_paise,
                       i.cgst_paise, i.sgst_paise, i.igst_paise
                FROM billing_invoice_deliveries d
                JOIN billing_invoices i ON i.id = d.invoice_id
                WHERE d.status = 'queued'
                  AND d.attempts < 5
                ORDER BY d.created_at
                LIMIT 10
                FOR UPDATE OF d SKIP LOCKED
                """
            )
        ).fetchall(),
    )

    sent = 0
    failed = 0
    for row in rows:
        recipient = row["recipient_email"]
        if not recipient:
            owner = cast(
                dict[str, Any] | None,
                await (
                    await conn.execute(
                        """
                        SELECT u.primary_email AS email
                        FROM merchant_members mm
                        JOIN users u ON u.id = mm.user_id
                        WHERE mm.merchant_id = %s
                          AND mm.role = 'owner' AND mm.is_active = true
                          AND u.primary_email IS NOT NULL
                        ORDER BY mm.id
                        LIMIT 1
                        """,
                        (row["merchant_id"],),
                    )
                ).fetchone(),
            )
            recipient = owner["email"] if owner else None
        if not recipient:
            await conn.execute(
                "UPDATE billing_invoice_deliveries "
                "SET status = 'skipped', last_error = 'no recipient email' "
                "WHERE id = %s",
                (row["delivery_id"],),
            )
            continue

        subject, text = invoice_email(settings, dict(row))
        if await send_email(settings, to=recipient, subject=subject, text=text):
            await conn.execute(
                "UPDATE billing_invoice_deliveries "
                "SET status = 'sent', sent_at = now(), attempts = attempts + 1, "
                "    last_error = NULL WHERE id = %s",
                (row["delivery_id"],),
            )
            sent += 1
        else:
            await conn.execute(
                "UPDATE billing_invoice_deliveries "
                "SET attempts = attempts + 1, last_error = 'send failed', "
                "    status = CASE WHEN attempts + 1 >= 5 THEN 'failed' ELSE 'queued' END "
                "WHERE id = %s",
                (row["delivery_id"],),
            )
            failed += 1
    return {"queued": queued, "attempted": len(rows), "sent": sent, "failed": failed}
