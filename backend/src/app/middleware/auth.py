from __future__ import annotations

import uuid
from dataclasses import dataclass
from typing import Any, cast

import jwt
from fastapi import Request

from app.config import Settings
from app.db.context import auth_transaction
from app.errors import AppError
from app.security import decode_access_token


@dataclass(slots=True, frozen=True)
class AuthUser:
    user_id: uuid.UUID
    session_id: uuid.UUID
    full_name: str
    email: str | None
    is_platform_admin: bool
    mfa_enabled: bool = False
    session_mfa_verified: bool = False


def _bearer_token(request: Request) -> str:
    header = request.headers.get("authorization", "")
    scheme, _, token = header.partition(" ")
    if scheme.lower() != "bearer" or not token.strip():
        raise AppError(
            401,
            "AUTH_REQUIRED",
            "Authentication required",
            "Provide a valid Bearer access token.",
        )
    return token.strip()


async def resolve_auth_user(request: Request) -> AuthUser:
    settings: Settings = request.app.state.settings
    token = _bearer_token(request)
    try:
        claims = decode_access_token(token, settings)
    except jwt.ExpiredSignatureError as exc:
        raise AppError(
            401, "ACCESS_TOKEN_EXPIRED", "Access token expired", "Refresh your session."
        ) from exc
    except jwt.PyJWTError as exc:
        raise AppError(
            401, "INVALID_ACCESS_TOKEN", "Invalid access token", "Sign in again."
        ) from exc

    try:
        user_id = uuid.UUID(str(claims["sub"]))
        session_id = uuid.UUID(str(claims["sid"]))
    except (KeyError, ValueError) as exc:
        raise AppError(
            401, "INVALID_ACCESS_TOKEN", "Invalid access token", "Sign in again."
        ) from exc

    pools = request.app.state.pools
    async with auth_transaction(pools.runtime, user_id=user_id) as conn:
        row = await (
            await conn.execute(
                "SELECT app.get_active_session_user(%s) AS user_id", (session_id,)
            )
        ).fetchone()
        if row is None or row["user_id"] is None or row["user_id"] != user_id:
            raise AppError(
                401,
                "SESSION_REVOKED",
                "Session is no longer active",
                "Sign in again.",
            )
        profile = await (
            await conn.execute(
                """
                SELECT id, full_name, primary_email, is_platform_admin, totp_enabled_at
                FROM users
                WHERE id = %s AND status = 'active'
                """,
                (user_id,),
            )
        ).fetchone()
        if profile is None:
            raise AppError(401, "ACCOUNT_INACTIVE", "Account inactive", "Contact support.")
        session_row = await (
            await conn.execute(
                "SELECT mfa_verified FROM user_sessions WHERE id = %s", (session_id,)
            )
        ).fetchone()

    return AuthUser(
        user_id=profile["id"],
        session_id=session_id,
        full_name=profile["full_name"],
        email=profile["primary_email"],
        is_platform_admin=bool(profile["is_platform_admin"]),
        mfa_enabled=profile["totp_enabled_at"] is not None,
        session_mfa_verified=bool(
            cast("dict[str, Any]", session_row)["mfa_verified"]
        )
        if session_row
        else False,
    )


async def require_user(request: Request) -> AuthUser:
    return await resolve_auth_user(request)


async def require_platform_admin(request: Request) -> AuthUser:
    user = await resolve_auth_user(request)
    if not user.is_platform_admin:
        raise AppError(403, "ADMIN_ONLY", "Founder access only", "This surface is restricted.")
    return user
