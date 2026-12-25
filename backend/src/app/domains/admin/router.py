from __future__ import annotations

import ipaddress
import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Query, Request

from app.domains.admin import service
from app.domains.admin.schemas import (
    AdminAuditList,
    AdminDailyPoint,
    AdminExtendSubscription,
    AdminManualPayment,
    AdminMerchantList,
    AdminMerchantUpdate,
    AdminPlatformStats,
    AdminSetSeats,
    AdminSetStatus,
    AdminSetStorage,
)
from app.errors import AppError
from app.middleware.auth import AuthUser, require_user
from app.rate_limit import enforce_admin_rate_limit

router = APIRouter(prefix="/admin", tags=["admin"])


def _check_network(settings, request: Request) -> None:
    """Optional defence-in-depth allowlist in front of the founder surface."""
    if settings.admin_host and request.url.hostname != settings.admin_host:
        raise AppError(403, "ADMIN_HOST_MISMATCH", "Admin unavailable", "Wrong admin host.")
    allowed = settings.admin_allowed_cidr_list
    if not allowed:
        return
    forwarded = request.headers.get("x-forwarded-for", "")
    candidate = forwarded.split(",")[0].strip() or (
        request.client.host if request.client else ""
    )
    try:
        address = ipaddress.ip_address(candidate)
    except ValueError as exc:
        raise AppError(403, "ADMIN_NETWORK_DENIED", "Admin unavailable", "Network not allowed.") from exc
    for entry in allowed:
        if address in ipaddress.ip_network(entry, strict=False):
            return
    raise AppError(403, "ADMIN_NETWORK_DENIED", "Admin unavailable", "Network not allowed.")


async def admin_user(request: Request) -> AuthUser:
    user = await require_user(request)
    service.ensure_platform_admin(user)
    service.ensure_admin_mfa(user)
    _check_network(request.app.state.settings, request)
    await enforce_admin_rate_limit(request, str(user.user_id))
    return user


AdminDep = Annotated[AuthUser, Depends(admin_user)]


@router.get("/merchants", response_model=AdminMerchantList)
async def list_merchants(
    request: Request,
    user: AdminDep,
    q: str | None = Query(default=None, max_length=120),
    merchant_status: Annotated[
        str | None, Query(alias="status", pattern="^(active|paused|suspended)$")
    ] = None,
    plan_code: Annotated[
        str | None,
        Query(pattern="^(trial_90_plus_90|micro_free|base_qtr_v1|base_yr_v1)$"),
    ] = None,
    attention: Annotated[
        str | None, Query(pattern="^(trial_ending|grace|paying|suspended|renewing|near_cap|dormant)$")
    ] = None,
    sort: Annotated[str, Query(pattern="^(newest|oldest|gmv|revenue|name)$")] = "newest",
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> dict:
    return await service.list_merchants(
        request.app.state.pools.admin,
        user,
        q=q,
        status=merchant_status,
        plan_code=plan_code,
        attention=attention,
        sort=sort,
        limit=limit,
        offset=offset,
    )


@router.get("/merchants/{merchant_id}")
async def merchant_detail(
    request: Request, user: AdminDep, merchant_id: uuid.UUID
) -> dict:
    return await service.merchant_detail(
        request.app.state.pools.admin, user, merchant_id
    )


@router.patch("/merchants/{merchant_id}/entitlements")
async def update_entitlements(
    request: Request,
    user: AdminDep,
    merchant_id: uuid.UUID,
    payload: AdminMerchantUpdate,
) -> dict:
    return await service.update_merchant_entitlements(
        request.app.state.pools.admin,
        user,
        merchant_id,
        payload.model_dump(exclude_unset=True),
    )


@router.post("/merchants/{merchant_id}/manual-payment")
async def record_manual_payment(
    request: Request,
    user: AdminDep,
    merchant_id: uuid.UUID,
    payload: AdminManualPayment,
) -> dict:
    return await service.record_manual_payment(
        request.app.state.pools.admin,
        user,
        merchant_id,
        payload.model_dump(exclude_none=True),
    )


@router.post("/merchants/{merchant_id}/extend")
async def extend_subscription(
    request: Request,
    user: AdminDep,
    merchant_id: uuid.UUID,
    payload: AdminExtendSubscription,
) -> dict:
    """Add days to the running trial or paid period (support gesture)."""
    return await service.extend_subscription(
        request.app.state.pools.admin, user, merchant_id, days=payload.days
    )


@router.post("/merchants/{merchant_id}/seats")
async def set_extra_seats(
    request: Request,
    user: AdminDep,
    merchant_id: uuid.UUID,
    payload: AdminSetSeats,
) -> dict:
    """Allocate extra staff seats to one shop."""
    return await service.set_extra_seats(
        request.app.state.pools.admin, user, merchant_id, seats=payload.seats
    )


@router.post("/merchants/{merchant_id}/storage")
async def set_storage_packs(
    request: Request,
    user: AdminDep,
    merchant_id: uuid.UUID,
    payload: AdminSetStorage,
) -> dict:
    """Allocate extra storage packs to one shop."""
    return await service.set_storage_packs(
        request.app.state.pools.admin, user, merchant_id, packs=payload.packs
    )


@router.post("/merchants/{merchant_id}/status")
async def set_merchant_status(
    request: Request,
    user: AdminDep,
    merchant_id: uuid.UUID,
    payload: AdminSetStatus,
) -> dict:
    """Suspend or reactivate a shop."""
    return await service.set_merchant_status(
        request.app.state.pools.admin,
        user,
        merchant_id,
        status=payload.status,
        reason=payload.reason,
    )


@router.get("/platform-stats", response_model=AdminPlatformStats)
async def platform_stats(request: Request, user: AdminDep) -> dict:
    return await service.platform_stats(request.app.state.pools.admin, user)


@router.get("/daily-series", response_model=list[AdminDailyPoint])
async def daily_series(request: Request, user: AdminDep) -> list[dict]:
    return await service.daily_series(request.app.state.pools.admin, user)


@router.get("/growth-metrics")
async def growth_metrics(request: Request, user: AdminDep) -> dict:
    return await service.growth_metrics(request.app.state.pools.admin, user)


@router.get("/audit", response_model=AdminAuditList)
async def list_audit(
    request: Request,
    user: AdminDep,
    merchant_id: uuid.UUID | None = None,
    action: str | None = Query(default=None, max_length=80),
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> dict:
    return await service.list_audit(
        request.app.state.pools.admin,
        user,
        merchant_id=merchant_id,
        action=action,
        limit=limit,
        offset=offset,
    )
