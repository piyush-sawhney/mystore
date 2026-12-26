from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Query, status

from app.deps import WorkspaceDep
from app.domains.customers import service
from app.domains.customers.schemas import (
    BlockRequest,
    BulkCustomerCreate,
    BulkCustomerCreateResponse,
    CustomerCreate,
    CustomerListResponse,
    CustomerOrdersResponse,
    CustomerOut,
    CustomerUpdate,
    KhataSummary,
    LedgerEntryOut,
    LedgerPostRequest,
    LedgerStatementResponse,
    MergeRequest,
    MergeResponse,
    ReminderResponse,
    VoidRequest,
)

router = APIRouter(prefix="/m/{merchant_id}", tags=["customers"])


@router.get("/customers", response_model=CustomerListResponse)
async def list_customers(
    ctx: WorkspaceDep,
    q: str | None = Query(default=None, max_length=120),
    lifecycle_status: Annotated[str | None, Query(pattern="^(lead|active|archived)$")] = None,
    has_dues: bool | None = None,
    has_advance: bool | None = None,
    is_blocked: bool | None = None,
    exclude_archived: bool = False,
    filter: Annotated[str | None, Query(pattern="^(winback)$")] = None,
    sort: Annotated[str, Query(pattern="^(recent|name|dues|advances)$")] = "recent",
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> dict:
    return await service.list_customers(
        ctx,
        q=q,
        lifecycle_status=lifecycle_status,
        has_dues=has_dues,
        has_advance=has_advance,
        is_blocked=is_blocked,
        exclude_archived=exclude_archived,
        sort=sort,
        limit=limit,
        offset=offset,
        filter=filter,
    )


@router.post("/customers", response_model=CustomerOut, status_code=status.HTTP_201_CREATED)
async def create_customer(ctx: WorkspaceDep, payload: CustomerCreate) -> dict:
    return await service.create_customer(ctx, payload.model_dump(exclude_none=True))


@router.post(
    "/customers/bulk",
    response_model=BulkCustomerCreateResponse,
    status_code=status.HTTP_201_CREATED,
)
async def bulk_create_customers(ctx: WorkspaceDep, payload: BulkCustomerCreate) -> dict:
    return await service.bulk_create_customers(
        ctx, [row.model_dump(exclude_none=True) for row in payload.customers]
    )


@router.post("/customers/merge", response_model=MergeResponse)
async def merge_customers(ctx: WorkspaceDep, payload: MergeRequest) -> dict:
    return await service.merge_customers(ctx, payload.model_dump())


@router.get("/customers/{customer_id}", response_model=CustomerOut)
async def get_customer(ctx: WorkspaceDep, customer_id: uuid.UUID) -> dict:
    return await service.get_customer(ctx, customer_id)


@router.patch("/customers/{customer_id}", response_model=CustomerOut)
async def update_customer(
    ctx: WorkspaceDep, customer_id: uuid.UUID, payload: CustomerUpdate
) -> dict:
    return await service.update_customer(ctx, customer_id, payload.model_dump(exclude_none=True))


@router.delete("/customers/{customer_id}")
async def archive_customer(ctx: WorkspaceDep, customer_id: uuid.UUID) -> dict:
    return await service.archive_customer(ctx, customer_id)


@router.post("/customers/{customer_id}/restore", response_model=CustomerOut)
async def restore_customer(ctx: WorkspaceDep, customer_id: uuid.UUID) -> dict:
    return await service.restore_customer(ctx, customer_id)


@router.delete("/customers/{customer_id}/permanent")
async def delete_customer_permanent(ctx: WorkspaceDep, customer_id: uuid.UUID) -> dict:
    return await service.delete_customer_permanent(ctx, customer_id)


@router.post("/customers/{customer_id}/block", response_model=CustomerOut)
async def block_customer(
    ctx: WorkspaceDep, customer_id: uuid.UUID, payload: BlockRequest
) -> dict:
    return await service.block_customer(ctx, customer_id, payload.model_dump())


@router.get("/customers/{customer_id}/ledger", response_model=LedgerStatementResponse)
async def ledger_statement(
    ctx: WorkspaceDep,
    customer_id: uuid.UUID,
    limit: Annotated[int, Query(ge=1, le=200)] = 100,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> dict:
    return await service.ledger_statement(ctx, customer_id, limit=limit, offset=offset)


@router.post(
    "/customers/{customer_id}/ledger",
    response_model=LedgerEntryOut,
    status_code=status.HTTP_201_CREATED,
)
async def post_ledger_entry(
    ctx: WorkspaceDep, customer_id: uuid.UUID, payload: LedgerPostRequest
) -> dict:
    return await service.post_ledger_entry(ctx, customer_id, payload.model_dump())


@router.post("/customers/{customer_id}/ledger/{entry_id}/void")
async def void_ledger_entry(
    ctx: WorkspaceDep,
    customer_id: uuid.UUID,
    entry_id: uuid.UUID,
    payload: VoidRequest,
) -> dict:
    return await service.void_ledger_entry(ctx, customer_id, entry_id, payload.model_dump())


@router.get("/customers/{customer_id}/orders", response_model=CustomerOrdersResponse)
async def customer_orders(
    ctx: WorkspaceDep,
    customer_id: uuid.UUID,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> dict:
    return await service.customer_orders(ctx, customer_id, limit=limit, offset=offset)


@router.get("/customers/{customer_id}/reminder", response_model=ReminderResponse)
async def build_reminder(ctx: WorkspaceDep, customer_id: uuid.UUID) -> dict:
    return await service.build_reminder(ctx, customer_id)


@router.get("/khata/summary", response_model=KhataSummary)
async def khata_summary(ctx: WorkspaceDep) -> dict:
    return await service.khata_summary(ctx)
