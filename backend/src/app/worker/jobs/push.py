"""VAPID Web Push dispatch shared by worker jobs."""

from __future__ import annotations

import asyncio
import json
import logging
import uuid
from typing import Any

from psycopg import AsyncConnection

from app.config import Settings

logger = logging.getLogger("app.worker.push")


def _send_one(
    *,
    endpoint: str,
    p256dh_key: str,
    auth_key: str,
    payload: str,
    settings: Settings,
) -> None:
    from pywebpush import webpush

    webpush(
        subscription_info={
            "endpoint": endpoint,
            "keys": {"p256dh": p256dh_key, "auth": auth_key},
        },
        data=payload,
        vapid_private_key=settings.vapid_private_key,
        vapid_claims={"sub": settings.vapid_subject},
        timeout=10,
    )


async def dispatch_push(
    conn: AsyncConnection,
    settings: Settings,
    *,
    merchant_id: uuid.UUID,
    user_ids: list[uuid.UUID] | None,
    category: str,
    payload: dict[str, Any],
) -> int:
    """Send one push category to the opted-in members of a shop.

    Returns the number of successful deliveries. Failures are recorded but never
    raise: a dead browser endpoint must not fail the surrounding job.
    """
    if not settings.vapid_private_key:
        return 0
    params: list[Any] = [merchant_id, category]
    user_clause = ""
    if user_ids is not None:
        user_clause = "AND p.user_id = ANY(%s)"
        params.append(user_ids)
    rows = await (
        await conn.execute(
            f"""
            SELECT p.id, p.user_id, p.endpoint, p.p256dh_key, p.auth_key
            FROM push_subscriptions p
            JOIN merchant_members mm
              ON mm.user_id = p.user_id
             AND mm.merchant_id = %s
             AND mm.is_active = true
            WHERE p.is_active = true
              AND COALESCE((mm.notification_prefs ->> %s)::boolean, true)
              {user_clause}
            """,
            params,
        )
    ).fetchall()
    if not rows:
        return 0

    data = json.dumps(payload, separators=(",", ":"), default=str)
    delivered = 0
    for row in rows:
        try:
            await asyncio.to_thread(
                _send_one,
                endpoint=row["endpoint"],
                p256dh_key=row["p256dh_key"],
                auth_key=row["auth_key"],
                payload=data,
                settings=settings,
            )
        except Exception as exc:  # noqa: BLE001 - endpoint-specific failure
            logger.info("push.failed", extra={"subscription_id": str(row["id"]), "error": type(exc).__name__})
            await conn.execute(
                """
                UPDATE push_subscriptions
                   SET failure_count = failure_count + 1,
                       is_active = CASE WHEN failure_count + 1 >= 5 THEN false ELSE is_active END
                 WHERE id = %s
                """,
                (row["id"],),
            )
        else:
            delivered += 1
            await conn.execute(
                "UPDATE push_subscriptions SET last_success_at = now(), failure_count = 0 WHERE id = %s",
                (row["id"],),
            )
    return delivered
