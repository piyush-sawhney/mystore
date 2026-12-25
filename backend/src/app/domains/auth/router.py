from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, BackgroundTasks, Depends, Request, Response, status

from app.auth_audit import record_auth_event
from app.config import Settings
from app.db.context import auth_transaction
from app.domains.auth import passkeys, service
from app.domains.auth.schemas import (
    ForgotPasswordRequest,
    GoogleLoginRequest,
    LoginRequest,
    MeResponse,
    MessageResponse,
    MfaChallengeResponse,
    MfaDisableRequest,
    MfaEnableRequest,
    MfaEnableResponse,
    MfaSetupResponse,
    MfaVerifyRequest,
    PasskeyListResponse,
    PasskeyLoginRequest,
    PasskeyOptionsResponse,
    PasskeyRegisterVerifyRequest,
    PushSubscriptionRequest,
    RefreshRequest,
    RegisterRequest,
    ResetPasswordRequest,
    SessionListResponse,
    TokenResponse,
    VerifyEmailRequest,
)
from app.email import send_email
from app.email_verification import deliver_verification, verify_email
from app.errors import AppError
from app.middleware.auth import AuthUser, require_user
from app.rate_limit import enforce_auth_rate_limit, enforce_mfa_rate_limit

router = APIRouter(prefix="/auth", tags=["auth"])

REFRESH_COOKIE_PATH = "/api/v1/auth"


def _set_refresh_cookie(response: Response, settings: Settings, refresh_token: str) -> None:
    response.set_cookie(
        key=settings.refresh_cookie_name,
        value=refresh_token,
        max_age=settings.refresh_token_ttl_seconds,
        path=REFRESH_COOKIE_PATH,
        httponly=True,
        secure=settings.refresh_cookie_secure_resolved,
        samesite="lax",
    )


def _clear_refresh_cookie(response: Response, settings: Settings) -> None:
    response.delete_cookie(
        key=settings.refresh_cookie_name,
        path=REFRESH_COOKIE_PATH,
        httponly=True,
        secure=settings.refresh_cookie_secure_resolved,
        samesite="lax",
    )


async def _audit(
    request: Request,
    event: str,
    *,
    user_id: uuid.UUID | None = None,
    email: str | None = None,
    metadata: dict | None = None,
) -> None:
    await record_auth_event(
        request.app.state.pools.runtime,
        event=event,
        user_id=user_id,
        email=email,
        client_ip=request.client.host if request.client else None,
        user_agent=request.headers.get("user-agent"),
        metadata=metadata,
    )


@router.post("/register", response_model=TokenResponse, status_code=status.HTTP_201_CREATED)
async def register(
    request: Request,
    payload: RegisterRequest,
    background_tasks: BackgroundTasks,
    response: Response,
) -> dict:
    await enforce_auth_rate_limit(request, "register")
    result = await service.register_user(
        request.app.state.pools.runtime,
        request.app.state.settings,
        email=payload.email,
        password=payload.password,
        full_name=payload.full_name,
        phone=payload.phone,
        device_label="PWA signup",
        accepted_terms_version=payload.accepted_terms_version,
        accepted_privacy_version=payload.accepted_privacy_version,
        client_ip=request.client.host if request.client else None,
        user_agent=request.headers.get("user-agent"),
    )
    background_tasks.add_task(
        deliver_verification,
        request.app.state.pools.runtime,
        request.app.state.settings,
        result["user"]["id"],
    )
    _set_refresh_cookie(response, request.app.state.settings, result["refresh_token"])
    await _audit(
        request, "register", user_id=result["user"]["id"], email=payload.email
    )
    return result


@router.post("/login", response_model=TokenResponse | MfaChallengeResponse)
async def login(request: Request, payload: LoginRequest, response: Response) -> dict:
    await enforce_auth_rate_limit(request, "login", email=payload.email)
    try:
        result = await service.login_user(
            request.app.state.pools.runtime,
            request.app.state.settings,
            email=payload.email,
            password=payload.password,
            device_label=payload.device_label,
        )
    except AppError as exc:
        await _audit(
            request,
            "login_failed",
            email=payload.email,
            metadata={"provider": "email_password", "code": exc.code},
        )
        raise
    if result.get("refresh_token"):
        _set_refresh_cookie(response, request.app.state.settings, result["refresh_token"])
    await _audit(
        request,
        "login",
        user_id=result.get("user", {}).get("id"),
        email=payload.email,
        metadata={"mfa_required": bool(result.get("mfa_required"))},
    )
    return result


@router.post("/google", response_model=TokenResponse | MfaChallengeResponse)
async def google(request: Request, payload: GoogleLoginRequest, response: Response) -> dict:
    await enforce_auth_rate_limit(request, "google")
    try:
        result = await service.google_login(
            request.app.state.pools.runtime,
            request.app.state.settings,
            id_token=payload.id_token,
            device_label=payload.device_label,
        )
    except AppError as exc:
        await _audit(
            request,
            "login_failed",
            metadata={"provider": "google", "code": exc.code},
        )
        raise
    if result.get("refresh_token"):
        _set_refresh_cookie(response, request.app.state.settings, result["refresh_token"])
    await _audit(
        request,
        "login",
        user_id=result.get("user", {}).get("id"),
        metadata={
            "provider": "google",
            "mfa_required": bool(result.get("mfa_required")),
        },
    )
    return result


@router.post("/passkey/login/options", response_model=PasskeyOptionsResponse)
async def passkey_login_options(request: Request) -> dict:
    await enforce_auth_rate_limit(request, "passkey")
    return await passkeys.passkey_login_options(
        request.app.state.pools.runtime, request.app.state.settings
    )


@router.post("/passkey/login", response_model=TokenResponse | MfaChallengeResponse)
async def passkey_login(
    request: Request, payload: PasskeyLoginRequest, response: Response
) -> dict:
    await enforce_auth_rate_limit(request, "passkey")
    try:
        result = await passkeys.passkey_login(
            request.app.state.pools.runtime,
            request.app.state.settings,
            challenge_id=payload.challenge_id,
            credential=payload.credential,
            device_label=payload.device_label,
        )
    except AppError as exc:
        await _audit(
            request,
            "login_failed",
            metadata={"provider": "passkey", "code": exc.code},
        )
        raise
    if result.get("refresh_token"):
        _set_refresh_cookie(response, request.app.state.settings, result["refresh_token"])
    await _audit(
        request,
        "login",
        user_id=result.get("user", {}).get("id"),
        metadata={
            "provider": "passkey",
            "mfa_required": bool(result.get("mfa_required")),
        },
    )
    return result


@router.post("/passkey/register/options", response_model=PasskeyOptionsResponse)
async def passkey_register_options(
    request: Request,
    user: Annotated[AuthUser, Depends(require_user)],
) -> dict:
    await enforce_mfa_rate_limit(request, str(user.user_id))
    return await passkeys.passkey_register_options(
        request.app.state.pools.runtime,
        request.app.state.settings,
        user_id=user.user_id,
    )


@router.post("/passkey/register", response_model=MessageResponse, status_code=status.HTTP_201_CREATED)
async def passkey_register(
    request: Request,
    payload: PasskeyRegisterVerifyRequest,
    user: Annotated[AuthUser, Depends(require_user)],
) -> dict:
    await enforce_mfa_rate_limit(request, str(user.user_id))
    await passkeys.passkey_register_verify(
        request.app.state.pools.runtime,
        request.app.state.settings,
        user_id=user.user_id,
        challenge_id=payload.challenge_id,
        credential=payload.credential,
        name=payload.name,
        session_id=user.session_id,
        session_mfa_verified=user.session_mfa_verified,
        password=payload.password,
    )
    await _audit(
        request,
        "passkey_added",
        user_id=user.user_id,
        metadata={"name": payload.name},
    )
    return {"message": "Passkey added to this account."}


@router.get("/passkey/credentials", response_model=PasskeyListResponse)
async def passkey_credentials(
    request: Request,
    user: Annotated[AuthUser, Depends(require_user)],
) -> dict:
    rows = await passkeys.list_passkeys(
        request.app.state.pools.runtime, user_id=user.user_id
    )
    return {"credentials": rows}


@router.delete("/passkey/credentials/{passkey_id}", response_model=MessageResponse)
async def passkey_remove(
    request: Request,
    passkey_id: uuid.UUID,
    user: Annotated[AuthUser, Depends(require_user)],
) -> dict:
    await enforce_mfa_rate_limit(request, str(user.user_id))
    removed = await passkeys.delete_passkey(
        request.app.state.pools.runtime, user_id=user.user_id, passkey_id=passkey_id
    )
    if not removed:
        raise AppError(404, "PASSKEY_NOT_FOUND", "Passkey not found", "It may be gone.")
    await _audit(
        request,
        "passkey_removed",
        user_id=user.user_id,
        metadata={"passkey_id": str(passkey_id)},
    )
    return {"message": "Passkey removed."}


@router.post("/refresh", response_model=TokenResponse)
async def refresh(request: Request, payload: RefreshRequest, response: Response) -> dict:
    await enforce_auth_rate_limit(request, "refresh")
    settings = request.app.state.settings
    token = payload.refresh_token or request.cookies.get(settings.refresh_cookie_name)
    if not token:
        raise AppError(401, "REFRESH_INVALID", "Session expired", "Sign in again.")
    result = await service.refresh_session(
        request.app.state.pools.runtime,
        settings,
        refresh_token=token,
        device_label=payload.device_label,
    )
    _set_refresh_cookie(response, settings, result["refresh_token"])
    return result


@router.post("/mfa/verify", response_model=TokenResponse)
async def mfa_verify(request: Request, payload: MfaVerifyRequest, response: Response) -> dict:
    """Second login step when the account has an authenticator enrolled."""
    await enforce_mfa_rate_limit(request)
    try:
        result = await service.verify_mfa_login(
            request.app.state.pools.runtime,
            request.app.state.settings,
            challenge_token=payload.challenge_token,
            code=payload.code,
            device_label=payload.device_label,
        )
    except AppError as exc:
        await _audit(request, "mfa_verify_failed", metadata={"code": exc.code})
        raise
    _set_refresh_cookie(response, request.app.state.settings, result["refresh_token"])
    await _audit(
        request,
        "mfa_verify",
        user_id=result.get("user", {}).get("id"),
    )
    return result


@router.post("/mfa/setup", response_model=MfaSetupResponse)
async def mfa_setup(
    request: Request,
    user: Annotated[AuthUser, Depends(require_user)],
) -> dict:
    await enforce_mfa_rate_limit(request, str(user.user_id))
    result = await service.start_mfa_setup(
        request.app.state.pools.runtime,
        request.app.state.settings,
        user_id=user.user_id,
    )
    await _audit(request, "mfa_setup_started", user_id=user.user_id)
    return result


@router.post("/mfa/enable", response_model=MfaEnableResponse)
async def mfa_enable(
    request: Request,
    payload: MfaEnableRequest,
    user: Annotated[AuthUser, Depends(require_user)],
) -> dict:
    await enforce_mfa_rate_limit(request, str(user.user_id))
    result = await service.enable_mfa(
        request.app.state.pools.runtime,
        request.app.state.settings,
        user_id=user.user_id,
        session_id=user.session_id,
        code=payload.code,
        password=payload.password,
    )
    await _audit(request, "mfa_enabled", user_id=user.user_id)
    return result


@router.post("/mfa/disable", response_model=MessageResponse)
async def mfa_disable(
    request: Request,
    payload: MfaDisableRequest,
    user: Annotated[AuthUser, Depends(require_user)],
) -> dict:
    await enforce_mfa_rate_limit(request, str(user.user_id))
    await service.disable_mfa(
        request.app.state.pools.runtime,
        request.app.state.settings,
        user_id=user.user_id,
        code=payload.code,
        password=payload.password,
    )
    await _audit(request, "mfa_disabled", user_id=user.user_id)
    return {"message": "Two-factor authentication disabled."}


@router.post(
    "/password/forgot",
    response_model=MessageResponse,
    status_code=status.HTTP_202_ACCEPTED,
)
async def forgot_password(
    request: Request,
    payload: ForgotPasswordRequest,
    background_tasks: BackgroundTasks,
) -> dict:
    await enforce_auth_rate_limit(request, "password_reset", email=payload.email)
    settings = request.app.state.settings
    prepared = await service.prepare_password_reset(
        request.app.state.pools.runtime, settings, email=payload.email
    )
    if prepared is not None:
        to, subject, text = prepared
        background_tasks.add_task(send_email, settings, to=to, subject=subject, text=text)
    await _audit(
        request,
        "password_reset_requested",
        email=payload.email,
        metadata={"email_sent": prepared is not None},
    )
    return {"message": "If that email has an account, a reset link is on its way."}


@router.post("/password/reset", response_model=MessageResponse)
async def reset_password(request: Request, payload: ResetPasswordRequest) -> dict:
    await enforce_auth_rate_limit(request, "password_reset_submit")
    user_id = await service.reset_password(
        request.app.state.pools.runtime,
        request.app.state.settings,
        token=payload.token,
        new_password=payload.new_password,
    )
    await _audit(request, "password_reset", user_id=user_id)
    return {"message": "Password updated. Sign in with the new password."}


@router.post("/email/verify/resend", response_model=MessageResponse)
async def resend_email_verification(
    request: Request,
    background_tasks: BackgroundTasks,
    user: Annotated[AuthUser, Depends(require_user)],
) -> dict:
    await enforce_auth_rate_limit(request, "verify_resend")
    background_tasks.add_task(
        deliver_verification,
        request.app.state.pools.runtime,
        request.app.state.settings,
        user.user_id,
    )
    await _audit(request, "email_verification_resent", user_id=user.user_id)
    return {"message": "If your email is not verified yet, a new link is on its way."}


@router.post("/email/verify", response_model=MessageResponse)
async def confirm_email(request: Request, payload: VerifyEmailRequest) -> dict:
    await enforce_auth_rate_limit(request, "verify_submit")
    await verify_email(request.app.state.pools.runtime, token=payload.token)
    await _audit(request, "email_verified")
    return {"message": "Email verified."}


@router.post("/logout", response_model=MessageResponse)
async def logout(
    request: Request,
    response: Response,
    user: Annotated[AuthUser, Depends(require_user)],
) -> dict:
    await service.logout_session(
        request.app.state.pools.runtime, session_id=user.session_id, user_id=user.user_id
    )
    _clear_refresh_cookie(response, request.app.state.settings)
    await _audit(request, "logout", user_id=user.user_id)
    return {"message": "Signed out."}


@router.get("/sessions", response_model=SessionListResponse)
async def sessions(
    request: Request,
    user: Annotated[AuthUser, Depends(require_user)],
) -> dict:
    rows = await service.list_sessions(
        request.app.state.pools.runtime,
        user_id=user.user_id,
        current_session_id=user.session_id,
    )
    return {"sessions": rows}


@router.delete("/sessions/{session_id}", response_model=MessageResponse)
async def session_remove(
    request: Request,
    response: Response,
    session_id: uuid.UUID,
    user: Annotated[AuthUser, Depends(require_user)],
) -> dict:
    removed = await service.revoke_session(
        request.app.state.pools.runtime, user_id=user.user_id, session_id=session_id
    )
    if not removed:
        raise AppError(
            404, "SESSION_NOT_FOUND", "Session not found", "It may already be signed out."
        )
    if session_id == user.session_id:
        _clear_refresh_cookie(response, request.app.state.settings)
    await _audit(
        request,
        "session_revoked",
        user_id=user.user_id,
        metadata={"session_id": str(session_id), "current": session_id == user.session_id},
    )
    return {"message": "Session signed out."}


@router.post("/logout-all", response_model=MessageResponse)
async def logout_all(
    request: Request,
    response: Response,
    user: Annotated[AuthUser, Depends(require_user)],
) -> dict:
    removed = await service.revoke_all_sessions(
        request.app.state.pools.runtime, user_id=user.user_id
    )
    _clear_refresh_cookie(response, request.app.state.settings)
    await _audit(
        request, "logout_all", user_id=user.user_id, metadata={"sessions": removed}
    )
    return {"message": "Signed out from all devices."}


@router.get("/me", response_model=MeResponse)
async def me(request: Request, user: Annotated[AuthUser, Depends(require_user)]) -> dict:
    return await service.load_me(
        request.app.state.pools.runtime,
        user_id=user.user_id,
        session_mfa_verified=user.session_mfa_verified,
    )


@router.post(
    "/push/subscriptions",
    response_model=MessageResponse,
    status_code=status.HTTP_201_CREATED,
)
async def subscribe_push(
    request: Request,
    payload: PushSubscriptionRequest,
    user: Annotated[AuthUser, Depends(require_user)],
) -> dict:
    async with auth_transaction(request.app.state.pools.runtime, user_id=user.user_id) as conn:
        await conn.execute(
            """
            INSERT INTO push_subscriptions
                (user_id, endpoint, p256dh_key, auth_key, device_label)
            VALUES (%s, %s, %s, %s, %s)
            ON CONFLICT (endpoint) DO UPDATE
               SET user_id = EXCLUDED.user_id,
                   p256dh_key = EXCLUDED.p256dh_key,
                   auth_key = EXCLUDED.auth_key,
                   device_label = EXCLUDED.device_label,
                   is_active = true,
                   failure_count = 0,
                   updated_at = now()
            """,
            (
                user.user_id,
                payload.endpoint,
                payload.keys.p256dh,
                payload.keys.auth,
                payload.device_label,
            ),
        )
    return {"message": "Push subscription saved."}


@router.delete("/push/subscriptions", response_model=MessageResponse)
async def unsubscribe_push(
    request: Request,
    endpoint: str,
    user: Annotated[AuthUser, Depends(require_user)],
) -> dict:
    async with auth_transaction(request.app.state.pools.runtime, user_id=user.user_id) as conn:
        await conn.execute(
            "DELETE FROM push_subscriptions WHERE endpoint = %s AND user_id = %s",
            (endpoint, user.user_id),
        )
    return {"message": "Push subscription removed."}
