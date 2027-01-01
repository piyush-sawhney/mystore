from __future__ import annotations

import uuid
from datetime import datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Query, Request, status

from app.deps import WorkspaceDep
from app.domains.orders import service
from app.domains.orders.schemas import (
    BillToKhataRequest,
    FinalizeInvoiceRequest,
    OrderActionRequest,
    OrderActivityResponse,
    OrderCreate,
    OrderPreviewResponse,
    OrderUpdate,
    PaymentCreate,
    PaymentReject,
    PaymentUpdate,
    PaymentVerify,
    PaymentVoid,
    PublicClaimCreate,
    PublicOrderCreate,
    RecurringPlanCreate,
    RecurringPlanUpdate,
)

workspace_router = APIRouter(prefix="/m/{merchant_id}", tags=["orders"])
public_router = APIRouter(prefix="/public", tags=["orders-public"])


# ---------------------------------------------------------------------------
# Workspace: order list / create / read / edit.
# ---------------------------------------------------------------------------
@workspace_router.get("/orders")
async def list_orders(
    ctx: WorkspaceDep,
    order_status: Annotated[
        str | None,
        Query(pattern="^(requested|accepted|completed|cancelled)$"),
    ] = None,
    payment_status: Annotated[
        str | None, Query(pattern="^(unpaid|partial|paid)$")
    ] = None,
    sort: Annotated[
        str, Query(pattern="^(newest|oldest|amount_desc|amount_asc|due_desc)$")
    ] = "newest",
    source: Annotated[
        str | None, Query(pattern="^(storefront|workspace|recurring)$")
    ] = None,
    customer_id: uuid.UUID | None = None,
    has_balance_due: bool | None = None,
    q: str | None = Query(default=None, max_length=120),
    date_from: datetime | None = None,
    date_to: datetime | None = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> dict:
    return await service.list_orders(
        ctx,
        order_status=order_status,
        payment_status=payment_status,
        source=source,
        customer_id=customer_id,
        has_balance_due=has_balance_due,
        q=q,
        date_from=date_from,
        date_to=date_to,
        limit=limit,
        offset=offset,
        sort=sort,
    )


@workspace_router.get("/orders/activity", response_model=OrderActivityResponse)
async def order_activity(ctx: WorkspaceDep) -> OrderActivityResponse:
    return OrderActivityResponse(
        latest_storefront_order_id=await service.order_activity(ctx.conn, ctx.merchant_id)
    )


@workspace_router.post("/orders", status_code=status.HTTP_201_CREATED)
async def create_order(
    request: Request, ctx: WorkspaceDep, payload: OrderCreate
) -> dict:
    return await service.create_order(
        ctx, request.app.state.settings, payload.model_dump()
    )


@workspace_router.post("/orders/preview", response_model=OrderPreviewResponse)
async def preview_order(ctx: WorkspaceDep, payload: OrderCreate) -> dict:
    """Dry-run the New Order draft: totals, side-effect warnings and line issues."""
    return await service.preview_order(ctx, payload.model_dump())


@workspace_router.get("/orders/{order_id}")
async def get_order(ctx: WorkspaceDep, order_id: uuid.UUID) -> dict:
    return await service.get_order(ctx, order_id)


@workspace_router.patch("/orders/{order_id}")
async def update_order(
    ctx: WorkspaceDep, order_id: uuid.UUID, payload: OrderUpdate
) -> dict:
    return await service.update_order(ctx, order_id, payload.model_dump(exclude_unset=True))


@workspace_router.post("/orders/{order_id}/actions/{action}")
async def transition_order(
    ctx: WorkspaceDep,
    order_id: uuid.UUID,
    action: Literal["accept", "complete", "uncomplete", "cancel", "restore"],
    payload: OrderActionRequest,
) -> dict:
    return await service.transition_order(
        ctx,
        order_id,
        action,
        payload.reason,
        [entry.model_dump() for entry in payload.finalized_item_prices],
        cancel_invoice=payload.cancel_invoice,
    )


@workspace_router.post("/orders/{order_id}/invoice")
async def finalize_invoice(
    ctx: WorkspaceDep, order_id: uuid.UUID, payload: FinalizeInvoiceRequest
) -> dict:
    return await service.finalize_invoice(ctx, order_id, payload.model_dump())


@workspace_router.post("/orders/{order_id}/invoice/credit-note")
async def credit_invoice(ctx: WorkspaceDep, order_id: uuid.UUID) -> dict:
    return await service.credit_invoice(ctx, order_id)


@workspace_router.post("/orders/{order_id}/bill-to-khata")
async def bill_to_khata(
    ctx: WorkspaceDep, order_id: uuid.UUID, payload: BillToKhataRequest
) -> dict:
    return await service.bill_to_khata(ctx, order_id, payload.model_dump(exclude_none=True))


# ---------------------------------------------------------------------------
# Workspace: payments.
# ---------------------------------------------------------------------------
@workspace_router.post("/orders/{order_id}/payments")
async def add_payment(
    ctx: WorkspaceDep, order_id: uuid.UUID, payload: PaymentCreate
) -> dict:
    return await service.add_payment(ctx, order_id, payload.model_dump())


@workspace_router.patch("/orders/{order_id}/payments/{payment_id}")
async def update_payment(
    ctx: WorkspaceDep,
    order_id: uuid.UUID,
    payment_id: uuid.UUID,
    payload: PaymentUpdate,
) -> dict:
    return await service.update_payment(
        ctx, order_id, payment_id, payload.model_dump(exclude_unset=True)
    )


@workspace_router.post("/orders/{order_id}/payments/{payment_id}/verify")
async def verify_payment(
    ctx: WorkspaceDep,
    order_id: uuid.UUID,
    payment_id: uuid.UUID,
    payload: PaymentVerify,
) -> dict:
    return await service.verify_payment(
        ctx, order_id, payment_id, payload.model_dump(exclude_none=True)
    )


@workspace_router.post("/orders/{order_id}/payments/{payment_id}/reject")
async def reject_payment(
    ctx: WorkspaceDep,
    order_id: uuid.UUID,
    payment_id: uuid.UUID,
    payload: PaymentReject,
) -> dict:
    return await service.reject_payment(ctx, order_id, payment_id, payload.model_dump())


@workspace_router.post("/orders/{order_id}/payments/{payment_id}/void")
async def void_payment(
    ctx: WorkspaceDep,
    order_id: uuid.UUID,
    payment_id: uuid.UUID,
    payload: PaymentVoid,
) -> dict:
    return await service.void_payment(ctx, order_id, payment_id, payload.reason)


# ---------------------------------------------------------------------------
# Workspace: recurring plans.
# ---------------------------------------------------------------------------
@workspace_router.get("/recurring-plans")
async def list_recurring_plans(
    ctx: WorkspaceDep,
    plan_status: Annotated[
        str | None, Query(alias="status", pattern="^(active|paused|ended)$")
    ] = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> dict:
    return await service.list_recurring_plans(
        ctx, status=plan_status, limit=limit, offset=offset
    )


@workspace_router.post("/recurring-plans", status_code=status.HTTP_201_CREATED)
async def create_recurring_plan(
    ctx: WorkspaceDep, payload: RecurringPlanCreate
) -> dict:
    return await service.create_recurring_plan(ctx, payload.model_dump())


@workspace_router.post("/recurring-plans/bill-due")
async def bill_due_recurring(ctx: WorkspaceDep) -> dict:
    return await service.bill_due_recurring(ctx)


@workspace_router.patch("/recurring-plans/{plan_id}")
async def update_recurring_plan(
    ctx: WorkspaceDep, plan_id: uuid.UUID, payload: RecurringPlanUpdate
) -> dict:
    return await service.update_recurring_plan(
        ctx, plan_id, payload.model_dump(exclude_none=True)
    )


@workspace_router.post("/recurring-plans/{plan_id}/bill-now")
async def bill_recurring_now(ctx: WorkspaceDep, plan_id: uuid.UUID) -> dict:
    return await service.bill_recurring_now(ctx, plan_id)


# ---------------------------------------------------------------------------
# Public storefront orders.
# ---------------------------------------------------------------------------
@public_router.post("/s/{slug}/orders", status_code=status.HTTP_201_CREATED)
async def submit_public_order(
    request: Request, slug: str, payload: PublicOrderCreate
) -> dict:
    return await service.submit_public_order(
        request.app.state.pools.runtime,
        slug,
        payload,
        request.app.state.settings,
    )


@public_router.get("/o/{token}")
async def get_public_order(request: Request, token: str) -> dict:
    return await service.get_public_order(request.app.state.pools.runtime, token)


@public_router.post("/o/{token}/claim", status_code=status.HTTP_201_CREATED)
async def claim_public_payment(
    request: Request, token: str, payload: PublicClaimCreate
) -> dict:
    return await service.claim_public_payment(
        request.app.state.pools.runtime, token, payload.model_dump()
    )
