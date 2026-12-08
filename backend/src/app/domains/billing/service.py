from __future__ import annotations

import base64
import uuid
from datetime import UTC, datetime
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

import httpx
from psycopg import AsyncConnection
from psycopg import errors as pg_errors
from psycopg_pool import AsyncConnectionPool

from app.config import Settings
from app.db.context import auth_transaction
from app.deps import WorkspaceContext
from app.errors import AppError
from app.security import new_uuid7

_RAZORPAY_ORDERS_URL = "https://api.razorpay.com/v1/orders"


# ---------------------------------------------------------------------------
# Plan catalog.
# ---------------------------------------------------------------------------
async def list_plans(pool: AsyncConnectionPool) -> list[dict[str, Any]]:
    async with auth_transaction(pool) as conn:
        rows = await (
            await conn.execute(
                """
                SELECT plan_code, billing_interval, display_name, base_price_paise,
                       included_seats, extra_seat_price_paise, period_days,
                       default_limits
                FROM billing_plans
                WHERE is_active = true
                ORDER BY base_price_paise ASC, plan_code ASC, billing_interval ASC
                """
            )
        ).fetchall()
    return [dict(row) for row in rows]


async def _plan(
    conn: AsyncConnection, plan_code: str, billing_interval: str
) -> dict[str, Any]:
    row = await (
        await conn.execute(
            """
            SELECT * FROM billing_plans
            WHERE plan_code = %s AND billing_interval = %s AND is_active = true
            """,
            (plan_code, billing_interval),
        )
    ).fetchone()
    if row is None:
        raise AppError(
            422, "BILLING_PLAN_INVALID", "Plan unavailable", "Choose a current plan and interval."
        )
    return dict(row)


async def _subscription(conn: AsyncConnection, merchant_id: uuid.UUID) -> dict[str, Any]:
    row = await (
        await conn.execute(
            "SELECT * FROM merchant_subscriptions WHERE merchant_id = %s", (merchant_id,)
        )
    ).fetchone()
    if row is None:
        raise AppError(
            409, "SUBSCRIPTION_MISSING", "Subscription missing", "Contact support to repair this shop."
        )
    return dict(row)


def _public_subscription(subscription: dict[str, Any]) -> dict[str, Any]:
    return {
        "plan_code": subscription["plan_code"],
        "billing_interval": subscription["billing_interval"],
        "status": subscription["status"],
        "plan_price_paise": int(subscription["plan_price_paise"]),
        "extra_staff_seats": int(subscription["extra_staff_seats"]),
        "scheduled_extra_staff_seats": subscription["scheduled_extra_staff_seats"],
        "trial_ends_at": subscription["trial_ends_at"],
        "current_period_start": subscription["current_period_start"],
        "current_period_end": subscription["current_period_end"],
        "grace_until": subscription["grace_until"],
        "comp_until": subscription["comp_until"],
        "comp_plan_code": subscription["comp_plan_code"],
        "autopay_enabled": subscription["autopay_enabled"],
        "razorpay_subscription_id": subscription["razorpay_subscription_id"],
    }


async def subscription_overview(ctx: WorkspaceContext) -> dict[str, Any]:
    subscription = await _subscription(ctx.conn, ctx.merchant_id)
    finance = await (
        await ctx.conn.execute(
            "SELECT legal_name, gstin, state_code, gst_enabled "
            "FROM merchant_finance_profiles WHERE merchant_id = %s",
            (ctx.merchant_id,),
        )
    ).fetchone()
    plan_row = await (
        await ctx.conn.execute(
            "SELECT display_name, included_seats, extra_seat_price_paise, period_days "
            "FROM billing_plans WHERE plan_code = %s AND billing_interval = %s",
            (subscription["plan_code"], subscription["billing_interval"]),
        )
    ).fetchone()
    return {
        "subscription": _public_subscription(subscription),
        "entitlements": ctx.entitlements.as_dict(),
        "active_seats": ctx.entitlements.active_seats_count,
        "plan": dict(plan_row) if plan_row else None,
        "billing_profile": dict(finance) if finance else None,
    }


# ---------------------------------------------------------------------------
# GST split (all-in pricing, 18% inclusive back-calculation).
# ---------------------------------------------------------------------------
def split_gst(
    gross_paise: int,
    *,
    platform_gst_enabled: bool,
    platform_state_code: str,
    buyer_state_code: str | None,
) -> dict[str, int]:
    if gross_paise <= 0:
        raise AppError(422, "CHECKOUT_AMOUNT_INVALID", "Invalid amount", "Choose a paid plan.")
    if not platform_gst_enabled:
        return {
            "gross_amount_paise": gross_paise,
            "taxable_amount_paise": gross_paise,
            "gst_rate_bps": 0,
            "cgst_paise": 0,
            "sgst_paise": 0,
            "igst_paise": 0,
        }
    taxable = int(
        (Decimal(gross_paise) * Decimal(100) / Decimal(118)).quantize(
            Decimal("1"), rounding=ROUND_HALF_UP
        )
    )
    total_gst = gross_paise - taxable
    intra_state = buyer_state_code is None or buyer_state_code == platform_state_code
    cgst = total_gst // 2 if intra_state else 0
    sgst = total_gst - cgst if intra_state else 0
    igst = 0 if intra_state else total_gst
    return {
        "gross_amount_paise": gross_paise,
        "taxable_amount_paise": taxable,
        "gst_rate_bps": 1800,
        "cgst_paise": cgst,
        "sgst_paise": sgst,
        "igst_paise": igst,
    }


async def _create_razorpay_order(
    settings: Settings,
    *,
    amount_paise: int,
    receipt: str,
    notes: dict[str, str],
) -> dict[str, Any]:
    if not settings.razorpay_key_id or not settings.razorpay_key_secret:
        if settings.app_env == "production":
            raise AppError(
                503,
                "PAYMENTS_NOT_CONFIGURED",
                "Payments unavailable",
                "Razorpay keys are not configured.",
            )
        return {
            "id": f"local_{uuid.uuid4().hex[:24]}",
            "amount": amount_paise,
            "currency": "INR",
            "provider": "local",
        }
    auth = base64.b64encode(
        f"{settings.razorpay_key_id}:{settings.razorpay_key_secret}".encode()
    ).decode()
    body = {
        "amount": amount_paise,
        "currency": "INR",
        "receipt": receipt,
        "payment_capture": 1,
        "notes": notes,
    }
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            response = await client.post(
                _RAZORPAY_ORDERS_URL,
                json=body,
                headers={"Authorization": f"Basic {auth}"},
            )
    except httpx.HTTPError as exc:
        raise AppError(
            502,
            "PAYMENT_PROVIDER_UNAVAILABLE",
            "Payment provider unavailable",
            "Please try again in a moment.",
        ) from exc
    if response.status_code >= 400:
        raise AppError(
            502,
            "PAYMENT_PROVIDER_ERROR",
            "Payment provider error",
            "Could not start the checkout. Please try again.",
        )
    data = response.json()
    data["provider"] = "razorpay"
    return data


# ---------------------------------------------------------------------------
# Checkout.
# ---------------------------------------------------------------------------
async def checkout(
    ctx: WorkspaceContext, settings: Settings, payload: dict[str, Any]
) -> dict[str, Any]:
    ctx.require("subscription.manage")
    subscription = await _subscription(ctx.conn, ctx.merchant_id)
    plan = await _plan(ctx.conn, payload["plan_code"], payload["billing_interval"])
    finance = await (
        await ctx.conn.execute(
            "SELECT legal_name, gstin, state_code FROM merchant_finance_profiles "
            "WHERE merchant_id = %s",
            (ctx.merchant_id,),
        )
    ).fetchone()
    buyer_state = finance["state_code"] if finance else None

    purpose = payload["payment_purpose"]
    delta = int(payload.get("extra_seats_delta") or 0)
    if plan["extra_seat_price_paise"] is None and delta > 0:
        raise AppError(
            422,
            "EXTRA_SEATS_UNAVAILABLE",
            "Extra seats unavailable",
            "This plan does not sell extra seats.",
        )
    if delta > 0 and plan["plan_code"] != "shop_pro":
        raise AppError(
            422,
            "EXTRA_SEATS_UNAVAILABLE",
            "Extra seats unavailable",
            "Extra seats are only available on Shop Pro.",
        )
    if purpose == "extra_seat_topup":
        if delta <= 0:
            raise AppError(
                422,
                "SEAT_DELTA_REQUIRED",
                "Choose seats",
                "Add at least one extra staff seat.",
            )
        gross = delta * int(plan["extra_seat_price_paise"])
    else:
        existing_extra = (
            int(subscription["extra_staff_seats"])
            if plan["plan_code"] == "shop_pro"
            else 0
        )
        total_extra = existing_extra + delta
        if total_extra > 22:
            raise AppError(
                422, "SEAT_LIMIT_INVALID", "Too many seats", "At most 22 extra seats are allowed."
            )
        gross = int(plan["base_price_paise"]) + (
            total_extra * int(plan["extra_seat_price_paise"] or 0)
            if plan["plan_code"] == "shop_pro"
            else 0
        )
        if purpose == "plan_renewal" and subscription["plan_code"] == plan["plan_code"]:
            gross = int(plan["base_price_paise"]) + (
                int(subscription["extra_staff_seats"]) * int(plan["extra_seat_price_paise"] or 0)
                if plan["plan_code"] == "shop_pro"
                else 0
            )
    if gross <= 0:
        raise AppError(
            422, "CHECKOUT_AMOUNT_INVALID", "Nothing to pay", "This plan has no checkout amount."
        )

    breakdown = split_gst(
        gross,
        platform_gst_enabled=settings.platform_gst_enabled,
        platform_state_code=settings.platform_state_code,
        buyer_state_code=buyer_state,
    )
    total_snapshot = (
        int(subscription["extra_staff_seats"]) + delta
        if purpose == "extra_seat_topup"
        else (
            int(subscription["extra_staff_seats"]) + delta
            if plan["plan_code"] == "shop_pro"
            else 0
        )
    )
    if total_snapshot > 22:
        raise AppError(
            422, "SEAT_LIMIT_INVALID", "Too many seats", "At most 22 extra seats are allowed."
        )

    payment_id = new_uuid7()
    notes = {
        "billing_payment_id": str(payment_id),
        "merchant_id": str(ctx.merchant_id),
        "plan_code": plan["plan_code"],
        "billing_interval": plan["billing_interval"],
    }
    order = await _create_razorpay_order(
        settings,
        amount_paise=gross,
        receipt=f"bp_{payment_id.hex[:20]}",
        notes=notes,
    )
    await ctx.conn.execute(
        """
        INSERT INTO billing_payments
            (id, merchant_id, payment_purpose, target_plan_code, target_interval,
             extra_seats_delta, total_extra_seats_snapshot, status,
             gross_amount_paise, taxable_amount_paise, gst_rate_bps,
             cgst_paise, sgst_paise, igst_paise,
             buyer_legal_name_snapshot, buyer_gstin_snapshot, buyer_state_code_snapshot,
             razorpay_order_id, created_by)
        VALUES (%s, %s, %s, %s, %s, %s, %s, 'created',
                %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
        """,
        (
            payment_id,
            ctx.merchant_id,
            purpose,
            plan["plan_code"],
            plan["billing_interval"],
            delta,
            total_snapshot,
            breakdown["gross_amount_paise"],
            breakdown["taxable_amount_paise"],
            breakdown["gst_rate_bps"],
            breakdown["cgst_paise"],
            breakdown["sgst_paise"],
            breakdown["igst_paise"],
            finance["legal_name"] if finance else None,
            finance["gstin"] if finance else None,
            buyer_state,
            order["id"],
            ctx.user.user_id,
        ),
    )
    return {
        "payment_id": payment_id,
        "razorpay_order_id": order["id"],
        "razorpay_key_id": settings.razorpay_key_id,
        "provider": order.get("provider", "razorpay"),
        "amount_paise": gross,
        "currency": "INR",
        **breakdown,
        "prefill": {
            "name": finance["legal_name"] if finance else None,
            "email": ctx.user.email,
        },
        "notes": notes,
    }


# ---------------------------------------------------------------------------
# Seats.
# ---------------------------------------------------------------------------
_SEAT_ERRORS: dict[str, tuple[int, str, str, str]] = {
    "NOT_WORKSPACE_OWNER": (403, "PERMISSION_DENIED", "Permission denied", "Only the owner can change seats."),
    "SHOP_PRO_REQUIRED": (402, "PLAN_UPGRADE_REQUIRED", "Shop Pro required", "Extra seats are a Shop Pro feature."),
    "SEATS_IN_USE": (409, "SEATS_IN_USE", "Seats in use", "Deactivate team members before reducing seats."),
    "SEAT_LIMIT_INVALID": (422, "SEAT_LIMIT_INVALID", "Invalid seat count", "Use between 0 and 22 extra seats."),
    "SEAT_TOPUP_PAYMENT_REQUIRED": (
        402,
        "SEAT_TOPUP_PAYMENT_REQUIRED",
        "Payment required",
        "More than 14 days remain, so this seat needs a top-up.",
    ),
}


def _seat_error(exc: Exception) -> AppError:
    message = str(exc).splitlines()[0] if str(exc) else ""
    for key, (status_code, code, title, detail) in _SEAT_ERRORS.items():
        if key in message:
            return AppError(status_code, code, title, detail)
    return AppError(422, "SEAT_CHANGE_FAILED", "Could not change seats", "Please retry.")


async def schedule_extra_seats(
    ctx: WorkspaceContext, payload: dict[str, Any]
) -> dict[str, Any]:
    ctx.require("subscription.manage")
    try:
        row = await (
            await ctx.conn.execute(
                "SELECT * FROM app.schedule_extra_seats(%s, %s)",
                (ctx.merchant_id, int(payload["extra_staff_seats"])),
            )
        ).fetchone()
    except pg_errors.RaiseException as exc:
        raise _seat_error(exc) from exc
    return dict(row) if row else {}


async def topup_seats(
    ctx: WorkspaceContext, settings: Settings, payload: dict[str, Any]
) -> dict[str, Any]:
    ctx.require("subscription.manage")
    subscription = await _subscription(ctx.conn, ctx.merchant_id)
    if subscription["plan_code"] != "shop_pro" or subscription["current_period_end"] is None:
        raise AppError(
            402, "PLAN_UPGRADE_REQUIRED", "Shop Pro required", "Extra seats are a Shop Pro feature."
        )
    remaining = (subscription["current_period_end"] - datetime.now(UTC)).days
    delta = int(payload["extra_seats_delta"])
    if remaining <= 14:
        try:
            row = await (
                await ctx.conn.execute(
                    "SELECT * FROM app.apply_free_seat_increment(%s, %s)",
                    (ctx.merchant_id, delta),
                )
            ).fetchone()
        except pg_errors.RaiseException as exc:
            raise _seat_error(exc) from exc
        return {"mode": "free", "subscription": dict(row) if row else {}}
    checkout_result = await checkout(
        ctx,
        settings,
        {
            "plan_code": subscription["plan_code"],
            "billing_interval": subscription["billing_interval"],
            "payment_purpose": "extra_seat_topup",
            "extra_seats_delta": delta,
        },
    )
    return {"mode": "payment", "checkout": checkout_result}


# ---------------------------------------------------------------------------
# History & referrals.
# ---------------------------------------------------------------------------
async def list_payments(
    ctx: WorkspaceContext, *, limit: int, offset: int
) -> dict[str, Any]:
    rows = await (
        await ctx.conn.execute(
            """
            SELECT id, payment_purpose, target_plan_code, target_interval, status,
                   gross_amount_paise, taxable_amount_paise, cgst_paise, sgst_paise,
                   igst_paise, platform_invoice_number, razorpay_order_id,
                   razorpay_payment_id, payment_method, period_granted_start,
                   period_granted_end, captured_at, created_at
            FROM billing_payments
            WHERE merchant_id = %s
            ORDER BY created_at DESC, id DESC
            LIMIT %s OFFSET %s
            """,
            (ctx.merchant_id, limit, offset),
        )
    ).fetchall()
    total = await (
        await ctx.conn.execute(
            "SELECT count(*) AS c FROM billing_payments WHERE merchant_id = %s",
            (ctx.merchant_id,),
        )
    ).fetchone()
    return {
        "items": [dict(row) for row in rows],
        "total": int(total["c"] if total else 0),
        "limit": limit,
        "offset": offset,
    }


async def list_referrals(ctx: WorkspaceContext) -> dict[str, Any]:
    rows = await (
        await ctx.conn.execute(
            """
            SELECT r.id, r.referrer_merchant_id, r.referred_merchant_id, r.reward_days,
                   r.qualifying_orders_count, r.granted_at, m.display_name AS referred_name
            FROM referral_rewards r
            JOIN merchants m ON m.id = r.referred_merchant_id
            WHERE r.referrer_merchant_id = %s
            ORDER BY r.granted_at DESC
            """,
            (ctx.merchant_id,),
        )
    ).fetchall()
    return {"items": [dict(row) for row in rows]}
