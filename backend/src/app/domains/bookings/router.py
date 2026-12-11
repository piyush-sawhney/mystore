from __future__ import annotations

import uuid
from datetime import date, datetime
from typing import Annotated, Any

from fastapi import APIRouter, Query, status
from pydantic import BaseModel, Field

from app.deps import WorkspaceDep
from app.domains.billing.entitlements import plan_upgrade_required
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


class ResourceCreate(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    max_capacity: int = Field(default=1, ge=1, le=500)
    slot_step_minutes: int = Field(default=15)
    weekly_hours_override: dict[str, Any] | None = None


@workspace_router.get("/resources")
async def list_resources(ctx: WorkspaceDep) -> list[dict]:
    return await service.list_resources(ctx.conn, ctx.merchant_id)


@workspace_router.post("/resources", status_code=status.HTTP_201_CREATED)
async def create_resource(ctx: WorkspaceDep, payload: ResourceCreate) -> dict:
    ctx.require("catalog.write")
    existing = await service.list_resources(ctx.conn, ctx.merchant_id)
    if existing and ctx.entitlements.effective_plan != "shop_pro":
        raise plan_upgrade_required("Multiple schedules", "shop_pro")
    if payload.slot_step_minutes not in (5, 10, 15, 20, 30, 45, 60):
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
            "SELECT id FROM order_bookings WHERE merchant_id = %s AND order_id = %s "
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
    )
    return updated
