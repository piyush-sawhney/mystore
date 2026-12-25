"""Append-only authentication audit trail (``auth_events`` table, migration 0065).

Audit writes must never break the auth flow itself: failures are logged and
swallowed. Emails are hashed and secrets are never passed in.
"""

from __future__ import annotations

import ipaddress
import json
import logging
import uuid
from typing import Any

from app.db.context import auth_transaction
from app.security import sha256_hex

logger = logging.getLogger(__name__)


def _valid_ip(value: str | None) -> str | None:
    if not value:
        return None
    try:
        return str(ipaddress.ip_address(value))
    except ValueError:
        return None


async def record_auth_event(
    pool: Any,
    *,
    event: str,
    user_id: uuid.UUID | None = None,
    email: str | None = None,
    client_ip: str | None = None,
    user_agent: str | None = None,
    metadata: dict[str, Any] | None = None,
) -> None:
    email_hash = sha256_hex(email.strip().lower()) if email else None
    try:
        async with auth_transaction(pool) as conn:
            await conn.execute(
                "SELECT app.record_auth_event(%s, %s, %s, %s, %s, %s::jsonb)",
                (
                    user_id,
                    event,
                    email_hash,
                    _valid_ip(client_ip),
                    (user_agent or "")[:300] or None,
                    json.dumps(metadata or {}),
                ),
            )
    except Exception:  # noqa: BLE001 - auditing must never block auth
        logger.warning("auth audit event could not be stored: %s", event, exc_info=True)
