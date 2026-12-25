from __future__ import annotations

import uuid
from datetime import date
from typing import Annotated, Any

from fastapi import APIRouter, Query, Request, status
from fastapi.responses import RedirectResponse

from app.deps import WorkspaceDep
from app.domains.billing.entitlements import check_storage_cap
from app.domains.bookings import service as booking_service
from app.domains.catalog import service
from app.domains.catalog.schemas import (
    BlockedTimeCreate,
    CategoryCreate,
    CategoryUpdate,
    ItemCreate,
    ItemUpdate,
    MediaCreateRequest,
    ModifierGroupCreate,
    ModifierGroupUpdate,
    PresignRequest,
    StockAdjustRequest,
    VariantReplaceRequest,
)
from app.domains.public.service import resolve_slug

workspace_router = APIRouter(prefix="/m/{merchant_id}/catalog", tags=["catalog"])
public_router = APIRouter(prefix="/public/s/{slug}", tags=["catalog-public"])


# ---------------------------------------------------------------------------
# Workspace: categories.
# ---------------------------------------------------------------------------
@workspace_router.get("/categories")
async def list_categories(ctx: WorkspaceDep) -> list[dict]:
    return await service.list_categories(ctx)


@workspace_router.post(
    "/categories", status_code=status.HTTP_201_CREATED
)
async def create_category(ctx: WorkspaceDep, payload: CategoryCreate) -> dict:
    return await service.create_category(ctx, payload.model_dump(exclude_none=True))


@workspace_router.patch("/categories/{category_id}")
async def update_category(
    ctx: WorkspaceDep, category_id: uuid.UUID, payload: CategoryUpdate
) -> dict:
    return await service.update_category(ctx, category_id, payload.model_dump())


@workspace_router.delete("/categories/{category_id}")
async def delete_category(ctx: WorkspaceDep, category_id: uuid.UUID) -> dict:
    return await service.delete_category(ctx, category_id)


# ---------------------------------------------------------------------------
# Workspace: items, media, variants, stock.
# ---------------------------------------------------------------------------
@workspace_router.get("/items")
async def list_items(
    request: Request,
    ctx: WorkspaceDep,
    q: str | None = Query(default=None, max_length=120),
    category_id: uuid.UUID | None = None,
    visibility: Annotated[
        str | None, Query(pattern="^(public|internal|archived)$")
    ] = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> dict:
    return await service.list_items(
        ctx,
        request.app.state.settings,
        q=q,
        category_id=category_id,
        visibility=visibility,
        limit=limit,
        offset=offset,
    )


@workspace_router.post("/items", status_code=status.HTTP_201_CREATED)
async def create_item(
    request: Request, ctx: WorkspaceDep, payload: ItemCreate
) -> dict:
    return await service.create_item(
        ctx, request.app.state.settings, payload.model_dump(exclude_none=True)
    )


@workspace_router.get("/items/{item_id}")
async def get_item(request: Request, ctx: WorkspaceDep, item_id: uuid.UUID) -> dict:
    return await service.item_detail(ctx, item_id, request.app.state.settings)


@workspace_router.patch("/items/{item_id}")
async def update_item(
    request: Request, ctx: WorkspaceDep, item_id: uuid.UUID, payload: ItemUpdate
) -> dict:
    return await service.update_item(
        ctx, request.app.state.settings, item_id, payload.model_dump(exclude_unset=True)
    )


@workspace_router.delete("/items/{item_id}")
async def archive_item(ctx: WorkspaceDep, item_id: uuid.UUID) -> dict:
    return await service.archive_item(ctx, item_id)


@workspace_router.post("/items/{item_id}/restore")
async def restore_item(ctx: WorkspaceDep, item_id: uuid.UUID) -> dict:
    return await service.restore_item(ctx, item_id)


@workspace_router.delete("/items/{item_id}/permanent")
async def delete_item(ctx: WorkspaceDep, item_id: uuid.UUID) -> dict:
    return await service.delete_item(ctx, item_id)


@workspace_router.put("/items/{item_id}/variants")
async def replace_variants(
    request: Request,
    ctx: WorkspaceDep,
    item_id: uuid.UUID,
    payload: VariantReplaceRequest,
) -> dict:
    return await service.replace_variants(
        ctx,
        request.app.state.settings,
        item_id,
        [variant.model_dump(exclude_none=True) for variant in payload.variants],
    )


@workspace_router.post(
    "/items/{item_id}/media", status_code=status.HTTP_201_CREATED
)
async def add_media(
    request: Request,
    ctx: WorkspaceDep,
    item_id: uuid.UUID,
    payload: MediaCreateRequest,
) -> dict:
    return await service.add_media(
        ctx, request.app.state.settings, item_id, payload.model_dump()
    )


@workspace_router.delete("/items/{item_id}/media/{media_id}")
async def delete_media(
    request: Request, ctx: WorkspaceDep, item_id: uuid.UUID, media_id: uuid.UUID
) -> dict:
    return await service.delete_media(
        ctx, request.app.state.settings, item_id, media_id
    )


@workspace_router.post("/items/{item_id}/stock")
async def adjust_stock(
    ctx: WorkspaceDep, item_id: uuid.UUID, payload: StockAdjustRequest
) -> dict:
    return await service.adjust_stock(ctx, item_id, payload.model_dump())


@workspace_router.get("/items/{item_id}/slots")
async def item_slots(
    ctx: WorkspaceDep,
    item_id: uuid.UUID,
    start_date: date | None = None,
    days: Annotated[int, Query(ge=1, le=60)] = 7,
    variant_id: uuid.UUID | None = None,
    modifier_ids: str | None = None,
    qty: Annotated[int, Query(ge=1, le=100)] = 1,
) -> dict:
    parsed_modifiers = (
        [uuid.UUID(part) for part in modifier_ids.split(",") if part.strip()]
        if modifier_ids
        else []
    )
    return await service.available_slots(
        ctx,
        item_id,
        variant_id=variant_id,
        modifier_ids=parsed_modifiers,
        qty=qty,
        start_date=start_date or date.today(),
        days=days,
    )


# ---------------------------------------------------------------------------
# Workspace: blocked times.
# ---------------------------------------------------------------------------
@workspace_router.get("/blocked-times")
async def list_blocked_times(ctx: WorkspaceDep) -> list[dict]:
    return await service.list_blocked_times(ctx)


@workspace_router.post("/blocked-times", status_code=status.HTTP_201_CREATED)
async def create_blocked_time(
    ctx: WorkspaceDep, payload: BlockedTimeCreate
) -> dict:
    return await service.create_blocked_time(ctx, payload.model_dump())


@workspace_router.delete("/blocked-times/{blocked_id}")
async def delete_blocked_time(ctx: WorkspaceDep, blocked_id: uuid.UUID) -> dict:
    return await service.delete_blocked_time(ctx, blocked_id)


# ---------------------------------------------------------------------------
# Workspace: modifier groups.
# ---------------------------------------------------------------------------
@workspace_router.get("/modifier-groups")
async def list_modifier_groups(ctx: WorkspaceDep) -> list[dict]:
    return await service.list_modifier_groups(ctx)


@workspace_router.post("/modifier-groups", status_code=status.HTTP_201_CREATED)
async def create_modifier_group(
    ctx: WorkspaceDep, payload: ModifierGroupCreate
) -> dict:
    return await service.create_modifier_group(ctx, payload.model_dump())


@workspace_router.patch("/modifier-groups/{group_id}")
async def update_modifier_group(
    ctx: WorkspaceDep, group_id: uuid.UUID, payload: ModifierGroupUpdate
) -> dict:
    return await service.update_modifier_group(
        ctx, group_id, payload.model_dump(exclude_none=True)
    )


@workspace_router.delete("/modifier-groups/{group_id}")
async def delete_modifier_group(ctx: WorkspaceDep, group_id: uuid.UUID) -> dict:
    return await service.delete_modifier_group(ctx, group_id)


# ---------------------------------------------------------------------------
# Workspace: direct-to-R2 presigned uploads.
# ---------------------------------------------------------------------------
@workspace_router.post("/presign")
async def presign(
    request: Request, ctx: WorkspaceDep, payload: PresignRequest
) -> dict:
    ctx.require("catalog.write")
    pending = await (
        await ctx.conn.execute(
            "SELECT COALESCE(sum(size_bytes), 0) AS pending "
            "FROM catalog_media_uploads WHERE merchant_id = %s",
            (ctx.merchant_id,),
        )
    ).fetchone()
    check_storage_cap(
        ctx.entitlements, reserved_bytes=int(pending["pending"] if pending else 0)
    )
    target = service.presign_upload(
        request.app.state.settings,
        merchant_id=ctx.merchant_id,
        payload=payload.model_dump(exclude_none=True),
    )
    await ctx.conn.execute(
        """
        INSERT INTO catalog_media_uploads (media_key, merchant_id, size_bytes)
        VALUES (%s, %s, %s)
        ON CONFLICT (media_key) DO NOTHING
        """,
        (target["media_key"], ctx.merchant_id, payload.content_length),
    )
    return target


@workspace_router.put("/media/{key:path}")
async def upload_local_media(
    request: Request, ctx: WorkspaceDep, key: str
) -> dict:
    body = await request.body()
    return await service.store_local_media(
        ctx,
        request.app.state.settings,
        key=key,
        body=body,
        content_type=request.headers.get("content-type"),
    )


# ---------------------------------------------------------------------------
# Public storefront.
# ---------------------------------------------------------------------------
async def _resolve(request: Request, slug: str, *, require_live: bool = True) -> uuid.UUID:
    resolved = await resolve_slug(
        request.app.state.pools.runtime, slug, require_live=require_live
    )
    return resolved["merchant_id"]


@public_router.get("")
async def bootstrap(request: Request, slug: str) -> Any:
    # Closed shops stay browsable (is_live=false renders the closed notice);
    # only suspended/unknown shops 404 here.
    resolved = await resolve_slug(request.app.state.pools.runtime, slug, require_live=False)
    if resolved["is_redirect"]:
        # Historical slug: permanent redirect so old QR codes keep working.
        return RedirectResponse(
            url=f"/api/v1/public/s/{resolved['current_slug']}", status_code=301
        )
    return await service.public_catalog(
        request.app.state.pools.runtime,
        resolved["merchant_id"],
        request.app.state.settings,
    )


@public_router.get("/items/{item_slug}")
async def public_item(request: Request, slug: str, item_slug: str) -> dict:
    merchant_id = await _resolve(request, slug, require_live=False)
    return await service.public_item(
        request.app.state.pools.runtime,
        merchant_id,
        item_slug,
        request.app.state.settings,
    )


@public_router.get("/items/{item_slug}/slots")
async def public_item_slots(
    request: Request,
    slug: str,
    item_slug: str,
    start_date: date | None = None,
    days: Annotated[int, Query(ge=1, le=60)] = 7,
    variant_id: uuid.UUID | None = None,
    modifier_ids: str | None = None,
    qty: Annotated[int, Query(ge=1, le=100)] = 1,
) -> dict:
    merchant_id = await _resolve(request, slug)
    parsed_modifiers = (
        [uuid.UUID(part) for part in modifier_ids.split(",") if part.strip()]
        if modifier_ids
        else []
    )
    return await booking_service.public_slots_for_item(
        request.app.state.pools.runtime,
        merchant_id,
        item_slug,
        variant_id=variant_id,
        modifier_ids=parsed_modifiers,
        qty=qty,
        start_date=start_date,
        days=days,
    )


@public_router.get("/items/{item_slug}/window-availability")
async def public_item_window_availability(
    request: Request,
    slug: str,
    item_slug: str,
    day: Annotated[date, Query(alias="date")],
) -> dict:
    merchant_id = await _resolve(request, slug)
    return await booking_service.window_availability_for_item(
        request.app.state.pools.runtime, merchant_id, item_slug, day
    )
