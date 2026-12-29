"""Idempotency, invite and webhook retention sweeps."""

from __future__ import annotations

from typing import Any

from psycopg import AsyncConnection

from app.config import Settings


async def orphan_sweep(conn: AsyncConnection, settings: Settings) -> dict[str, Any]:
    idempotency = await conn.execute(
        "DELETE FROM api_idempotency_keys WHERE created_at < now() - make_interval(hours => %s)",
        (settings.idempotency_ttl_hours,),
    )
    invites = await conn.execute("SELECT app.expire_pending_invites() AS n")
    invites_expired = (await invites.fetchone())["n"]
    dead_push = await conn.execute(
        "UPDATE push_subscriptions SET is_active = false "
        "WHERE is_active = true AND failure_count >= 5"
    )
    return {
        "idempotency_deleted": idempotency.rowcount,
        "invites_expired": invites_expired,
        "push_deactivated": dead_push.rowcount,
    }


async def webhook_retention(conn: AsyncConnection, settings: Settings) -> dict[str, Any]:
    deleted = await conn.execute(
        "DELETE FROM billing_webhook_events WHERE created_at < now() - interval '90 days'"
    )
    return {"webhook_events_deleted": deleted.rowcount}


async def booking_hold_sweep(conn: AsyncConnection, settings: Settings) -> dict[str, Any]:
    """Release soft holds that are past, cancelled, or older than the hold TTL."""
    row = await (
        await conn.execute(
            "SELECT app.release_expired_booking_holds(%s) AS n",
            (settings.booking_hold_ttl_minutes,),
        )
    ).fetchone()
    return {"bookings_released": int(row["n"] if row else 0)}
