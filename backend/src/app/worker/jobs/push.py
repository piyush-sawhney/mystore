"""VAPID Web Push dispatch shared by worker jobs."""

from __future__ import annotations

import asyncio
import json
import logging
import uuid
from typing import Any

from psycopg import AsyncConnection

from app.config import Settings
from app.db.context import worker_transaction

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


async def notify_merchant_members(
    settings: Settings,
    pool: Any,
    *,
    merchant_id: uuid.UUID,
    category: str,
    payload: dict[str, Any],
    user_ids: list[uuid.UUID] | None = None,
) -> int:
    """Best-effort event push (new order, payment claim, staff joined...).

    Runs in its own short worker transaction, so it is safe to call after a
    request transaction has committed. Never raises into the caller.
    """
    try:
        async with worker_transaction(pool) as conn:
            return await dispatch_push(
                conn,
                settings,
                merchant_id=merchant_id,
                user_ids=user_ids,
                category=category,
                payload=payload,
            )
    except Exception as exc:  # noqa: BLE001 - notifications must never break a request
        logger.info("push.notify_failed", extra={"error": type(exc).__name__})
        return 0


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
            # 404/410 means the browser subscription is gone for good: prune it
            # immediately. Transient failures deactivate after 5 attempts.
            response = getattr(exc, "response", None)
            status_code = getattr(response, "status_code", None)
            expired = status_code in (404, 410)
            logger.info(
                "push.failed",
                extra={
                    "subscription_id": str(row["id"]),
                    "error": type(exc).__name__,
                    "status_code": status_code,
                },
            )
            await conn.execute(
                """
                UPDATE push_subscriptions
                   SET failure_count = failure_count + 1,
                       is_active = CASE
                           WHEN %s THEN false
                           WHEN failure_count + 1 >= 5 THEN false
                           ELSE is_active END
                 WHERE id = %s
                """,
                (expired, row["id"]),
            )
        else:
            delivered += 1
            await conn.execute(
                "UPDATE push_subscriptions SET last_success_at = now(), failure_count = 0 WHERE id = %s",
                (row["id"],),
            )
    return delivered
