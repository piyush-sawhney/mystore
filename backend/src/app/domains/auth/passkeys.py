"""WebAuthn passkeys: registration, passwordless login and UPI step-up.

Challenges are single-use rows in ``webauthn_challenges`` consumed through
SECURITY DEFINER helpers (migration 0053); verification itself is done by
the ``webauthn`` library against the stored COSE public key. A passkey
assertion with user verification counts as a full second factor, so passkey
login skips the TOTP prompt only when the authenticator verified the user.
"""

from __future__ import annotations

import json
import secrets
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import webauthn
from psycopg import AsyncConnection
from psycopg import errors as pg_errors
from webauthn.helpers.structs import (
    AuthenticatorSelectionCriteria,
    PublicKeyCredentialDescriptor,
    PublicKeyCredentialType,
    ResidentKeyRequirement,
    UserVerificationRequirement,
)

from app.config import Settings
from app.db.context import apply_context, auth_transaction
from app.domains.auth.service import (
    _load_user,
    _mfa_challenge,
    _start_session,
    _tokens,
    require_passkey_enrollment_step_up,
)
from app.errors import AppError

CHALLENGE_TTL_SECONDS = 5 * 60


def _options_dict(options: Any) -> dict[str, Any]:
    return json.loads(webauthn.options_to_json(options))


def _invalid(detail: str = "The passkey check failed. Try again.") -> AppError:
    return AppError(401, "PASSKEY_INVALID", "Passkey check failed", detail)


async def _consume_challenge(
    conn: AsyncConnection,
    challenge_id: uuid.UUID,
    *,
    purpose: str,
    expected_user_id: uuid.UUID | None = None,
    expected_merchant_id: uuid.UUID | None = None,
) -> bytes:
    row = await (
        await conn.execute(
            "SELECT user_id, purpose, merchant_id, challenge "
            "FROM app.consume_webauthn_challenge(%s)",
            (challenge_id,),
        )
    ).fetchone()
    if row is None:
        raise _invalid("This passkey prompt expired. Start again.")
    if row["purpose"] != purpose:
        raise _invalid("This passkey prompt is for something else. Start again.")
    if expected_user_id is not None and row["user_id"] != expected_user_id:
        raise _invalid()
    if expected_merchant_id is not None and row["merchant_id"] != expected_merchant_id:
        raise _invalid()
    return bytes(row["challenge"])


async def _create_challenge(
    conn: AsyncConnection,
    *,
    user_id: uuid.UUID | None,
    purpose: str,
    merchant_id: uuid.UUID | None,
    challenge: bytes,
) -> uuid.UUID:
    expires_at = datetime.now(UTC) + timedelta(seconds=CHALLENGE_TTL_SECONDS)
    row = await (
        await conn.execute(
            "SELECT app.create_webauthn_challenge(%s, %s, %s, %s, %s) AS id",
            (user_id, purpose, merchant_id, challenge, expires_at),
        )
    ).fetchone()
    return row["id"]


async def _user_credential_descriptors(
    conn: AsyncConnection, user_id: uuid.UUID
) -> list[PublicKeyCredentialDescriptor]:
    rows = await (
        await conn.execute(
            "SELECT credential_id FROM user_passkeys WHERE user_id = %s ORDER BY created_at",
            (user_id,),
        )
    ).fetchall()
    return [
        PublicKeyCredentialDescriptor(
            id=bytes(row["credential_id"]), type=PublicKeyCredentialType.PUBLIC_KEY
        )
        for row in rows
    ]


async def verify_passkey_assertion(
    conn: AsyncConnection,
    settings: Settings,
    *,
    challenge_id: uuid.UUID,
    credential: dict[str, Any],
    purpose: str,
    expected_user_id: uuid.UUID | None = None,
    expected_merchant_id: uuid.UUID | None = None,
    require_user_verification: bool = False,
) -> tuple[uuid.UUID, Any]:
    """Consume the challenge and verify the assertion in ``credential``.

    Returns ``(user_id, VerifiedAuthentication)``. Works on any connection
    whose transaction can execute the definer helpers (auth or workspace).
    """
    expected_challenge = await _consume_challenge(
        conn,
        challenge_id,
        purpose=purpose,
        expected_user_id=expected_user_id,
        expected_merchant_id=expected_merchant_id,
    )
    raw_id = credential.get("rawId") or credential.get("id")
    if not isinstance(raw_id, str) or not raw_id:
        raise _invalid()
    try:
        credential_id = webauthn.base64url_to_bytes(raw_id)
    except Exception as exc:  # noqa: BLE001 - malformed client payload
        raise _invalid() from exc
    key_row = await (
        await conn.execute(
            "SELECT passkey_id, user_id, public_key, sign_count "
            "FROM app.get_passkey_by_credential(%s)",
            (credential_id,),
        )
    ).fetchone()
    if key_row is None:
        raise _invalid("This passkey is not registered on this account.")
    if expected_user_id is not None and key_row["user_id"] != expected_user_id:
        raise _invalid()
    try:
        verified = webauthn.verify_authentication_response(
            credential=credential,
            expected_challenge=expected_challenge,
            expected_rp_id=settings.webauthn_rp_id_resolved,
            expected_origin=settings.webauthn_origin_resolved,
            credential_public_key=bytes(key_row["public_key"]),
            credential_current_sign_count=int(key_row["sign_count"] or 0),
            require_user_verification=require_user_verification,
        )
    except Exception as exc:  # noqa: BLE001 - library raises several subclasses
        raise _invalid() from exc
    stored_sign_count = int(key_row["sign_count"] or 0)
    new_sign_count = int(verified.new_sign_count or 0)
    # Some authenticators (especially synced platform passkeys) always report
    # 0; only a positive count going backwards is a clone signal.
    if stored_sign_count > 0 and new_sign_count > 0 and new_sign_count < stored_sign_count:
        raise _invalid("This passkey looks like a copy. Use another sign-in method.")
    await conn.execute(
        "SELECT app.touch_passkey(%s, %s)",
        (credential_id, new_sign_count),
    )
    return key_row["user_id"], verified


# ---------------------------------------------------------------------------
# Registration (authenticated).
# ---------------------------------------------------------------------------


async def passkey_register_options(
    pool: Any, settings: Settings, *, user_id: uuid.UUID
) -> dict[str, Any]:
    async with auth_transaction(pool, user_id=user_id) as conn:
        user = await _load_user(conn, user_id)
        challenge = secrets.token_bytes(32)
        options = webauthn.generate_registration_options(
            rp_id=settings.webauthn_rp_id_resolved,
            rp_name=settings.app_name,
            user_name=user["primary_email"] or str(user_id),
            user_id=user_id.bytes,
            user_display_name=user["full_name"],
            challenge=challenge,
            authenticator_selection=AuthenticatorSelectionCriteria(
                resident_key=ResidentKeyRequirement.REQUIRED,
                user_verification=UserVerificationRequirement.REQUIRED,
            ),
            exclude_credentials=await _user_credential_descriptors(conn, user_id),
        )
        challenge_id = await _create_challenge(
            conn, user_id=user_id, purpose="register", merchant_id=None, challenge=challenge
        )
        return {"challenge_id": challenge_id, "options": _options_dict(options)}


async def passkey_register_verify(
    pool: Any,
    settings: Settings,
    *,
    user_id: uuid.UUID,
    challenge_id: uuid.UUID,
    credential: dict[str, Any],
    name: str | None,
    session_id: uuid.UUID | None = None,
    session_mfa_verified: bool = False,
    password: str | None = None,
) -> dict[str, Any]:
    async with auth_transaction(pool, user_id=user_id) as conn:
        await require_passkey_enrollment_step_up(
            conn,
            user_id=user_id,
            session_id=session_id,
            session_mfa_verified=session_mfa_verified,
            password=password,
        )
        expected_challenge = await _consume_challenge(
            conn, challenge_id, purpose="register", expected_user_id=user_id
        )
        try:
            verified = webauthn.verify_registration_response(
                credential=credential,
                expected_challenge=expected_challenge,
                expected_rp_id=settings.webauthn_rp_id_resolved,
                expected_origin=settings.webauthn_origin_resolved,
                require_user_verification=True,
            )
        except Exception as exc:  # noqa: BLE001 - library raises several subclasses
            raise _invalid("Could not register this passkey. Try again.") from exc
        transports = credential.get("transports") if isinstance(credential, dict) else None
        try:
            row = await (
                await conn.execute(
                    """
                    INSERT INTO user_passkeys
                        (user_id, credential_id, public_key, transports, name)
                    VALUES (%s, %s, %s, %s, %s)
                    RETURNING id, created_at
                    """,
                    (
                        user_id,
                        verified.credential_id,
                        verified.credential_public_key,
                        json.dumps(transports or []),
                        name,
                    ),
                )
            ).fetchone()
        except pg_errors.UniqueViolation as exc:
            raise AppError(
                409,
                "PASSKEY_IN_USE",
                "Passkey already registered",
                "This passkey is already on an account.",
            ) from exc
        return {"id": row["id"], "created_at": row["created_at"]}


async def list_passkeys(pool: Any, *, user_id: uuid.UUID) -> list[dict[str, Any]]:
    async with auth_transaction(pool, user_id=user_id) as conn:
        rows = await (
            await conn.execute(
                """
                SELECT id, name, created_at, last_used_at
                  FROM user_passkeys
                 WHERE user_id = %s
                 ORDER BY created_at
                """,
                (user_id,),
            )
        ).fetchall()
        return [dict(row) for row in rows]


async def delete_passkey(pool: Any, *, user_id: uuid.UUID, passkey_id: uuid.UUID) -> bool:
    async with auth_transaction(pool, user_id=user_id) as conn:
        cursor = await conn.execute(
            "DELETE FROM user_passkeys WHERE id = %s AND user_id = %s",
            (passkey_id, user_id),
        )
        return cursor.rowcount > 0


# ---------------------------------------------------------------------------
# UPI step-up (authenticated workspace connection).
# ---------------------------------------------------------------------------


async def passkey_stepup_options(
    conn: AsyncConnection,
    settings: Settings,
    *,
    user_id: uuid.UUID,
    merchant_id: uuid.UUID,
) -> dict[str, Any]:
    descriptors = await _user_credential_descriptors(conn, user_id)
    if not descriptors:
        raise AppError(
            409,
            "PASSKEY_NOT_REGISTERED",
            "No passkey on this account",
            "Add a passkey in Settings first, or confirm with your password.",
        )
    challenge = secrets.token_bytes(32)
    options = webauthn.generate_authentication_options(
        rp_id=settings.webauthn_rp_id_resolved,
        challenge=challenge,
        allow_credentials=descriptors,
        user_verification=UserVerificationRequirement.REQUIRED,
    )
    challenge_id = await _create_challenge(
        conn,
        user_id=user_id,
        purpose="stepup",
        merchant_id=merchant_id,
        challenge=challenge,
    )
    return {"challenge_id": challenge_id, "options": _options_dict(options)}


# ---------------------------------------------------------------------------
# Passwordless login (discoverable credential).
# ---------------------------------------------------------------------------


async def passkey_login_options(pool: Any, settings: Settings) -> dict[str, Any]:
    challenge = secrets.token_bytes(32)
    options = webauthn.generate_authentication_options(
        rp_id=settings.webauthn_rp_id_resolved,
        challenge=challenge,
        user_verification=UserVerificationRequirement.PREFERRED,
    )
    async with auth_transaction(pool) as conn:
        challenge_id = await _create_challenge(
            conn, user_id=None, purpose="login", merchant_id=None, challenge=challenge
        )
    return {"challenge_id": challenge_id, "options": _options_dict(options)}


async def passkey_login(
    pool: Any,
    settings: Settings,
    *,
    challenge_id: uuid.UUID,
    credential: dict[str, Any],
    device_label: str | None = None,
) -> dict[str, Any]:
    async with auth_transaction(pool) as conn:
        user_id, verified = await verify_passkey_assertion(
            conn,
            settings,
            challenge_id=challenge_id,
            credential=credential,
            purpose="login",
            require_user_verification=False,
        )
        await apply_context(conn, mode="auth", user_id=user_id)
        user = await _load_user(conn, user_id)
        if user["totp_enabled_at"] is not None and not verified.user_verified:
            return _mfa_challenge(user, settings)
        session_id, refresh = await _start_session(
            conn,
            user_id,
            settings,
            device_label or "Passkey login",
            mfa_verified=bool(verified.user_verified),
        )
        return _tokens(
            conn,
            user_row=user,
            session_id=session_id,
            refresh_token=refresh,
            settings=settings,
        )
