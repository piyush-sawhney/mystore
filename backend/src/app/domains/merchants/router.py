from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Request, status

from app.config import Settings
from app.deps import WorkspaceDep
from app.domains.merchants import service
from app.domains.merchants.schemas import (
    InviteAcceptResponse,
    InviteCreate,
    InviteCreated,
    InvitePreview,
    MemberRoleUpdate,
    MessageResponse,
    OnboardingRequest,
    OnboardingResponse,
    SettingsResponse,
    SettingsUpdate,
    SlugUpdateRequest,
    StorefrontAppearanceUpdate,
    TeamResponse,
)
from app.middleware.auth import AuthUser, require_user

onboarding_router = APIRouter(prefix="/merchants", tags=["merchants"])
workspace_router = APIRouter(prefix="/m/{merchant_id}", tags=["merchants"])
invite_router = APIRouter(prefix="/invites", tags=["merchants"])


def _configured_push_public_key(settings: Settings) -> str | None:
    if settings.vapid_private_key and settings.vapid_public_key:
        return settings.vapid_public_key
    return None


@onboarding_router.post("", response_model=OnboardingResponse, status_code=status.HTTP_201_CREATED)
async def create_merchant(
    request: Request,
    payload: OnboardingRequest,
    user: Annotated[AuthUser, Depends(require_user)],
) -> dict:
    return await service.create_onboarding(
        request.app.state.pools.runtime,
        user_id=user.user_id,
        display_name=payload.display_name,
        whatsapp_number=payload.whatsapp_number,
        slug=payload.slug,
        referred_by_slug=payload.referred_by_slug or request.cookies.get("ref_m"),
        offers=payload.offers,
        service_modes=payload.service_modes,
        collect_customer_address=payload.collect_customer_address,
        accepts_bookings=payload.accepts_bookings,
        weekly_hours=payload.weekly_hours,
    )


@workspace_router.post("/account/deletion")
async def request_account_deletion(ctx: WorkspaceDep) -> dict:
    return await service.request_account_deletion(ctx)


@workspace_router.delete("/account/deletion")
async def cancel_account_deletion(ctx: WorkspaceDep) -> dict:
    return await service.cancel_account_deletion(ctx)


@workspace_router.get("/settings", response_model=SettingsResponse)
async def read_settings(request: Request, ctx: WorkspaceDep) -> dict:
    data = await service.get_settings(ctx)
    storefront = data.get("storefront")
    if storefront:
        base = request.app.state.settings.media_base_url
        storefront["logo_url"] = (
            f"{base}/{storefront['logo_key'].lstrip('/')}"
            if storefront.get("logo_key")
            else None
        )
        storefront["banner_url"] = (
            f"{base}/{storefront['banner_key'].lstrip('/')}"
            if storefront.get("banner_key")
            else None
        )
    data["push_public_key"] = _configured_push_public_key(request.app.state.settings)
    return data


@workspace_router.patch("/settings", response_model=SettingsResponse)
async def write_settings(
    request: Request, ctx: WorkspaceDep, payload: SettingsUpdate
) -> dict:
    data = await service.update_settings(ctx, payload.model_dump(exclude_none=True))
    data["push_public_key"] = _configured_push_public_key(request.app.state.settings)
    return data


@workspace_router.patch("/storefront-appearance")
async def write_storefront_appearance(
    ctx: WorkspaceDep, payload: StorefrontAppearanceUpdate
) -> dict:
    return await service.update_storefront_appearance(
        ctx, payload.model_dump(exclude_none=True)
    )


@workspace_router.patch("/slug")
async def change_slug(ctx: WorkspaceDep, payload: SlugUpdateRequest) -> dict:
    return await service.update_slug(ctx, payload.slug)


@workspace_router.get("/team", response_model=TeamResponse)
async def read_team(ctx: WorkspaceDep) -> dict:
    return await service.list_team(ctx)


@workspace_router.post(
    "/team/invites", response_model=InviteCreated, status_code=status.HTTP_201_CREATED
)
async def create_invite(request: Request, ctx: WorkspaceDep, payload: InviteCreate) -> dict:
    return await service.create_invite(
        ctx,
        request.app.state.settings,
        role=payload.role,
        invitee_label=payload.invitee_label,
        restricted_email=str(payload.restricted_email) if payload.restricted_email else None,
    )


@workspace_router.post("/team/invites/{invite_id}/revoke", response_model=MessageResponse)
async def revoke_invite(ctx: WorkspaceDep, invite_id: uuid.UUID) -> dict:
    return await service.revoke_invite(ctx, invite_id)


@workspace_router.post(
    "/team/invites/{invite_id}/regenerate", response_model=InviteCreated
)
async def regenerate_invite(request: Request, ctx: WorkspaceDep, invite_id: uuid.UUID) -> dict:
    return await service.regenerate_invite(ctx, request.app.state.settings, invite_id)


@workspace_router.patch("/team/members/{target_user_id}", response_model=MessageResponse)
async def update_member_role(
    ctx: WorkspaceDep, target_user_id: uuid.UUID, payload: MemberRoleUpdate
) -> dict:
    result = await service.update_member_role(ctx, target_user_id, payload.role)
    return {"message": f"Role updated to {result['role']}."}


@workspace_router.delete("/team/members/{target_user_id}", response_model=MessageResponse)
async def deactivate_member(ctx: WorkspaceDep, target_user_id: uuid.UUID) -> dict:
    return await service.deactivate_member(ctx, target_user_id)


@invite_router.get("/{raw_token}", response_model=InvitePreview)
async def preview_invite(request: Request, raw_token: str) -> dict:
    return await service.preview_invite(request.app.state.pools.runtime, raw_token)


@invite_router.post("/{raw_token}/accept", response_model=InviteAcceptResponse)
async def accept_invite(
    request: Request,
    raw_token: str,
    user: Annotated[AuthUser, Depends(require_user)],
) -> dict:
    result = await service.accept_invite(
        request.app.state.pools.runtime, raw_token=raw_token, user_id=user.user_id
    )
    return result
