from __future__ import annotations

import uuid
from datetime import date, datetime
from typing import Annotated

from fastapi import APIRouter, BackgroundTasks, Query, Request, status

from app.deps import WorkspaceDep
from app.domains.money_tasks import service
from app.domains.money_tasks.schemas import (
    MoneyCategoryCreate,
    MoneyCategoryUpdate,
    MoneyEntryCreate,
    MoneyEntryVoid,
    MoneyListResponse,
    TaskCancel,
    TaskCreate,
    TaskOut,
    TaskSnooze,
    TaskUpdate,
)

router = APIRouter(prefix="/m/{merchant_id}", tags=["money-tasks"])

# `month=YYYY-MM`, interpreted in the shop's timezone by the service layer.
MonthQuery = Annotated[
    str | None,
    Query(
        pattern=r"^\d{4}-(0[1-9]|1[0-2])$",
        description="Whole month as YYYY-MM, in the shop's timezone",
    ),
]


# ---------------------------------------------------------------------------
# Money.
# ---------------------------------------------------------------------------
@router.get("/money/categories")
async def list_categories(ctx: WorkspaceDep) -> list[dict]:
    return await service.list_categories(ctx)


@router.post("/money/categories/seed")
async def seed_categories(ctx: WorkspaceDep) -> list[dict]:
    return await service.seed_categories(ctx)


@router.post("/money/categories", status_code=status.HTTP_201_CREATED)
async def create_category(ctx: WorkspaceDep, payload: MoneyCategoryCreate) -> dict:
    return await service.create_category(ctx, payload.model_dump())


@router.patch("/money/categories/{category_id}")
async def update_category(
    ctx: WorkspaceDep, category_id: uuid.UUID, payload: MoneyCategoryUpdate
) -> dict:
    return await service.update_category(
        ctx, category_id, payload.model_dump(exclude_none=True)
    )


@router.delete("/money/categories/{category_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_category(ctx: WorkspaceDep, category_id: uuid.UUID) -> None:
    await service.delete_category(ctx, category_id)


@router.get("/money/entries", response_model=MoneyListResponse)
async def list_entries(
    ctx: WorkspaceDep,
    date_from: datetime | None = None,
    date_to: datetime | None = None,
    entry_type: Annotated[str | None, Query(pattern="^(expense|other_income)$")] = None,
    accounting_kind: Annotated[
        str | None, Query(pattern="^(operating|inventory_purchase|non_operating)$")
    ] = None,
    category_id: uuid.UUID | None = None,
    order_id: uuid.UUID | None = None,
    customer_id: uuid.UUID | None = None,
    entry_status: Annotated[
        str, Query(alias="status", pattern="^(active|voided)$")
    ] = "active",
    q: str | None = Query(default=None, max_length=120),
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> dict:
    return await service.list_entries(
        ctx,
        date_from=date_from,
        date_to=date_to,
        entry_type=entry_type,
        accounting_kind=accounting_kind,
        category_id=category_id,
        order_id=order_id,
        customer_id=customer_id,
        status=entry_status,
        q=q,
        limit=limit,
        offset=offset,
    )


@router.post("/money/entries", status_code=status.HTTP_201_CREATED)
async def create_entry(ctx: WorkspaceDep, payload: MoneyEntryCreate) -> dict:
    return await service.create_entry(ctx, payload.model_dump(exclude_none=True))


@router.post("/money/entries/{entry_id}/void")
async def void_entry(
    ctx: WorkspaceDep, entry_id: uuid.UUID, payload: MoneyEntryVoid
) -> dict:
    return await service.void_entry(ctx, entry_id, payload.model_dump())


@router.get("/money/cashflow")
async def cashflow_summary(
    ctx: WorkspaceDep,
    date_from: datetime | None = None,
    date_to: datetime | None = None,
    month: MonthQuery = None,
) -> dict:
    return await service.cashflow_summary(
        ctx, date_from=date_from, date_to=date_to, month=month
    )


@router.get("/money/profit")
async def profit_summary(
    ctx: WorkspaceDep,
    date_from: datetime | None = None,
    date_to: datetime | None = None,
    month: MonthQuery = None,
) -> dict:
    return await service.profit_summary(
        ctx, date_from=date_from, date_to=date_to, month=month
    )


# ---------------------------------------------------------------------------
# Tasks.
# ---------------------------------------------------------------------------
@router.get("/tasks/today")
async def today_queue(
    ctx: WorkspaceDep,
    scope: Annotated[str, Query(pattern="^(mine|all)$")] = "all",
    due_on: date | None = None,
) -> dict:
    return await service.today_queue(ctx, scope=scope, due_on=due_on)


@router.get("/tasks")
async def list_tasks(
    ctx: WorkspaceDep,
    task_status: Annotated[
        str | None, Query(alias="status", pattern="^(open|completed|canceled)$")
    ] = "open",
    scope: Annotated[str, Query(pattern="^(mine|all)$")] = "all",
    due_on: date | None = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> dict:
    return await service.list_tasks(
        ctx,
        status=task_status or "",
        scope=scope,
        due_on=due_on,
        limit=limit,
        offset=offset,
    )


@router.post("/tasks", response_model=TaskOut, status_code=status.HTTP_201_CREATED)
async def create_task(
    request: Request, ctx: WorkspaceDep, payload: TaskCreate, background_tasks: BackgroundTasks
) -> dict:
    assigned_notify: list[dict] = []
    created = await service.create_task(
        ctx, payload.model_dump(exclude_none=True), assigned_notify
    )
    for notify in assigned_notify:
        background_tasks.add_task(
            service.notify_task_assigned,
            request.app.state.settings,
            request.app.state.pools.runtime,
            ctx.merchant_id,
            notify["assigned_to_user_id"],
            notify["assigned_by"],
            notify["task_title"],
            notify["task_id"],
        )
    return created


@router.get("/tasks/{task_id}", response_model=TaskOut)
async def get_task(ctx: WorkspaceDep, task_id: uuid.UUID) -> dict:
    return await service.get_task(ctx, task_id)


@router.patch("/tasks/{task_id}", response_model=TaskOut)
async def update_task(
    request: Request,
    ctx: WorkspaceDep,
    task_id: uuid.UUID,
    payload: TaskUpdate,
    background_tasks: BackgroundTasks,
) -> dict:
    assigned_notify: list[dict] = []
    updated = await service.update_task(
        ctx, task_id, payload.model_dump(exclude_none=True), assigned_notify
    )
    for notify in assigned_notify:
        background_tasks.add_task(
            service.notify_task_assigned,
            request.app.state.settings,
            request.app.state.pools.runtime,
            ctx.merchant_id,
            notify["assigned_to_user_id"],
            notify["assigned_by"],
            notify["task_title"],
            notify["task_id"],
        )
    return updated


@router.post("/tasks/{task_id}/complete")
async def complete_task(ctx: WorkspaceDep, task_id: uuid.UUID) -> dict:
    return await service.complete_task(ctx, task_id)


@router.post("/tasks/{task_id}/snooze", response_model=TaskOut)
async def snooze_task(
    ctx: WorkspaceDep, task_id: uuid.UUID, payload: TaskSnooze
) -> dict:
    return await service.snooze_task(ctx, task_id, payload.model_dump(exclude_unset=True))


@router.post("/tasks/{task_id}/cancel", response_model=TaskOut)
async def cancel_task(
    ctx: WorkspaceDep, task_id: uuid.UUID, payload: TaskCancel
) -> dict:
    return await service.cancel_task(ctx, task_id, payload.model_dump())
