from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Request, status

from app.db.context import auth_transaction
from app.domains.auth import service
from app.domains.auth.schemas import (
    GoogleLoginRequest,
    LoginRequest,
    MeResponse,
    MessageResponse,
    PushSubscriptionRequest,
    RefreshRequest,
    RegisterRequest,
    TokenResponse,
)
from app.middleware.auth import AuthUser, require_user

router = APIRouter(prefix="/auth", tags=["auth"])


@router.post("/register", response_model=TokenResponse, status_code=status.HTTP_201_CREATED)
async def register(request: Request, payload: RegisterRequest) -> dict:
    return await service.register_user(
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


@router.post("/login", response_model=TokenResponse)
async def login(request: Request, payload: LoginRequest) -> dict:
    return await service.login_user(
        request.app.state.pools.runtime,
        request.app.state.settings,
        email=payload.email,
        password=payload.password,
        device_label=payload.device_label,
    )


@router.post("/google", response_model=TokenResponse)
async def google(request: Request, payload: GoogleLoginRequest) -> dict:
    return await service.google_login(
        request.app.state.pools.runtime,
        request.app.state.settings,
        id_token=payload.id_token,
        device_label=payload.device_label,
    )


@router.post("/refresh", response_model=TokenResponse)
async def refresh(request: Request, payload: RefreshRequest) -> dict:
    return await service.refresh_session(
        request.app.state.pools.runtime,
        request.app.state.settings,
        refresh_token=payload.refresh_token,
        device_label=payload.device_label,
    )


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
    return await service.load_me(request.app.state.pools.runtime, user_id=user.user_id)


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
