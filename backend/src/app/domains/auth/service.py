from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any
from urllib.parse import quote

from psycopg import AsyncConnection
from psycopg import errors as pg_errors

from app.config import Settings
from app.db.context import apply_context, auth_transaction
from app.email import password_reset_email
from app.errors import AppError
from app.middleware.rbac import permissions_for
from app.security import (
    create_access_token,
    hash_password,
    new_refresh_token,
    password_needs_rehash,
    sha256_hex,
    verify_password,
)

# Verified against when the email is unknown, so a missing account costs the
# same Argon2 time as a wrong password (no user enumeration by timing).
_DUMMY_HASH: str | None = None


def _burn_password_check(password: str) -> None:
    global _DUMMY_HASH
    if _DUMMY_HASH is None:
        _DUMMY_HASH = hash_password(new_refresh_token())
    verify_password(password, _DUMMY_HASH)


def _tokens(
    conn: AsyncConnection,
    *,
    user_row: dict[str, Any],
    session_id: uuid.UUID,
    refresh_token: str,
    settings: Settings,
) -> dict[str, Any]:
    access = create_access_token(user_row["id"], session_id, settings)
    return {
        "access_token": access,
        "token_type": "bearer",
        "expires_in": settings.access_token_ttl_seconds,
        "refresh_token": refresh_token,
        "user": {
            "id": user_row["id"],
            "full_name": user_row["full_name"],
            "email": user_row.get("primary_email"),
            "email_verified": user_row.get("email_verified_at") is not None,
            "is_platform_admin": bool(user_row.get("is_platform_admin")),
        },
    }


async def _load_user(conn: AsyncConnection, user_id: uuid.UUID) -> dict[str, Any]:
    row = await (
        await conn.execute(
            """
            SELECT id, full_name, primary_email, primary_phone, is_platform_admin,
                   status, email_verified_at
            FROM users
            WHERE id = %s
            """,
            (user_id,),
        )
    ).fetchone()
    if row is None or row["status"] != "active":
        raise AppError(401, "ACCOUNT_INACTIVE", "Account inactive", "Contact support.")
    return row


async def _start_session(
    conn: AsyncConnection,
    user_id: uuid.UUID,
    settings: Settings,
    device_label: str | None,
) -> tuple[uuid.UUID, str]:
    refresh_token = new_refresh_token()
    refresh_hash = sha256_hex(refresh_token)
    expires_at = datetime.now(UTC) + timedelta(seconds=settings.refresh_token_ttl_seconds)
    row = await (
        await conn.execute(
            "SELECT app.create_user_session(%s, %s, %s, %s) AS session_id",
            (user_id, refresh_hash, device_label, expires_at),
        )
    ).fetchone()
    if row is None or row["session_id"] is None:
        raise AppError(500, "SESSION_CREATE_FAILED", "Session error", "Please retry.")
    return row["session_id"], refresh_token


async def register_user(
    pool: Any,
    settings: Settings,
    *,
    email: str,
    password: str,
    full_name: str,
    phone: str | None,
    device_label: str | None = None,
    accepted_terms_version: str | None = None,
    accepted_privacy_version: str | None = None,
    client_ip: str | None = None,
    user_agent: str | None = None,
) -> dict[str, Any]:
    normalized_email = email.strip().lower()
    password_hash = hash_password(password)
    try:
        async with auth_transaction(pool) as conn:
            row = await (
                await conn.execute(
                    "SELECT app.register_email_user(%s, %s, %s, %s) AS user_id",
                    (normalized_email, full_name.strip(), password_hash, phone),
                )
            ).fetchone()
            user_id = row["user_id"]
            await apply_context(conn, mode="auth", user_id=user_id)
            for doc_type, version in (
                ("terms", accepted_terms_version),
                ("privacy", accepted_privacy_version),
            ):
                if version:
                    await conn.execute(
                        """
                        INSERT INTO merchant_legal_acceptances
                            (user_id, doc_type, doc_version, ip_address, user_agent)
                        VALUES (%s, %s, %s, %s, %s)
                        ON CONFLICT DO NOTHING
                        """,
                        (
                            user_id,
                            doc_type,
                            version,
                            client_ip,
                            (user_agent or "")[:300] or None,
                        ),
                    )
            session_id, refresh = await _start_session(
                conn, user_id, settings, device_label or "Email signup"
            )
            user = await _load_user(conn, user_id)
            return _tokens(
                conn,
                user_row=user,
                session_id=session_id,
                refresh_token=refresh,
                settings=settings,
            )
    except pg_errors.UniqueViolation as exc:
        constraint = getattr(exc.diag, "constraint_name", "") or ""
        if "phone" in constraint:
            raise AppError(
                409,
                "PHONE_IN_USE",
                "Phone already registered",
                "Use a different number or sign in to the existing account.",
            ) from exc
        raise AppError(
            409, "EMAIL_IN_USE", "Email already registered", "Sign in instead."
        ) from exc


async def login_user(
    pool: Any,
    settings: Settings,
    *,
    email: str,
    password: str,
    device_label: str | None = None,
) -> dict[str, Any]:
    normalized_email = email.strip().lower()
    async with auth_transaction(pool) as conn:
        login_row = await (
            await conn.execute(
                "SELECT user_id, status, credential_hash, email_verified_at "
                "FROM app.get_user_login_by_email(%s)",
                (normalized_email,),
            )
        ).fetchone()
        credential_hash = login_row["credential_hash"] if login_row else None
        if credential_hash is None:
            _burn_password_check(password)
            raise AppError(401, "INVALID_CREDENTIALS", "Invalid credentials", "Check and retry.")
        if not verify_password(password, credential_hash):
            raise AppError(401, "INVALID_CREDENTIALS", "Invalid credentials", "Check and retry.")
        if login_row["status"] != "active":
            raise AppError(401, "ACCOUNT_INACTIVE", "Account inactive", "Contact support.")
        user_id = login_row["user_id"]
        await apply_context(conn, mode="auth", user_id=user_id)
        if password_needs_rehash(credential_hash):
            await conn.execute(
                "UPDATE user_identities SET credential_hash = %s "
                "WHERE user_id = %s AND provider = 'email_password'",
                (hash_password(password), user_id),
            )
        session_id, refresh = await _start_session(
            conn, user_id, settings, device_label or "Email login"
        )
        user = await _load_user(conn, user_id)
        return _tokens(
            conn,
            user_row=user,
            session_id=session_id,
            refresh_token=refresh,
            settings=settings,
        )


async def google_login(
    pool: Any,
    settings: Settings,
    *,
    id_token: str,
    device_label: str | None = None,
) -> dict[str, Any]:
    if not settings.google_client_id:
        raise AppError(
            503,
            "GOOGLE_LOGIN_DISABLED",
            "Google login unavailable",
            "Google OAuth is not configured on this deployment.",
        )
    try:
        from google.auth.transport import requests as google_requests
        from google.oauth2 import id_token as google_id_token

        claims = google_id_token.verify_oauth2_token(
            id_token, google_requests.Request(), settings.google_client_id
        )
    except Exception as exc:  # noqa: BLE001 - google-auth raises many subclasses
        raise AppError(401, "GOOGLE_TOKEN_INVALID", "Google sign-in failed", "Try again.") from exc

    email = claims.get("email")
    sub = claims.get("sub")
    if not email or not sub or not claims.get("email_verified", False):
        raise AppError(
            401,
            "GOOGLE_EMAIL_UNVERIFIED",
            "Google email not verified",
            "Use a verified Google account.",
        )

    async with auth_transaction(pool) as conn:
        row = await (
            await conn.execute(
                "SELECT app.upsert_google_user(%s, %s, %s) AS user_id",
                (email, sub, claims.get("name") or email.split("@")[0]),
            )
        ).fetchone()
        user_id = row["user_id"]
        await apply_context(conn, mode="auth", user_id=user_id)
        session_id, refresh = await _start_session(
            conn, user_id, settings, device_label or "Google login"
        )
        user = await _load_user(conn, user_id)
        return _tokens(
            conn,
            user_row=user,
            session_id=session_id,
            refresh_token=refresh,
            settings=settings,
        )


async def refresh_session(
    pool: Any,
    settings: Settings,
    *,
    refresh_token: str,
    device_label: str | None = None,
) -> dict[str, Any]:
    old_hash = sha256_hex(refresh_token)
    new_token = new_refresh_token()
    new_hash = sha256_hex(new_token)
    expires_at = datetime.now(UTC) + timedelta(seconds=settings.refresh_token_ttl_seconds)
    async with auth_transaction(pool) as conn:
        row = await (
            await conn.execute(
                "SELECT user_id, session_id FROM app.rotate_user_session(%s, %s, %s, %s)",
                (old_hash, new_hash, device_label, expires_at),
            )
        ).fetchone()
        if row is None or row["user_id"] is None:
            raise AppError(
                401, "REFRESH_INVALID", "Session expired", "Sign in again."
            )
        user_id = row["user_id"]
        session_id = row["session_id"]
        await apply_context(conn, mode="auth", user_id=user_id)
        user = await _load_user(conn, user_id)
        return _tokens(
            conn,
            user_row=user,
            session_id=session_id,
            refresh_token=new_token,
            settings=settings,
        )


async def prepare_password_reset(
    pool: Any,
    settings: Settings,
    *,
    email: str,
) -> tuple[str, str, str] | None:
    """Create a 15-minute reset token and return (to, subject, text).

    Returns None when the email has no active email/password account; the
    caller always shows the same generic message, so this is not observable.
    """
    token = new_refresh_token()
    expires_at = datetime.now(UTC) + timedelta(minutes=15)
    async with auth_transaction(pool) as conn:
        row = await (
            await conn.execute(
                "SELECT app.create_password_reset_token(%s, %s, %s) AS created",
                (email.strip().lower(), sha256_hex(token), expires_at),
            )
        ).fetchone()
    if row is None or not row["created"]:
        return None
    reset_url = f"{settings.public_base_url.rstrip('/')}/reset-password?token={quote(token)}"
    subject, text = password_reset_email(settings, reset_url=reset_url)
    return email.strip().lower(), subject, text


async def reset_password(pool: Any, *, token: str, new_password: str) -> None:
    """Consume a reset token, set the new password and revoke all sessions."""
    credential_hash = hash_password(new_password)
    async with auth_transaction(pool) as conn:
        row = await (
            await conn.execute(
                "SELECT app.consume_password_reset_token(%s, %s) AS user_id",
                (sha256_hex(token), credential_hash),
            )
        ).fetchone()
    if row is None or row["user_id"] is None:
        raise AppError(
            400,
            "RESET_TOKEN_INVALID",
            "Reset link expired",
            "This link is invalid or has expired. Request a new one.",
        )


async def logout_session(pool: Any, *, session_id: uuid.UUID, user_id: uuid.UUID) -> None:
    async with auth_transaction(pool, user_id=user_id) as conn:
        await conn.execute("SELECT app.revoke_user_session(%s)", (session_id,))


async def load_me(pool: Any, *, user_id: uuid.UUID) -> dict[str, Any]:
    async with auth_transaction(pool, user_id=user_id) as conn:
        user = await _load_user(conn, user_id)
        memberships = await (
            await conn.execute(
                """
                SELECT mm.merchant_id, mm.role, m.slug, m.display_name, m.status
                FROM merchant_members mm
                JOIN merchants m ON m.id = mm.merchant_id
                WHERE mm.user_id = %s AND mm.is_active = true
                ORDER BY m.display_name ASC
                """,
                (user_id,),
            )
        ).fetchall()
        return {
            "user": {
                "id": user["id"],
                "full_name": user["full_name"],
                "email": user["primary_email"],
                "email_verified": user["email_verified_at"] is not None,
                "is_platform_admin": bool(user["is_platform_admin"]),
            },
            "memberships": [
                {
                    "merchant_id": row["merchant_id"],
                    "slug": row["slug"],
                    "display_name": row["display_name"],
                    "role": row["role"],
                    "status": row["status"],
                    "permissions": sorted(permissions_for(row["role"])),
                }
                for row in memberships
            ],
        }
