"""Daily retention loop: the 8:30 PM IST shop summary push."""

from __future__ import annotations

from datetime import datetime, time, timedelta
from typing import Any
from zoneinfo import ZoneInfo

from psycopg import AsyncConnection

from app.config import Settings
from app.message_templates import render_push_template
from app.worker.jobs.push import dispatch_push

IST = ZoneInfo("Asia/Kolkata")


def _inr(paise: int) -> str:
    rupees = int(round(paise / 100))
    digits = str(rupees)
    if len(digits) > 3:
        head, tail = digits[:-3], digits[-3:]
        groups: list[str] = []
        while len(head) > 2:
            groups.insert(0, head[-2:])
            head = head[:-2]
        if head:
            groups.insert(0, head)
        digits = ",".join([*groups, tail])
    return f"₹{digits}"


async def daily_shop_summary(conn: AsyncConnection, settings: Settings) -> dict[str, Any]:
    """One push per active shop per day, inside the 20:30 IST window.

    The scheduler ticks every 15 minutes, so the window plus
    ``daily_summary_last_sent_at`` guarantees a single delivery even across a
    worker restart. Silent days (no order, payment or booking) are skipped.
    """
    now = datetime.now(IST)
    if now.hour != 20 or not (30 <= now.minute < 45):
        return {"skipped": "outside_window"}

    day_start = datetime.combine(now.date(), time.min, tzinfo=IST)
    tomorrow = day_start + timedelta(days=1)
    day_after = tomorrow + timedelta(days=1)

    rows = await (
        await conn.execute(
            """
            SELECT m.id
            FROM merchants m
            WHERE m.status = 'active'
              AND m.daily_summary_push_enabled = true
              AND (m.daily_summary_last_sent_at IS NULL
                   OR (m.daily_summary_last_sent_at AT TIME ZONE 'Asia/Kolkata')::date
                      < %s::date)
              AND (
                  EXISTS (SELECT 1 FROM orders o
                           WHERE o.merchant_id = m.id AND o.created_at >= %s)
                  OR EXISTS (SELECT 1 FROM order_payments p
                               JOIN orders o ON o.id = p.order_id
                              WHERE o.merchant_id = m.id AND p.created_at >= %s)
                  OR EXISTS (SELECT 1 FROM slot_bookings b
                              WHERE b.merchant_id = m.id AND b.created_at >= %s)
              )
            ORDER BY m.id
            LIMIT 100
            """,
            (now.date(), day_start, day_start, day_start),
        )
    ).fetchall()

    sent = 0
    for row in rows:
        merchant_id = row["id"]
        today = await (
            await conn.execute(
                """
                SELECT count(*) AS bills,
                       COALESCE(sum(grand_total_paise), 0) AS sales
                FROM orders
                WHERE merchant_id = %s
                  AND created_at >= %s AND created_at < %s
                  AND order_status <> 'cancelled'
                """,
                (merchant_id, day_start, tomorrow),
            )
        ).fetchone()
        khata = await (
            await conn.execute(
                "SELECT COALESCE(sum(GREATEST(balance_paise, 0)), 0) AS pending "
                "FROM customers WHERE merchant_id = %s "
                "AND merged_into_customer_id IS NULL",
                (merchant_id,),
            )
        ).fetchone()
        bookings = await (
            await conn.execute(
                "SELECT count(*) AS c FROM slot_bookings "
                "WHERE merchant_id = %s AND starts_at >= %s AND starts_at < %s "
                "AND booking_status NOT IN ('cancelled', 'canceled')",
                (merchant_id, tomorrow, day_after),
            )
        ).fetchone()
        pending = await (
            await conn.execute(
                "SELECT count(*) AS c FROM orders "
                "WHERE merchant_id = %s AND created_at >= %s AND created_at < %s "
                "AND order_status = 'requested'",
                (merchant_id, day_start, tomorrow),
            )
        ).fetchone()
        owners = await (
            await conn.execute(
                "SELECT user_id FROM merchant_members "
                "WHERE merchant_id = %s AND is_active = true AND role = 'owner'",
                (merchant_id,),
            )
        ).fetchall()

        tomorrow_count = int(bookings["c"])
        body = render_push_template(
            "push_daily_summary",
            cash_in=_inr(int(today["sales"])),
            orders_count=int(today["bills"]),
            pending_orders=int(pending["c"]),
            khata_pending=_inr(int(khata["pending"])),
            tomorrow_bookings_note=(
                f" · {tomorrow_count} bookings tomorrow" if tomorrow_count else ""
            ),
        )
        delivered = await dispatch_push(
            conn,
            settings,
            merchant_id=merchant_id,
            user_ids=[owner["user_id"] for owner in owners],
            category="recurring_due",
            payload={
                "title": "Today's shop summary",
                "body": body,
                "url": "/app",
                "tag": f"daily-summary-{now.date().isoformat()}",
            },
        )
        await conn.execute(
            "UPDATE merchants SET daily_summary_last_sent_at = now() WHERE id = %s",
            (merchant_id,),
        )
        if delivered:
            sent += 1
    return {"candidates": len(rows), "sent": sent}
