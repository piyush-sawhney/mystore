from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, BackgroundTasks, Depends, Request, status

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
    TokenResponse,
    VerifyEmailRequest,
)
from app.email import send_email
from app.email_verification import deliver_verification, verify_email
from app.middleware.auth import AuthUser, require_user
from app.rate_limit import enforce_auth_rate_limit, enforce_mfa_rate_limit

router = APIRouter(prefix="/auth", tags=["auth"])


@router.post("/register", response_model=TokenResponse, status_code=status.HTTP_201_CREATED)
async def register(
    request: Request,
    payload: RegisterRequest,
    background_tasks: BackgroundTasks,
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
    return result


@router.post("/login", response_model=TokenResponse | MfaChallengeResponse)
async def login(request: Request, payload: LoginRequest) -> dict:
    await enforce_auth_rate_limit(request, "login", email=payload.email)
    return await service.login_user(
        request.app.state.pools.runtime,
        request.app.state.settings,
        email=payload.email,
        password=payload.password,
        device_label=payload.device_label,
    )


@router.post("/google", response_model=TokenResponse | MfaChallengeResponse)
async def google(request: Request, payload: GoogleLoginRequest) -> dict:
    await enforce_auth_rate_limit(request, "google")
    return await service.google_login(
        request.app.state.pools.runtime,
        request.app.state.settings,
        id_token=payload.id_token,
        device_label=payload.device_label,
    )


@router.post("/passkey/login/options", response_model=PasskeyOptionsResponse)
async def passkey_login_options(request: Request) -> dict:
    await enforce_auth_rate_limit(request, "google")
    return await passkeys.passkey_login_options(
        request.app.state.pools.runtime, request.app.state.settings
    )


@router.post("/passkey/login", response_model=TokenResponse | MfaChallengeResponse)
async def passkey_login(request: Request, payload: PasskeyLoginRequest) -> dict:
    await enforce_auth_rate_limit(request, "google")
    return await passkeys.passkey_login(
        request.app.state.pools.runtime,
        request.app.state.settings,
        challenge_id=payload.challenge_id,
        credential=payload.credential,
        device_label=payload.device_label,
    )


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
        from app.errors import AppError

        raise AppError(404, "PASSKEY_NOT_FOUND", "Passkey not found", "It may be gone.")
    return {"message": "Passkey removed."}


@router.post("/refresh", response_model=TokenResponse)
async def refresh(request: Request, payload: RefreshRequest) -> dict:
    await enforce_auth_rate_limit(request, "refresh")
    return await service.refresh_session(
        request.app.state.pools.runtime,
        request.app.state.settings,
        refresh_token=payload.refresh_token,
        device_label=payload.device_label,
    )


@router.post("/mfa/verify", response_model=TokenResponse)
async def mfa_verify(request: Request, payload: MfaVerifyRequest) -> dict:
    """Second login step when the account has an authenticator enrolled."""
    await enforce_mfa_rate_limit(request)
    return await service.verify_mfa_login(
        request.app.state.pools.runtime,
        request.app.state.settings,
        challenge_token=payload.challenge_token,
        code=payload.code,
        device_label=payload.device_label,
    )


@router.post("/mfa/setup", response_model=MfaSetupResponse)
async def mfa_setup(
    request: Request,
    user: Annotated[AuthUser, Depends(require_user)],
) -> dict:
    await enforce_mfa_rate_limit(request, str(user.user_id))
    return await service.start_mfa_setup(
        request.app.state.pools.runtime,
        request.app.state.settings,
        user_id=user.user_id,
    )


@router.post("/mfa/enable", response_model=MfaEnableResponse)
async def mfa_enable(
    request: Request,
    payload: MfaEnableRequest,
    user: Annotated[AuthUser, Depends(require_user)],
) -> dict:
    await enforce_mfa_rate_limit(request, str(user.user_id))
    return await service.enable_mfa(
        request.app.state.pools.runtime,
        request.app.state.settings,
        user_id=user.user_id,
        session_id=user.session_id,
        code=payload.code,
        password=payload.password,
    )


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
    return {"message": "If that email has an account, a reset link is on its way."}


@router.post("/password/reset", response_model=MessageResponse)
async def reset_password(request: Request, payload: ResetPasswordRequest) -> dict:
    await enforce_auth_rate_limit(request, "password_reset_submit")
    await service.reset_password(
        request.app.state.pools.runtime,
        token=payload.token,
        new_password=payload.new_password,
    )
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
    return {"message": "If your email is not verified yet, a new link is on its way."}


@router.post("/email/verify", response_model=MessageResponse)
async def confirm_email(request: Request, payload: VerifyEmailRequest) -> dict:
    await enforce_auth_rate_limit(request, "verify_submit")
    await verify_email(request.app.state.pools.runtime, token=payload.token)
    return {"message": "Email verified."}


@router.post("/logout", response_model=MessageResponse)
async def logout(
    request: Request,
    user: Annotated[AuthUser, Depends(require_user)],
) -> dict:
    await service.logout_session(
        request.app.state.pools.runtime, session_id=user.session_id, user_id=user.user_id
    )
    return {"message": "Signed out."}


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
