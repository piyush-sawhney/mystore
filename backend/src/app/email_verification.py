"""Soft email verification.

Unverified email/password accounts can use the workspace, but two sensitive
actions ask for a verified address first: paying for a plan and inviting team
members. Google sign-in accounts arrive verified.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any
from urllib.parse import quote

from psycopg import AsyncConnection

from app.config import Settings
from app.db.context import auth_transaction
from app.email import send_email
from app.errors import AppError
from app.security import new_refresh_token, sha256_hex

TOKEN_TTL = timedelta(hours=24)


async def require_verified_email(
    conn: AsyncConnection, user_id: uuid.UUID, settings: Settings
) -> None:
    if not settings.email_verification_required:
        return
    row = await (
        await conn.execute(
            "SELECT primary_email, email_verified_at FROM users WHERE id = %s",
            (user_id,),
        )
    ).fetchone()
    if row and row["primary_email"] and row["email_verified_at"] is None:
        raise AppError(
            403,
            "EMAIL_NOT_VERIFIED",
            "Verify your email",
            "Open the verification link we emailed you before this action. "
            "You can resend it from the app.",
            extra={"verify_email": True},
        )


async def deliver_verification(
    pool: Any, settings: Settings, user_id: uuid.UUID
) -> bool:
    """Create a fresh token and email it. Returns True when handed to SMTP."""
    token = new_refresh_token()
    expires_at = datetime.now(UTC) + TOKEN_TTL
    async with auth_transaction(pool, user_id=user_id) as conn:
        row = await (
            await conn.execute(
                "SELECT app.create_email_verification_token(%s, %s, %s) AS email",
                (user_id, sha256_hex(token), expires_at),
            )
        ).fetchone()
    if row is None or not row["email"]:
        return False
    verify_url = (
        f"{settings.public_base_url.rstrip('/')}/verify-email?token={quote(token)}"
    )
    subject = f"Verify your {settings.app_name} email"
    text = (
        f"Confirm this email for your {settings.app_name} account "
        f"(the link is valid for 24 hours):\n\n{verify_url}\n\n"
        "If you did not create an account, ignore this email."
    )
    return await send_email(settings, to=row["email"], subject=subject, text=text)


async def verify_email(pool: Any, *, token: str) -> None:
    async with auth_transaction(pool) as conn:
        row = await (
            await conn.execute(
                "SELECT app.consume_email_verification_token(%s) AS user_id",
                (sha256_hex(token),),
            )
        ).fetchone()
    if row is None or row["user_id"] is None:
        raise AppError(
            400,
            "VERIFY_TOKEN_INVALID",
            "Verification link expired",
            "This link is invalid or has expired. Sign in and resend it.",
        )
