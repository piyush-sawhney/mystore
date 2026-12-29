from __future__ import annotations

import uuid
from datetime import date, datetime
from typing import Annotated, Any
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Query, status
from pydantic import BaseModel, Field

from app.deps import WorkspaceDep
from app.domains.bookings import service
from app.errors import AppError

workspace_router = APIRouter(prefix="/m/{merchant_id}", tags=["bookings"])


class BlockTimeRequest(BaseModel):
    starts_at: datetime
    ends_at: datetime
    note: str | None = Field(default=None, max_length=140)
    resource_id: uuid.UUID | None = None


class RescheduleRequest(BaseModel):
    starts_at: datetime
    ends_at: datetime
    service_ends_at: datetime | None = None


class ResourceCreate(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    max_capacity: int = Field(default=1, ge=1, le=500)
    slot_step_minutes: int = Field(default=15)
    weekly_hours_override: dict[str, Any] | None = None


class ResourceUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=80)
    max_capacity: int | None = Field(default=None, ge=1, le=500)
    slot_step_minutes: int | None = None
    weekly_hours_override: dict[str, Any] | None = None
    is_active: bool | None = None


_VALID_STEPS = (5, 10, 15, 20, 30, 45, 60)


@workspace_router.get("/resources")
async def list_resources(ctx: WorkspaceDep) -> list[dict]:
    return await service.list_resources(ctx.conn, ctx.merchant_id)


@workspace_router.post("/resources", status_code=status.HTTP_201_CREATED)
async def create_resource(ctx: WorkspaceDep, payload: ResourceCreate) -> dict:
    ctx.require("catalog.write")
    if payload.slot_step_minutes not in _VALID_STEPS:
        raise AppError(
            422, "STEP_INVALID", "Invalid step", "Choose 5, 10, 15, 20, 30, 45 or 60 minutes."
        )
    row = await (
        await ctx.conn.execute(
            """
            INSERT INTO booking_resources
                (merchant_id, name, max_capacity, slot_step_minutes, weekly_hours_override)
            VALUES (%s, %s, %s, %s, %s)
            RETURNING *
            """,
            (
                ctx.merchant_id,
                payload.name.strip(),
                payload.max_capacity,
                payload.slot_step_minutes,
                payload.weekly_hours_override,
            ),
        )
    ).fetchone()
    return dict(row)


@workspace_router.patch("/resources/{resource_id}")
async def update_resource(
    ctx: WorkspaceDep, resource_id: uuid.UUID, payload: ResourceUpdate
) -> dict:
    ctx.require("catalog.write")
    values = payload.model_dump(exclude_unset=True)
    if not values:
        raise AppError(422, "NOTHING_TO_UPDATE", "Nothing to update", "Send at least one field.")
    if values.get("slot_step_minutes") is not None and values["slot_step_minutes"] not in _VALID_STEPS:
        raise AppError(
            422, "STEP_INVALID", "Invalid step", "Choose 5, 10, 15, 20, 30, 45 or 60 minutes."
        )
    if values.get("is_active") is False:
        others = await (
            await ctx.conn.execute(
                "SELECT count(*) AS c FROM booking_resources "
                "WHERE merchant_id = %s AND is_active = true AND id <> %s",
                (ctx.merchant_id, resource_id),
            )
        ).fetchone()
        if int(others["c"] if others else 0) == 0:
            raise AppError(
                409,
                "LAST_RESOURCE",
                "Keep one schedule",
                "At least one schedule must stay active.",
            )
        used_by_items = await (
            await ctx.conn.execute(
                "SELECT EXISTS (SELECT 1 FROM catalog_items "
                "WHERE merchant_id = %s AND resource_id = %s) AS used",
                (ctx.merchant_id, resource_id),
            )
        ).fetchone()
        if used_by_items and used_by_items["used"]:
            raise AppError(
                409,
                "RESOURCE_IN_USE",
                "Schedule is in use",
                "Move its items to another appointment book first.",
            )
    row = await (
        await ctx.conn.execute(
            """
            UPDATE booking_resources
               SET name = COALESCE(%s, name),
                   max_capacity = COALESCE(%s, max_capacity),
                   slot_step_minutes = COALESCE(%s, slot_step_minutes),
                   weekly_hours_override = COALESCE(%s, weekly_hours_override),
                   is_active = COALESCE(%s, is_active)
             WHERE merchant_id = %s AND id = %s
             RETURNING *
            """,
            (
                (values["name"].strip() or None) if "name" in values else None,
                values.get("max_capacity"),
                values.get("slot_step_minutes"),
                values.get("weekly_hours_override"),
                values.get("is_active"),
                ctx.merchant_id,
                resource_id,
            ),
        )
    ).fetchone()
    if row is None:
        raise AppError(404, "RESOURCE_NOT_FOUND", "Schedule not found", "It may have been removed.")
    return dict(row)


@workspace_router.delete("/resources/{resource_id}")
async def delete_resource(ctx: WorkspaceDep, resource_id: uuid.UUID) -> dict:
    ctx.require("catalog.write")
    target = await (
        await ctx.conn.execute(
            "SELECT id, is_active FROM booking_resources WHERE merchant_id = %s AND id = %s",
            (ctx.merchant_id, resource_id),
        )
    ).fetchone()
    if target is None:
        raise AppError(404, "RESOURCE_NOT_FOUND", "Schedule not found", "It may have been removed.")
    if target["is_active"]:
        active = await (
            await ctx.conn.execute(
                "SELECT count(*) AS c FROM booking_resources "
                "WHERE merchant_id = %s AND is_active = true",
                (ctx.merchant_id,),
            )
        ).fetchone()
        if int(active["c"] if active else 0) <= 1:
            raise AppError(
                409,
                "LAST_RESOURCE",
                "Keep one schedule",
                "At least one schedule must stay active.",
            )
    used = await (
        await ctx.conn.execute(
            """
            SELECT EXISTS (SELECT 1 FROM catalog_items WHERE resource_id = %s) AS items,
                   EXISTS (SELECT 1 FROM slot_bookings WHERE resource_id = %s) AS bookings,
                   EXISTS (SELECT 1 FROM merchant_blocked_times WHERE resource_id = %s) AS blocks
            """,
            (resource_id, resource_id, resource_id),
        )
    ).fetchone()
    if used and (used["items"] or used["bookings"] or used["blocks"]):
        raise AppError(
            409,
            "RESOURCE_IN_USE",
            "Schedule is in use",
            "Deactivate it instead, or move its items and bookings first.",
        )
    await ctx.conn.execute(
        "DELETE FROM booking_resources WHERE merchant_id = %s AND id = %s",
        (ctx.merchant_id, resource_id),
    )
    return {"message": "Schedule removed."}


@workspace_router.get("/schedule")
async def read_schedule(
    ctx: WorkspaceDep,
    day: Annotated[date | None, Query(alias="date")] = None,
) -> dict:
    return await service.day_schedule(
        ctx.conn,
        merchant_id=ctx.merchant_id,
        day=day or date.today(),
        timezone=(ctx.merchant or {}).get("timezone") or "Asia/Kolkata",
    )


@workspace_router.get("/schedule/month")
async def read_month_schedule(
    ctx: WorkspaceDep,
    month: Annotated[str | None, Query(pattern="^[0-9]{4}-(0[1-9]|1[0-2])$")] = None,
) -> dict:
    timezone = (ctx.merchant or {}).get("timezone") or "Asia/Kolkata"
    month = month or datetime.now(ZoneInfo(timezone)).strftime("%Y-%m")
    return await service.month_schedule(
        ctx.conn,
        merchant_id=ctx.merchant_id,
        month_start=date.fromisoformat(f"{month}-01"),
        timezone=timezone,
    )


@workspace_router.post("/schedule/block", status_code=status.HTTP_201_CREATED)
async def create_block(ctx: WorkspaceDep, payload: BlockTimeRequest) -> dict:
    ctx.require("orders.create_and_progress")
    block_id = await service.block_time_atomic(
        ctx.conn,
        merchant_id=ctx.merchant_id,
        starts_at=payload.starts_at,
        ends_at=payload.ends_at,
        note=payload.note,
        resource_id=payload.resource_id,
        created_by=ctx.user.user_id,
    )
    return {"id": block_id}


@workspace_router.delete("/schedule/block/{booking_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_block(ctx: WorkspaceDep, booking_id: uuid.UUID) -> None:
    ctx.require("orders.create_and_progress")
    cursor = await ctx.conn.execute(
        "DELETE FROM merchant_blocked_times WHERE merchant_id = %s AND id = %s",
        (ctx.merchant_id, booking_id),
    )
    if not cursor.rowcount:
        raise AppError(404, "BLOCK_NOT_FOUND", "Block not found", "It may have been removed.")


@workspace_router.post("/orders/{order_id}/items/{order_item_id}/reschedule")
async def reschedule_order_item(
    ctx: WorkspaceDep,
    order_id: uuid.UUID,
    order_item_id: uuid.UUID,
    payload: RescheduleRequest,
) -> dict:
    ctx.require("orders.create_and_progress")
    booking = await (
        await ctx.conn.execute(
            "SELECT id FROM slot_bookings WHERE merchant_id = %s AND order_id = %s "
            "AND order_item_id = %s ORDER BY created_at DESC LIMIT 1",
            (ctx.merchant_id, order_id, order_item_id),
        )
    ).fetchone()
    if booking is None:
        raise AppError(404, "BOOKING_NOT_FOUND", "Booking not found", "This line has no booking.")
    updated = await service.reschedule_slot_atomic(
        ctx.conn,
        merchant_id=ctx.merchant_id,
        booking_id=booking["id"],
        starts_at=payload.starts_at,
        ends_at=payload.ends_at,
        service_ends_at=payload.service_ends_at,
    )
    return updated
