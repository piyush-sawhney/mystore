from __future__ import annotations

import uuid
from typing import Annotated

from fastapi import APIRouter, Query, Request, Response, status

from app.deps import WorkspaceDep
from app.domains.billing import export, service
from app.domains.billing.schemas import (
    AutopayVerifyRequest,
    CheckoutRequest,
    CheckoutResponse,
    CheckoutVerifyRequest,
    PaymentOut,
    ReferralCookieRequest,
    SeatScheduleRequest,
    SeatTopupRequest,
)
from app.errors import AppError

public_router = APIRouter(prefix="/public", tags=["billing-public"])
workspace_router = APIRouter(prefix="/m/{merchant_id}", tags=["billing"])


@public_router.get("/plans")
async def list_plans(request: Request) -> list[dict]:
    return await service.list_plans(request.app.state.pools.runtime)


@public_router.post("/referral-cookie")
async def referral_cookie(
    request: Request, response: Response, payload: ReferralCookieRequest
) -> dict:
    merchant_id = await service.capture_referral(
        request.app.state.pools.runtime, payload.slug
    )
    if merchant_id is None:
        raise AppError(
            404, "STOREFRONT_NOT_FOUND", "Shop not found", "Check the referral link."
        )
    settings = request.app.state.settings
    response.set_cookie(
        "ref_m",
        payload.slug,
        max_age=30 * 24 * 60 * 60,
        httponly=True,
        samesite="lax",
        secure=settings.app_env == "production",
        path="/",
    )
    return {"ok": True}


@workspace_router.get("/billing/subscription")
async def subscription_overview(request: Request, ctx: WorkspaceDep) -> dict:
    return await service.subscription_overview(ctx, request.app.state.settings)


@workspace_router.post("/billing/checkout", response_model=CheckoutResponse)
async def checkout(
    request: Request, ctx: WorkspaceDep, payload: CheckoutRequest
) -> dict:
    return await service.checkout(
        ctx, request.app.state.settings, payload.model_dump()
    )


@workspace_router.post("/billing/checkout/verify")
async def verify_checkout(
    request: Request, ctx: WorkspaceDep, payload: CheckoutVerifyRequest
) -> dict:
    return await service.verify_checkout(
        ctx, request.app.state.settings, payload.model_dump()
    )


@workspace_router.post("/billing/autopay")
async def start_autopay(request: Request, ctx: WorkspaceDep) -> dict:
    return await service.start_autopay(ctx, request.app.state.settings)


@workspace_router.delete("/billing/autopay")
async def cancel_autopay(request: Request, ctx: WorkspaceDep) -> dict:
    return await service.cancel_autopay(ctx, request.app.state.settings)


@workspace_router.post("/billing/autopay/verify")
async def verify_autopay(
    request: Request, ctx: WorkspaceDep, payload: AutopayVerifyRequest
) -> dict:
    return await service.verify_autopay(
        ctx, request.app.state.settings, payload.model_dump()
    )


@workspace_router.post("/billing/seats/schedule")
async def schedule_extra_seats(
    ctx: WorkspaceDep, payload: SeatScheduleRequest
) -> dict:
    return await service.schedule_extra_seats(ctx, payload.model_dump())


@workspace_router.post("/billing/seats/topup")
async def topup_seats(
    request: Request, ctx: WorkspaceDep, payload: SeatTopupRequest
) -> dict:
    return await service.topup_seats(
        ctx, request.app.state.settings, payload.model_dump()
    )


@workspace_router.get("/billing/payments", response_model=dict)
async def list_payments(
    ctx: WorkspaceDep,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> dict:
    return await service.list_payments(ctx, limit=limit, offset=offset)


@workspace_router.get("/billing/payments/{payment_id}", response_model=PaymentOut)
async def get_payment(ctx: WorkspaceDep, payment_id: uuid.UUID) -> dict:
    row = await (
        await ctx.conn.execute(
            "SELECT * FROM billing_invoices WHERE id = %s AND merchant_id = %s",
            (payment_id, ctx.merchant_id),
        )
    ).fetchone()
    from app.errors import AppError

    if row is None:
        raise AppError(404, "BILLING_PAYMENT_NOT_FOUND", "Payment not found", "Check the id.")
    return dict(row)


@workspace_router.get("/billing/referrals")
async def list_referrals(ctx: WorkspaceDep) -> dict:
    return await service.list_referrals(ctx)


@workspace_router.get("/billing/referrals/summary")
async def referral_summary(ctx: WorkspaceDep) -> dict:
    return await service.referral_summary(ctx)


@workspace_router.get("/billing/export")
async def download_export(ctx: WorkspaceDep) -> Response:
    payload, filename = await export.build_export(ctx)
    return Response(
        content=payload,
        media_type="application/zip",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Cache-Control": "private, no-store",
        },
        status_code=status.HTTP_200_OK,
    )
