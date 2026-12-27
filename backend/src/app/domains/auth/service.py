from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any
from urllib.parse import quote

import jwt
from psycopg import AsyncConnection
from psycopg import errors as pg_errors

from app.config import Settings
from app.db.context import apply_context, auth_transaction
from app.email import password_reset_email
from app.errors import AppError
from app.middleware.rbac import permissions_for
from app.password_policy import ensure_password_allowed
from app.security import (
    MFA_CHALLENGE_TTL_SECONDS,
    create_access_token,
    create_mfa_challenge_token,
    decode_mfa_challenge_token,
    hash_password,
    new_refresh_token,
    password_needs_rehash,
    sha256_hex,
    verify_password,
)
from app.totp import (
    build_otpauth_uri,
    decrypt_totp_secret,
    encrypt_totp_secret,
    generate_recovery_codes,
    generate_totp_secret,
    hash_recovery_code,
    match_recovery_code,
    verify_totp,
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
            "mfa_enabled": user_row.get("totp_enabled_at") is not None,
            "has_passkey": bool(user_row.get("has_passkey", False)),
        },
    }


async def _load_user(conn: AsyncConnection, user_id: uuid.UUID) -> dict[str, Any]:
    row = await (
        await conn.execute(
            """
            SELECT id, full_name, primary_email, primary_phone, is_platform_admin,
                   status, email_verified_at, totp_enabled_at,
                   EXISTS (
                       SELECT 1 FROM user_passkeys p WHERE p.user_id = users.id
                   ) AS has_passkey
            FROM users
            WHERE id = %s
            """,
            (user_id,),
        )
    ).fetchone()
    if row is None or row["status"] != "active":
        raise AppError(401, "ACCOUNT_INACTIVE", "Account inactive", "Contact support.")
    return row


async def _load_mfa_row(conn: AsyncConnection, user_id: uuid.UUID) -> dict[str, Any]:
    row = await (
        await conn.execute(
            """
            SELECT totp_secret, totp_enabled_at, totp_last_used_step,
                   totp_recovery_hashes
            FROM users
            WHERE id = %s
            """,
            (user_id,),
        )
    ).fetchone()
    if row is None:
        raise AppError(401, "ACCOUNT_INACTIVE", "Account inactive", "Contact support.")
    return row


async def _start_session(
    conn: AsyncConnection,
    user_id: uuid.UUID,
    settings: Settings,
    device_label: str | None,
    *,
    mfa_verified: bool = False,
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
    if mfa_verified:
        # Column-level grant + the users_self_update-style policy on sessions.
        await conn.execute(
            "UPDATE user_sessions SET mfa_verified = true WHERE id = %s",
            (row["session_id"],),
        )
    return row["session_id"], refresh_token


def _mfa_challenge(user_row: dict[str, Any], settings: Settings) -> dict[str, Any]:
    """The second-factor prompt: no session is created until the code checks out."""
    return {
        "mfa_required": True,
        "challenge_token": create_mfa_challenge_token(user_row["id"], settings),
        "expires_in": MFA_CHALLENGE_TTL_SECONDS,
    }


async def _verify_account_password(
    conn: AsyncConnection, user_id: uuid.UUID, password: str | None
) -> None:
    """Re-authentication for security changes; passwordless accounts skip it."""
    row = await (
        await conn.execute(
            "SELECT credential_hash FROM user_identities "
            "WHERE user_id = %s AND provider = 'email_password'",
            (user_id,),
        )
    ).fetchone()
    if row is None or row["credential_hash"] is None:
        return
    if not password or not verify_password(password, row["credential_hash"]):
        raise AppError(
            401, "INVALID_CREDENTIALS", "Wrong password", "Enter your current password."
        )


async def verify_account_password_strict(
    conn: AsyncConnection, user_id: uuid.UUID, password: str | None
) -> None:
    """Step-up variant: accounts without a password must use another factor.

    Unlike ``_verify_account_password`` (which MFA setup tolerates for
    passwordless accounts), a UPI change must never be authorized by a bare
    session, so a missing password identity is an explicit failure.
    """
    row = await (
        await conn.execute(
            "SELECT credential_hash FROM user_identities "
            "WHERE user_id = %s AND provider = 'email_password'",
            (user_id,),
        )
    ).fetchone()
    if row is None or row["credential_hash"] is None:
        raise AppError(
            409,
            "STEPUP_PASSWORD_UNAVAILABLE",
            "Password sign-in not available",
            "This account signs in with Google. Confirm with a passkey or "
            "an authenticator code instead.",
        )
    if not password or not verify_password(password, row["credential_hash"]):
        raise AppError(
            401, "INVALID_CREDENTIALS", "Wrong password", "Enter your current password."
        )


PASSKEY_ENROLLMENT_FRESH_SESSION_SECONDS = 10 * 60


async def require_passkey_enrollment_step_up(
    conn: AsyncConnection,
    *,
    user_id: uuid.UUID,
    session_id: uuid.UUID,
    session_mfa_verified: bool,
    password: str | None,
) -> None:
    """Require fresh proof before adding a passkey (a login factor).

    A passkey added from a stolen, long-lived session would otherwise keep
    working after the owner signs out. Accepted proofs: the account password,
    an MFA-verified session, or a session created in the last 10 minutes (so
    the post-login enrollment prompt does not ask for the password again).
    """
    password_row = await (
        await conn.execute(
            "SELECT credential_hash FROM user_identities "
            "WHERE user_id = %s AND provider = 'email_password'",
            (user_id,),
        )
    ).fetchone()
    has_password = bool(password_row and password_row["credential_hash"])
    if password:
        if not has_password:
            raise AppError(
                409,
                "STEPUP_PASSWORD_UNAVAILABLE",
                "Password sign-in not available",
                "Confirm with an authenticator code instead.",
            )
        if not verify_password(password, password_row["credential_hash"]):
            raise AppError(
                401, "INVALID_CREDENTIALS", "Wrong password", "Enter your current password."
            )
        return
    if session_mfa_verified:
        return
    if session_id is not None:
        session_row = await (
            await conn.execute(
                "SELECT created_at FROM user_sessions WHERE id = %s", (session_id,)
            )
        ).fetchone()
        if session_row is not None:
            age = (datetime.now(UTC) - session_row["created_at"]).total_seconds()
            if 0 <= age <= PASSKEY_ENROLLMENT_FRESH_SESSION_SECONDS:
                return
    if has_password:
        raise AppError(
            409,
            "STEPUP_PASSWORD_REQUIRED",
            "Confirm it's you",
            "Enter your password to add a passkey.",
        )
    raise AppError(
        409,
        "STEPUP_REQUIRED",
        "Confirm it's you",
        "Sign in again with two-factor authentication, then add a passkey.",
    )


async def has_passkeys(conn: AsyncConnection, user_id: uuid.UUID) -> bool:
    row = await (
        await conn.execute(
            "SELECT 1 FROM user_passkeys WHERE user_id = %s LIMIT 1", (user_id,)
        )
    ).fetchone()
    return row is not None


async def consume_totp_code(
    conn: AsyncConnection,
    user_id: uuid.UUID,
    code: str,
    settings: Settings,
) -> None:
    """Public wrapper around the TOTP/recovery-code burn used at login."""
    mfa_row = await _load_mfa_row(conn, user_id)
    if mfa_row["totp_enabled_at"] is None or not mfa_row["totp_secret"]:
        raise AppError(
            409,
            "STEPUP_CODE_UNAVAILABLE",
            "Authenticator not set up",
            "Two-factor authentication is not enabled on this account.",
        )
    await _consume_code(conn, user_id, mfa_row, code, settings)


async def _consume_code(
    conn: AsyncConnection,
    user_id: uuid.UUID,
    mfa_row: dict[str, Any],
    code: str,
    settings: Settings,
) -> None:
    """Accept one TOTP code or recovery code, and burn it.

    Both updates are conditional in SQL, so two concurrent logins with the
    same code cannot both succeed.
    """
    secret = decrypt_totp_secret(mfa_row["totp_secret"], settings)
    step = verify_totp(secret, code, last_used_step=mfa_row["totp_last_used_step"])
    if step is not None:
        row = await (
            await conn.execute(
                """
                UPDATE users
                   SET totp_last_used_step = %s
                 WHERE id = %s
                   AND (totp_last_used_step IS NULL OR totp_last_used_step < %s)
                RETURNING totp_last_used_step
                """,
                (step, user_id, step),
            )
        ).fetchone()
        if row is not None:
            return
    else:
        hashes = list(mfa_row["totp_recovery_hashes"] or [])
        matched = match_recovery_code(code, hashes)
        if matched is not None:
            row = await (
                await conn.execute(
                    """
                    UPDATE users
                       SET totp_recovery_hashes = array_remove(totp_recovery_hashes, %s)
                     WHERE id = %s
                       AND %s = ANY(totp_recovery_hashes)
                    RETURNING totp_recovery_hashes
                    """,
                    (matched, user_id, matched),
                )
            ).fetchone()
            if row is not None:
                return
    raise AppError(
        401,
        "MFA_CODE_INVALID",
        "Invalid code",
        "Check the authenticator code (or use a recovery code) and retry.",
    )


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
    await ensure_password_allowed(password, settings, email=normalized_email)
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
            409,
            "EMAIL_IN_USE",
            "Account already exists",
            "This account already exists. Sign in to continue.",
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
        user = await _load_user(conn, user_id)
        if user["totp_enabled_at"] is not None:
            return _mfa_challenge(user, settings)
        session_id, refresh = await _start_session(
            conn, user_id, settings, device_label or "Email login"
        )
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
                "SELECT user_id, outcome FROM app.upsert_google_user(%s, %s, %s)",
                (email, sub, claims.get("name") or email.split("@")[0]),
            )
        ).fetchone()
        if row is None or row["outcome"] == "unverified_conflict":
            raise AppError(
                409,
                "GOOGLE_ACCOUNT_UNVERIFIED",
                "Confirm this account first",
                "An account with this email already exists and is not verified yet. "
                "Sign in with your password and verify your email, or use another "
                "Google account.",
            )
        user_id = row["user_id"]
        await apply_context(conn, mode="auth", user_id=user_id)
        user = await _load_user(conn, user_id)
        if user["totp_enabled_at"] is not None:
            return _mfa_challenge(user, settings)
        session_id, refresh = await _start_session(
            conn, user_id, settings, device_label or "Google login"
        )
        return _tokens(
            conn,
            user_row=user,
            session_id=session_id,
            refresh_token=refresh,
            settings=settings,
        )


async def verify_mfa_login(
    pool: Any,
    settings: Settings,
    *,
    challenge_token: str,
    code: str,
    device_label: str | None = None,
) -> dict[str, Any]:
    """Second step of login: exchange the challenge + code for real tokens."""
    try:
        user_id = decode_mfa_challenge_token(challenge_token, settings)
    except (jwt.PyJWTError, ValueError) as exc:
        raise AppError(
            401, "MFA_CHALLENGE_INVALID", "Sign-in expired", "Sign in again."
        ) from exc
    async with auth_transaction(pool, user_id=user_id) as conn:
        user = await _load_user(conn, user_id)
        mfa_row = await _load_mfa_row(conn, user_id)
        if mfa_row["totp_enabled_at"] is None or not mfa_row["totp_secret"]:
            raise AppError(
                409, "MFA_NOT_ENABLED", "Two-factor is off", "Sign in normally."
            )
        await _consume_code(conn, user_id, mfa_row, code, settings)
        session_id, refresh = await _start_session(
            conn, user_id, settings, device_label or "MFA login", mfa_verified=True
        )
        return _tokens(
            conn,
            user_row=user,
            session_id=session_id,
            refresh_token=refresh,
            settings=settings,
        )


async def start_mfa_setup(
    pool: Any, settings: Settings, *, user_id: uuid.UUID
) -> dict[str, Any]:
    """Generate a pending secret and the otpauth URI for the QR code."""
    async with auth_transaction(pool, user_id=user_id) as conn:
        user = await _load_user(conn, user_id)
        mfa_row = await _load_mfa_row(conn, user_id)
        if mfa_row["totp_enabled_at"] is not None:
            raise AppError(
                409,
                "MFA_ALREADY_ENABLED",
                "Two-factor is already on",
                "Disable it first to enroll a new device.",
            )
        secret = generate_totp_secret()
        await conn.execute(
            "UPDATE users SET totp_secret = %s WHERE id = %s",
            (encrypt_totp_secret(secret, settings), user_id),
        )
        return {
            "secret": secret,
            "otpauth_uri": build_otpauth_uri(
                secret,
                issuer=settings.app_name,
                account=user["primary_email"] or user["full_name"],
            ),
        }


async def enable_mfa(
    pool: Any,
    settings: Settings,
    *,
    user_id: uuid.UUID,
    session_id: uuid.UUID,
    code: str,
    password: str | None,
) -> dict[str, Any]:
    """Confirm the pending secret with one code; return recovery codes once."""
    async with auth_transaction(pool, user_id=user_id) as conn:
        mfa_row = await _load_mfa_row(conn, user_id)
        if mfa_row["totp_enabled_at"] is not None:
            raise AppError(
                409, "MFA_ALREADY_ENABLED", "Two-factor is already on", "Nothing to do."
            )
        if not mfa_row["totp_secret"]:
            raise AppError(
                409,
                "MFA_SETUP_REQUIRED",
                "Start setup first",
                "Request the QR code, then enter a code from it.",
            )
        await _verify_account_password(conn, user_id, password)
        secret = decrypt_totp_secret(mfa_row["totp_secret"], settings)
        step = verify_totp(secret, code)
        if step is None:
            raise AppError(
                401, "MFA_CODE_INVALID", "Invalid code", "Check the code in your authenticator."
            )
        recovery_codes = generate_recovery_codes()
        await conn.execute(
            """
            UPDATE users
               SET totp_enabled_at = now(),
                   totp_last_used_step = %s,
                   totp_recovery_hashes = %s
             WHERE id = %s
            """,
            (step, [hash_recovery_code(c) for c in recovery_codes], user_id),
        )
        # The person who just proved password + authenticator keeps this session.
        await conn.execute(
            "UPDATE user_sessions SET mfa_verified = true WHERE id = %s", (session_id,)
        )
        return {"recovery_codes": recovery_codes}


async def disable_mfa(
    pool: Any,
    settings: Settings,
    *,
    user_id: uuid.UUID,
    code: str,
    password: str | None,
) -> None:
    async with auth_transaction(pool, user_id=user_id) as conn:
        mfa_row = await _load_mfa_row(conn, user_id)
        if mfa_row["totp_enabled_at"] is None:
            raise AppError(409, "MFA_NOT_ENABLED", "Two-factor is off", "Nothing to do.")
        await _verify_account_password(conn, user_id, password)
        await _consume_code(conn, user_id, mfa_row, code, settings)
        await conn.execute(
            """
            UPDATE users
               SET totp_secret = NULL,
                   totp_enabled_at = NULL,
                   totp_last_used_step = NULL,
                   totp_recovery_hashes = '{}'
             WHERE id = %s
            """,
            (user_id,),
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


async def reset_password(
    pool: Any, settings: Settings, *, token: str, new_password: str
) -> uuid.UUID:
    """Consume a reset token, set the new password and revoke all sessions."""
    await ensure_password_allowed(new_password, settings)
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
    return row["user_id"]


async def logout_session(pool: Any, *, session_id: uuid.UUID, user_id: uuid.UUID) -> None:
    async with auth_transaction(pool, user_id=user_id) as conn:
        await conn.execute("SELECT app.revoke_user_session(%s)", (session_id,))


async def list_sessions(
    pool: Any, *, user_id: uuid.UUID, current_session_id: uuid.UUID
) -> list[dict[str, Any]]:
    async with auth_transaction(pool, user_id=user_id) as conn:
        rows = await (
            await conn.execute(
                """
                SELECT id, device_label, mfa_verified, created_at, last_used_at, expires_at
                FROM user_sessions
                WHERE user_id = %s
                  AND revoked_at IS NULL
                  AND expires_at > now()
                ORDER BY last_used_at DESC
                """,
                (user_id,),
            )
        ).fetchall()
    return [
        {
            "id": row["id"],
            "device_label": row["device_label"],
            "mfa_verified": bool(row["mfa_verified"]),
            "current": row["id"] == current_session_id,
            "created_at": row["created_at"],
            "last_used_at": row["last_used_at"],
            "expires_at": row["expires_at"],
        }
        for row in rows
    ]


async def revoke_session(
    pool: Any, *, user_id: uuid.UUID, session_id: uuid.UUID
) -> bool:
    async with auth_transaction(pool, user_id=user_id) as conn:
        row = await (
            await conn.execute(
                "SELECT app.revoke_user_session_for_user(%s, %s) AS removed",
                (user_id, session_id),
            )
        ).fetchone()
        return bool(row and row["removed"])


async def revoke_all_sessions(pool: Any, *, user_id: uuid.UUID) -> int:
    async with auth_transaction(pool, user_id=user_id) as conn:
        row = await (
            await conn.execute(
                "SELECT app.revoke_all_user_sessions(%s) AS removed",
                (user_id,),
            )
        ).fetchone()
        return int(row["removed"]) if row else 0


async def load_me(
    pool: Any, *, user_id: uuid.UUID, session_mfa_verified: bool = False
) -> dict[str, Any]:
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
                "mfa_enabled": user["totp_enabled_at"] is not None,
                "has_passkey": bool(user.get("has_passkey", False)),
            },
            "session_mfa_verified": session_mfa_verified,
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
