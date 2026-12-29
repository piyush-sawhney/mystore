from __future__ import annotations

import ipaddress
import uuid
from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Depends, Query, Request, Response

from app.auth_audit import record_auth_event
from app.domains.admin import service
from app.domains.admin.schemas import (
    AdminAdjustCredit,
    AdminAuditList,
    AdminAuthEventList,
    AdminBlockItem,
    AdminChangePlan,
    AdminDailyPoint,
    AdminExtendSubscription,
    AdminManualPayment,
    AdminMerchantList,
    AdminMerchantUpdate,
    AdminPlatformStats,
    AdminResetOverrides,
    AdminSecurityOverview,
    AdminSetControl,
    AdminSetSeats,
    AdminSetStatus,
    AdminSetStorage,
    AdminUnblockItem,
)
from app.errors import AppError
from app.middleware.auth import AuthUser, require_user
from app.rate_limit import enforce_admin_rate_limit

router = APIRouter(prefix="/admin", tags=["admin"])

ATTENTION_PATTERN = (
    "^(trial_ending|grace|paying|suspended|renewing|near_cap|dormant|"
    "comped|overridden|new_7d)$"
)
SORT_PATTERN = "^(newest|oldest|gmv|revenue|name|orders|last_order|trial_end|period_end)$"


def _safe_ip(value: str | None) -> str | None:
    if not value:
        return None
    try:
        return str(ipaddress.ip_address(value.strip()))
    except ValueError:
        return None


def _client_ip(request: Request) -> str | None:
    forwarded = request.headers.get("x-forwarded-for", "")
    candidate = forwarded.split(",")[0].strip()
    if candidate:
        safe = _safe_ip(candidate)
        if safe:
            return safe
    return _safe_ip(request.client.host if request.client else None)


def _user_agent(request: Request) -> str | None:
    return request.headers.get("user-agent")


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
    try:
        service.ensure_platform_admin(user)
        service.ensure_admin_mfa(user)
        _check_network(request.app.state.settings, request)
    except AppError as exc:
        if exc.status_code == 403:
            await record_auth_event(
                request.app.state.pools.runtime,
                event="admin_access_denied",
                user_id=user.user_id,
                client_ip=_client_ip(request),
                user_agent=_user_agent(request),
                metadata={"code": exc.code},
            )
        raise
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
    attention: Annotated[str | None, Query(pattern=ATTENTION_PATTERN)] = None,
    sort: Annotated[str, Query(pattern=SORT_PATTERN)] = "newest",
    sort_dir: Annotated[str | None, Query(pattern="^(asc|desc)$")] = None,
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
        sort_dir=sort_dir,
        limit=limit,
        offset=offset,
    )


@router.get("/merchants/export.csv")
async def export_merchants(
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
    attention: Annotated[str | None, Query(pattern=ATTENTION_PATTERN)] = None,
    sort: Annotated[str, Query(pattern=SORT_PATTERN)] = "newest",
    sort_dir: Annotated[str | None, Query(pattern="^(asc|desc)$")] = None,
) -> Response:
    """CSV of the filtered shop list. Audited as an admin action."""
    content = await service.export_merchants_csv(
        request.app.state.pools.admin,
        user,
        q=q,
        status=merchant_status,
        plan_code=plan_code,
        attention=attention,
        sort=sort,
        sort_dir=sort_dir,
        actor_ip=_client_ip(request),
        actor_user_agent=_user_agent(request),
    )
    return Response(
        content=content,
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="mystore-shops.csv"'},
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
        actor_ip=_client_ip(request),
        actor_user_agent=_user_agent(request),
    )


@router.post("/merchants/{merchant_id}/plan")
async def change_plan(
    request: Request,
    user: AdminDep,
    merchant_id: uuid.UUID,
    payload: AdminChangePlan,
) -> dict:
    """Direct plan override (audited). Does not create an invoice."""
    return await service.change_plan(
        request.app.state.pools.admin,
        user,
        merchant_id,
        plan_code=payload.plan_code,
        period_end=payload.period_end,
        days=payload.days,
        reason=payload.reason,
        actor_ip=_client_ip(request),
        actor_user_agent=_user_agent(request),
    )


@router.post("/merchants/{merchant_id}/reset-overrides")
async def reset_overrides(
    request: Request,
    user: AdminDep,
    merchant_id: uuid.UUID,
    payload: AdminResetOverrides,
) -> dict:
    """Clear comp plan, plan limits, extra seats/storage and notes."""
    return await service.reset_overrides(
        request.app.state.pools.admin,
        user,
        merchant_id,
        reason=payload.reason,
        actor_ip=_client_ip(request),
        actor_user_agent=_user_agent(request),
    )


@router.post("/merchants/{merchant_id}/credit")
async def adjust_credit(
    request: Request,
    user: AdminDep,
    merchant_id: uuid.UUID,
    payload: AdminAdjustCredit,
) -> dict:
    """Add or remove billing credit for one shop."""
    return await service.adjust_credit(
        request.app.state.pools.admin,
        user,
        merchant_id,
        delta_paise=payload.delta_paise,
        note=payload.note,
        actor_ip=_client_ip(request),
        actor_user_agent=_user_agent(request),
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
        actor_ip=_client_ip(request),
        actor_user_agent=_user_agent(request),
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
        request.app.state.pools.admin,
        user,
        merchant_id,
        days=payload.days,
        actor_ip=_client_ip(request),
        actor_user_agent=_user_agent(request),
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
        request.app.state.pools.admin,
        user,
        merchant_id,
        seats=payload.seats,
        actor_ip=_client_ip(request),
        actor_user_agent=_user_agent(request),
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
        request.app.state.pools.admin,
        user,
        merchant_id,
        packs=payload.packs,
        actor_ip=_client_ip(request),
        actor_user_agent=_user_agent(request),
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
        actor_ip=_client_ip(request),
        actor_user_agent=_user_agent(request),
    )


@router.get("/controls")
async def list_platform_controls(request: Request, user: AdminDep) -> list[dict]:
    """Global platform switches (UPI on bills, etc.)."""
    return await service.list_platform_controls(request.app.state.pools.admin, user)


@router.put("/controls/{control_key}")
async def set_platform_control(
    request: Request,
    user: AdminDep,
    control_key: str,
    payload: AdminSetControl,
) -> dict:
    """Flip one platform switch; reason is required and the change is audited."""
    return await service.set_platform_control(
        request.app.state.pools.admin,
        user,
        control_key,
        enabled=payload.enabled,
        reason=payload.reason,
        actor_ip=_client_ip(request),
        actor_user_agent=_user_agent(request),
    )


@router.get("/items")
async def list_admin_items(
    request: Request,
    user: AdminDep,
    q: str | None = Query(default=None, max_length=120),
    merchant_id: uuid.UUID | None = None,
    block_status: Annotated[
        str, Query(pattern="^(all|blocked|clear)$")
    ] = "all",
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> dict:
    """Search tenant items for moderation without granting app_admin catalog access."""
    return await service.list_admin_items(
        request.app.state.pools.admin,
        user,
        q=q,
        merchant_id=merchant_id,
        block_status=block_status,
        limit=limit,
        offset=offset,
    )


@router.post("/items/{item_id}/block")
async def block_admin_item(
    request: Request,
    user: AdminDep,
    item_id: uuid.UUID,
    payload: AdminBlockItem,
) -> dict:
    """Block one item platform-wide (hidden from storefront and order creation)."""
    return await service.block_admin_item(
        request.app.state.pools.admin,
        user,
        item_id,
        reason_code=payload.reason_code,
        merchant_message=payload.merchant_message,
        internal_note=payload.internal_note,
        actor_ip=_client_ip(request),
        actor_user_agent=_user_agent(request),
    )


@router.post("/items/{item_id}/unblock")
async def unblock_admin_item(
    request: Request,
    user: AdminDep,
    item_id: uuid.UUID,
    payload: AdminUnblockItem,
) -> dict:
    """Lift an active item block."""
    return await service.unblock_admin_item(
        request.app.state.pools.admin,
        user,
        item_id,
        reason=payload.reason,
        actor_ip=_client_ip(request),
        actor_user_agent=_user_agent(request),
    )


@router.get("/reports/shops")
async def shop_report(
    request: Request,
    user: AdminDep,
    since: datetime | None = None,
    until: datetime | None = None,
    q: str | None = Query(default=None, max_length=120),
    status: Annotated[
        str, Query(pattern="^(all|active|paused|suspended)$")
    ] = "all",
    limit: Annotated[int, Query(ge=1, le=200)] = 100,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> dict:
    return await service.shop_report(
        request.app.state.pools.admin,
        user,
        since=since,
        until=until,
        q=q,
        status=status,
        limit=limit,
        offset=offset,
    )


@router.get("/reports/shops/export.csv")
async def export_shop_report(
    request: Request,
    user: AdminDep,
    since: datetime | None = None,
    until: datetime | None = None,
    q: str | None = Query(default=None, max_length=120),
    status: Annotated[
        str, Query(pattern="^(all|active|paused|suspended)$")
    ] = "all",
) -> Response:
    content = await service.export_shop_report_csv(
        request.app.state.pools.admin,
        user,
        since=since,
        until=until,
        q=q,
        status=status,
        actor_ip=_client_ip(request),
        actor_user_agent=_user_agent(request),
    )
    return Response(
        content=content,
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="mystore-shop-report.csv"'},
    )


@router.get("/reports/items")
async def item_report(
    request: Request,
    user: AdminDep,
    since: datetime | None = None,
    until: datetime | None = None,
    q: str | None = Query(default=None, max_length=120),
    merchant_id: uuid.UUID | None = None,
    block_status: Annotated[
        str, Query(pattern="^(all|blocked|clear)$")
    ] = "all",
    limit: Annotated[int, Query(ge=1, le=200)] = 100,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> dict:
    return await service.item_report(
        request.app.state.pools.admin,
        user,
        since=since,
        until=until,
        q=q,
        merchant_id=merchant_id,
        block_status=block_status,
        limit=limit,
        offset=offset,
    )


@router.get("/reports/items/export.csv")
async def export_item_report(
    request: Request,
    user: AdminDep,
    since: datetime | None = None,
    until: datetime | None = None,
    q: str | None = Query(default=None, max_length=120),
    merchant_id: uuid.UUID | None = None,
    block_status: Annotated[
        str, Query(pattern="^(all|blocked|clear)$")
    ] = "all",
) -> Response:
    content = await service.export_item_report_csv(
        request.app.state.pools.admin,
        user,
        since=since,
        until=until,
        q=q,
        merchant_id=merchant_id,
        block_status=block_status,
        actor_ip=_client_ip(request),
        actor_user_agent=_user_agent(request),
    )
    return Response(
        content=content,
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="mystore-item-report.csv"'},
    )


@router.get("/platform-stats", response_model=AdminPlatformStats)
async def platform_stats(request: Request, user: AdminDep) -> dict:
    return await service.platform_stats(request.app.state.pools.admin, user)


@router.get("/daily-series", response_model=list[AdminDailyPoint])
async def daily_series(
    request: Request,
    user: AdminDep,
    days: Annotated[int, Query(ge=1, le=365)] = 60,
) -> list[dict]:
    return await service.daily_series(
        request.app.state.pools.admin, user, days=days
    )


@router.get("/growth-metrics")
async def growth_metrics(request: Request, user: AdminDep) -> dict:
    return await service.growth_metrics(request.app.state.pools.admin, user)


@router.get("/admins")
async def list_admins(request: Request, user: AdminDep) -> list[dict]:
    return await service.list_admins(request.app.state.pools.admin, user)


@router.get("/plans")
async def plans_overview(request: Request, user: AdminDep) -> dict:
    return await service.plans_overview(request.app.state.pools.admin, user)


@router.get("/security/overview", response_model=AdminSecurityOverview)
async def security_overview(request: Request, user: AdminDep) -> dict:
    return await service.security_overview(
        request.app.state.pools.admin, user, request.app.state.settings
    )


@router.get("/security/auth-events", response_model=AdminAuthEventList)
async def list_auth_events(
    request: Request,
    user: AdminDep,
    event: str | None = Query(default=None, max_length=80),
    since: datetime | None = None,
    until: datetime | None = None,
    ip: str | None = Query(default=None, max_length=64),
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> dict:
    return await service.list_auth_events(
        request.app.state.pools.admin,
        user,
        event=event,
        since=since,
        until=until,
        ip=ip,
        limit=limit,
        offset=offset,
    )


@router.get("/audit", response_model=AdminAuditList)
async def list_audit(
    request: Request,
    user: AdminDep,
    merchant_id: uuid.UUID | None = None,
    action: str | None = Query(default=None, max_length=80),
    actor_user_id: uuid.UUID | None = None,
    since: datetime | None = None,
    until: datetime | None = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> dict:
    return await service.list_audit(
        request.app.state.pools.admin,
        user,
        merchant_id=merchant_id,
        action=action,
        actor_user_id=actor_user_id,
        since=since,
        until=until,
        limit=limit,
        offset=offset,
    )


@router.get("/audit/export.csv")
async def export_audit(
    request: Request,
    user: AdminDep,
    merchant_id: uuid.UUID | None = None,
    action: str | None = Query(default=None, max_length=80),
    actor_user_id: uuid.UUID | None = None,
    since: datetime | None = None,
    until: datetime | None = None,
) -> Response:
    """CSV of the filtered admin audit log. Audited as an admin action."""
    content = await service.export_audit_csv(
        request.app.state.pools.admin,
        user,
        merchant_id=merchant_id,
        action=action,
        actor_user_id=actor_user_id,
        since=since,
        until=until,
        actor_ip=_client_ip(request),
        actor_user_agent=_user_agent(request),
    )
    return Response(
        content=content,
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="mystore-admin-audit.csv"'},
    )
