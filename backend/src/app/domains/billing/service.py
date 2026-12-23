from __future__ import annotations

import contextlib
import math
import uuid
from datetime import UTC, datetime
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from psycopg import AsyncConnection
from psycopg import errors as pg_errors
from psycopg_pool import AsyncConnectionPool

from app.config import Settings
from app.db.context import auth_transaction
from app.deps import WorkspaceContext
from app.domains.billing import razorpay
from app.email_verification import require_verified_email
from app.errors import AppError
from app.security import new_uuid7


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
                       default_limits, kind, version, duration_months,
                       included_storage_mb, sort_order, is_active
                FROM billing_plans
                WHERE is_active = true
                ORDER BY sort_order ASC, base_price_paise ASC, plan_code ASC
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
        "extra_storage_packs": int(subscription["extra_storage_packs"]),
        "scheduled_extra_staff_seats": subscription["scheduled_extra_staff_seats"],
        "trial_ends_at": subscription["trial_ends_at"],
        "current_period_start": subscription["current_period_start"],
        "current_period_end": subscription["current_period_end"],
        "grace_until": subscription["grace_until"],
        "comp_until": subscription["comp_until"],
        "comp_plan_code": subscription["comp_plan_code"],
        "autopay_enabled": subscription["autopay_enabled"],
        "razorpay_subscription_id": subscription["razorpay_subscription_id"],
        "trial_bonus_granted_at": subscription["trial_bonus_granted_at"],
    }


async def subscription_overview(ctx: WorkspaceContext, settings: Settings) -> dict[str, Any]:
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
    key_id = settings.razorpay_key_id or ""
    payment_mode = "test" if key_id.startswith("rzp_test_") else "live" if key_id else "off"
    credit_balance = await _credit_balance(ctx.conn, ctx.merchant_id)
    config = await _billing_config(ctx.conn)
    deletion = await (
        await ctx.conn.execute(
            "SELECT deletion_requested_at, deletion_scheduled_for FROM merchants WHERE id = %s",
            (ctx.merchant_id,),
        )
    ).fetchone()
    confirmed_orders = await (
        await ctx.conn.execute(
            "SELECT count(*) AS c FROM orders WHERE merchant_id = %s "
            "AND confirmed_at IS NOT NULL "
            "AND order_status IN ('confirmed', 'in_progress', 'completed')",
            (ctx.merchant_id,),
        )
    ).fetchone()
    return {
        "subscription": _public_subscription(subscription),
        "entitlements": ctx.entitlements.as_dict(),
        "active_seats": ctx.entitlements.active_seats_count,
        "plan": dict(plan_row) if plan_row else None,
        "billing_profile": dict(finance) if finance else None,
        "payment_mode": payment_mode,
        "credit_balance_paise": credit_balance,
        "autopay_available": settings.razorpay_autopay_enabled,
        "gst_registered": bool(config.get("is_gst_registered")),
        "platform_state_code": config.get("platform_state_code"),
        "deletion_requested_at": deletion["deletion_requested_at"] if deletion else None,
        "deletion_scheduled_for": deletion["deletion_scheduled_for"] if deletion else None,
        "confirmed_orders_total": int(confirmed_orders["c"]) if confirmed_orders else 0,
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
    return await razorpay.create_order(
        settings, amount_paise=amount_paise, receipt=receipt, notes=notes
    )


# ---------------------------------------------------------------------------
# Checkout.
# ---------------------------------------------------------------------------
async def _billing_config(conn: AsyncConnection) -> dict[str, Any]:
    row = await (
        await conn.execute("SELECT * FROM platform_billing_config WHERE id")
    ).fetchone()
    return dict(row) if row else {}


async def _credit_balance(conn: AsyncConnection, merchant_id: uuid.UUID) -> int:
    row = await (
        await conn.execute(
            "SELECT COALESCE(sum(delta_paise), 0) AS balance "
            "FROM billing_credit_ledger WHERE merchant_id = %s",
            (merchant_id,),
        )
    ).fetchone()
    return int(row["balance"] if row else 0)


async def capture_referral(pool: AsyncConnectionPool, slug: str) -> uuid.UUID | None:
    """Resolve a storefront slug for the 30-day HttpOnly referral cookie."""
    async with auth_transaction(pool) as conn:
        row = await (
            await conn.execute(
                "SELECT merchant_id FROM app.resolve_merchant_by_slug(%s)", (slug,)
            )
        ).fetchone()
    return row["merchant_id"] if row else None


async def _addon_prices(
    conn: AsyncConnection, billing_interval: str
) -> tuple[int, int]:
    rows = await (
        await conn.execute(
            "SELECT plan_code, base_price_paise FROM billing_plans "
            "WHERE billing_interval = %s AND kind = 'addon' AND is_active = true",
            (billing_interval,),
        )
    ).fetchall()
    prices = {row["plan_code"]: int(row["base_price_paise"]) for row in rows}
    suffix = "qtr" if billing_interval == "quarterly" else "yr"
    return (
        prices.get(f"seat_{suffix}_v1", 0),
        prices.get(f"storage_2gb_{suffix}_v1", 0),
    )


def prorate_addon(
    paise: int, remaining_days: int, period_days: int, minimum_paise: int = 1000
) -> int:
    """Mid-cycle add-on price aligned to the base expiry (minimum Rs 10)."""
    if paise <= 0 or remaining_days <= 0 or remaining_days >= period_days:
        return paise
    return max(minimum_paise, round(paise * remaining_days / period_days))


async def checkout(
    ctx: WorkspaceContext, settings: Settings, payload: dict[str, Any]
) -> dict[str, Any]:
    ctx.require("subscription.manage")
    await require_verified_email(ctx.conn, ctx.user.user_id, settings)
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
    config = await _billing_config(ctx.conn)
    seat_rate, storage_rate = await _addon_prices(ctx.conn, plan["billing_interval"])

    purpose = payload["payment_purpose"]
    seat_delta = int(payload.get("extra_seats_delta") or 0)
    storage_delta = int(payload.get("storage_packs_delta") or 0)
    if purpose == "plan_renewal":
        seat_delta = 0
        storage_delta = 0
    current_seats = int(subscription["extra_staff_seats"])
    current_storage = int(subscription["extra_storage_packs"])
    seats_total = current_seats + seat_delta
    storage_total = current_storage + storage_delta
    if seats_total > 22:
        raise AppError(
            422, "SEAT_LIMIT_INVALID", "Too many seats", "At most 22 extra seats are allowed."
        )
    if storage_total > 100:
        raise AppError(
            422, "STORAGE_LIMIT_INVALID", "Too much storage", "At most 100 extra packs are allowed."
        )
    if purpose != "plan_upgrade" and purpose != "plan_renewal" and seat_delta <= 0 and storage_delta <= 0:
        raise AppError(
            422, "ADDON_DELTA_REQUIRED", "Choose an add-on", "Add at least one seat or storage pack."
        )

    now = datetime.now(UTC)
    period_end = subscription["current_period_end"]
    plan_days = max(1, int(plan["period_days"]))
    remaining_days = 0
    if period_end is not None and period_end > now:
        remaining_days = max(1, math.ceil((period_end - now).total_seconds() / 86400))

    addon_subtotal = (
        prorate_addon(seat_delta * seat_rate, remaining_days, plan_days)
        + prorate_addon(storage_delta * storage_rate, remaining_days, plan_days)
    )
    base_subtotal = 0
    if purpose in ("plan_upgrade", "plan_renewal"):
        base_subtotal = int(plan["base_price_paise"])
    if purpose == "plan_renewal":
        # A renewal covers the full next cycle, including current add-ons.
        addon_subtotal = current_seats * seat_rate + current_storage * storage_rate
    subtotal = base_subtotal + addon_subtotal
    if subtotal <= 0:
        raise AppError(
            422, "CHECKOUT_AMOUNT_INVALID", "Nothing to pay", "This checkout has no amount."
        )

    credit_balance = await _credit_balance(ctx.conn, ctx.merchant_id)
    credit_applied = min(credit_balance, subtotal)
    net_payable = subtotal - credit_applied

    if net_payable > 0:
        breakdown = split_gst(
            net_payable,
            platform_gst_enabled=bool(config.get("is_gst_registered")),
            platform_state_code=str(config.get("platform_state_code") or "07"),
            buyer_state_code=buyer_state,
        )
    else:
        breakdown = {
            "gross_amount_paise": 0,
            "taxable_amount_paise": 0,
            "gst_rate_bps": 0,
            "cgst_paise": 0,
            "sgst_paise": 0,
            "igst_paise": 0,
        }

    invoice_id = new_uuid7()
    notes = {
        "billing_payment_id": str(invoice_id),
        "billing_invoice_id": str(invoice_id),
        "merchant_id": str(ctx.merchant_id),
        "plan_code": plan["plan_code"],
        "billing_interval": plan["billing_interval"],
    }
    order_id: str | None = None
    provider = "credits"
    if net_payable > 0:
        order = await _create_razorpay_order(
            settings,
            amount_paise=net_payable,
            receipt=f"bi_{invoice_id.hex[:20]}",
            notes=notes,
        )
        order_id = order["id"]
        provider = order.get("provider", "razorpay")

    await ctx.conn.execute(
        """
        INSERT INTO billing_invoices
            (id, merchant_id, payment_purpose, target_plan_code, target_interval,
             extra_seats_delta, total_extra_seats_snapshot, total_storage_packs_snapshot,
             status, gross_amount_paise, taxable_amount_paise, gst_rate_bps,
             cgst_paise, sgst_paise, igst_paise,
             subtotal_paise, credit_applied_paise, net_payable_paise,
             is_gst_invoice, base_plan_code, seats_purchased, storage_packs_purchased,
             buyer_legal_name_snapshot, buyer_gstin_snapshot, buyer_state_code_snapshot,
             razorpay_order_id, created_by)
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, 'pending',
                %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
        """,
        (
            invoice_id,
            ctx.merchant_id,
            purpose,
            plan["plan_code"],
            plan["billing_interval"],
            seat_delta,
            seats_total,
            storage_total,
            breakdown["gross_amount_paise"],
            breakdown["taxable_amount_paise"],
            breakdown["gst_rate_bps"],
            breakdown["cgst_paise"],
            breakdown["sgst_paise"],
            breakdown["igst_paise"],
            subtotal,
            credit_applied,
            net_payable,
            bool(config.get("is_gst_registered")),
            plan["plan_code"],
            seat_delta,
            storage_delta,
            finance["legal_name"] if finance else None,
            finance["gstin"] if finance else None,
            buyer_state,
            order_id,
            ctx.user.user_id,
        ),
    )

    settled = None
    if net_payable == 0:
        row = await (
            await ctx.conn.execute(
                "SELECT * FROM app.settle_billing_invoice(%s, NULL, 'credits')",
                (invoice_id,),
            )
        ).fetchone()
        settled = dict(row) if row else None

    return {
        "payment_id": invoice_id,
        "invoice_id": invoice_id,
        "razorpay_order_id": order_id,
        "razorpay_key_id": settings.razorpay_key_id,
        "provider": provider,
        "amount_paise": net_payable,
        "subtotal_paise": subtotal,
        "credit_applied_paise": credit_applied,
        "credit_balance_paise": credit_balance,
        "currency": "INR",
        "status": "paid" if net_payable == 0 else "pending",
        **breakdown,
        "prefill": {
            "name": finance["legal_name"] if finance else None,
            "email": ctx.user.email,
        },
        "notes": notes,
        "invoice": settled,
    }


async def verify_checkout(
    ctx: WorkspaceContext, settings: Settings, payload: dict[str, Any]
) -> dict[str, Any]:
    """Verify the checkout signature and payment with Razorpay.

    Entitlements are still settled by the signed webhook; this endpoint gives
    the browser an immediate, trustworthy answer so it can poll the payment row
    instead of guessing from the checkout callback.
    """
    ctx.require("subscription.manage")
    row = await (
        await ctx.conn.execute(
            """
            SELECT id, status, gross_amount_paise, razorpay_order_id, razorpay_payment_id
            FROM billing_invoices
            WHERE razorpay_order_id = %s AND merchant_id = %s
            FOR UPDATE
            """,
            (payload["razorpay_order_id"], ctx.merchant_id),
        )
    ).fetchone()
    if row is None:
        raise AppError(
            404,
            "BILLING_PAYMENT_NOT_FOUND",
            "Payment not found",
            "This checkout does not belong to your shop.",
        )
    if row["status"] == "paid":
        return {"payment_id": row["id"], "status": "paid"}

    if not settings.razorpay_key_secret:
        raise AppError(
            503,
            "PAYMENTS_NOT_CONFIGURED",
            "Payments unavailable",
            "Razorpay keys are not configured for this deployment.",
        )
    if not razorpay.verify_payment_signature(
        order_id=payload["razorpay_order_id"],
        payment_id=payload["razorpay_payment_id"],
        signature=payload["razorpay_signature"],
        key_secret=settings.razorpay_key_secret,
    ):
        raise AppError(
            400,
            "PAYMENT_SIGNATURE_INVALID",
            "Payment could not be verified",
            "The payment signature did not match. No money was recorded.",
        )

    payment = await razorpay.fetch_payment(settings, payload["razorpay_payment_id"])
    if payment.get("order_id") != row["razorpay_order_id"]:
        raise AppError(
            422,
            "PAYMENT_ORDER_MISMATCH",
            "Payment mismatch",
            "The payment does not belong to this checkout.",
        )
    if int(payment.get("amount") or 0) != int(row["gross_amount_paise"]):
        raise AppError(
            422,
            "PAYMENT_AMOUNT_MISMATCH",
            "Payment mismatch",
            "The paid amount does not match this checkout.",
        )
    status = str(payment.get("status") or "created")
    if status not in ("authorized", "captured"):
        raise AppError(
            409,
            "PAYMENT_NOT_COMPLETED",
            "Payment not completed",
            "Razorpay has not confirmed this payment yet. Please retry if money was deducted.",
        )
    return {
        "payment_id": row["id"],
        "status": status,
        "razorpay_payment_id": payment.get("id"),
        "payment_method": payment.get("method"),
    }


async def start_autopay(ctx: WorkspaceContext, settings: Settings) -> dict[str, Any]:
    """Create a UPI AutoPay mandate for the current paid plan.

    The mandate is scheduled to start when the current paid period ends, so the
    authorisation transaction never double-charges an already-paid period.
    """
    ctx.require("subscription.manage")
    if not settings.razorpay_autopay_enabled:
        raise AppError(
            404,
            "AUTOPAY_DISABLED",
            "AutoPay unavailable",
            "This deployment uses one-time payments.",
        )
    subscription = await _subscription(ctx.conn, ctx.merchant_id)
    if subscription["billing_interval"] == "free":
        raise AppError(
            422,
            "AUTOPAY_PLAN_REQUIRED",
            "Choose a paid plan first",
            "AutoPay renews a paid plan. Upgrade once, then enable AutoPay.",
        )
    if subscription["autopay_enabled"]:
        raise AppError(
            409,
            "AUTOPAY_ALREADY_ACTIVE",
            "AutoPay is already on",
            "Your plan already renews automatically.",
        )
    plan_key = f"{subscription['plan_code']}:{subscription['billing_interval']}"
    plan_id = settings.razorpay_plan_map.get(plan_key)
    if not plan_id:
        raise AppError(
            503,
            "AUTOPAY_NOT_CONFIGURED",
            "AutoPay unavailable",
            "Razorpay plan IDs are not configured for this deployment.",
        )
    if not razorpay.is_configured(settings):
        raise AppError(
            503,
            "PAYMENTS_NOT_CONFIGURED",
            "Payments unavailable",
            "Razorpay keys are not configured for this deployment.",
        )

    # Replace a stale mandate: cancel it at Razorpay, then clear it locally.
    if subscription["razorpay_subscription_id"]:
        with contextlib.suppress(AppError):
            # Already cancelled/expired: clearing locally is still correct.
            await razorpay.cancel_subscription(
                settings, subscription["razorpay_subscription_id"], at_cycle_end=False
            )
        await ctx.conn.execute(
            "SELECT app.clear_autopay_mandate(%s)", (ctx.merchant_id,)
        )

    contact_row = await (
        await ctx.conn.execute(
            "SELECT m.display_name, s.whatsapp_number "
            "FROM merchants m JOIN merchant_storefronts s ON s.merchant_id = m.id "
            "WHERE m.id = %s",
            (ctx.merchant_id,),
        )
    ).fetchone()
    display_name = contact_row["display_name"] if contact_row else "My shop"
    customer_id = subscription["razorpay_customer_id"]
    if not customer_id:
        customer = await razorpay.create_customer(
            settings,
            name=display_name,
            email=ctx.user.email or "owner@example.invalid",
            contact=contact_row["whatsapp_number"] if contact_row else None,
        )
        customer_id = str(customer["id"])

    now = datetime.now(UTC)
    period_end = subscription["current_period_end"]
    start_at = (
        int(period_end.timestamp()) + 60
        if period_end is not None and period_end > now
        else int(now.timestamp()) + 60
    )
    # Razorpay allows at most 100 years per subscription.
    max_cycles = 400 if subscription["billing_interval"] == "quarterly" else 100
    total_count = min(settings.razorpay_subscription_total_count, max_cycles)
    mandate = await razorpay.create_subscription(
        settings,
        plan_id=plan_id,
        total_count=total_count,
        customer_id=customer_id,
        start_at=start_at,
        notes={
            "merchant_id": str(ctx.merchant_id),
            "plan_code": subscription["plan_code"],
            "billing_interval": subscription["billing_interval"],
        },
    )
    await ctx.conn.execute(
        "SELECT app.record_autopay_mandate(%s, %s, %s)",
        (ctx.merchant_id, customer_id, mandate["id"]),
    )
    return {
        "razorpay_key_id": settings.razorpay_key_id,
        "razorpay_subscription_id": mandate["id"],
        "short_url": mandate.get("short_url"),
        "status": mandate.get("status"),
    }


async def cancel_autopay(ctx: WorkspaceContext, settings: Settings) -> dict[str, Any]:
    ctx.require("subscription.manage")
    if not settings.razorpay_autopay_enabled:
        raise AppError(
            404,
            "AUTOPAY_DISABLED",
            "AutoPay unavailable",
            "This deployment uses one-time payments.",
        )
    subscription = await _subscription(ctx.conn, ctx.merchant_id)
    subscription_id = subscription["razorpay_subscription_id"]
    if not subscription_id:
        raise AppError(
            409,
            "AUTOPAY_NOT_ACTIVE",
            "AutoPay is off",
            "There is no active AutoPay mandate to cancel.",
        )
    await razorpay.cancel_subscription(settings, subscription_id, at_cycle_end=False)
    await ctx.conn.execute("SELECT app.clear_autopay_mandate(%s)", (ctx.merchant_id,))
    return {"status": "cancelled"}


async def verify_autopay(
    ctx: WorkspaceContext, settings: Settings, payload: dict[str, Any]
) -> dict[str, Any]:
    """Verify the mandate authorisation signature returned by Checkout."""
    ctx.require("subscription.manage")
    if not settings.razorpay_autopay_enabled:
        raise AppError(
            404,
            "AUTOPAY_DISABLED",
            "AutoPay unavailable",
            "This deployment uses one-time payments.",
        )
    subscription = await _subscription(ctx.conn, ctx.merchant_id)
    if subscription["razorpay_subscription_id"] != payload["razorpay_subscription_id"]:
        raise AppError(
            404,
            "AUTOPAY_NOT_FOUND",
            "AutoPay not found",
            "This mandate does not belong to your shop.",
        )
    if not settings.razorpay_key_secret:
        raise AppError(
            503,
            "PAYMENTS_NOT_CONFIGURED",
            "Payments unavailable",
            "Razorpay keys are not configured for this deployment.",
        )
    if not razorpay.verify_subscription_signature(
        subscription_id=payload["razorpay_subscription_id"],
        payment_id=payload["razorpay_payment_id"],
        signature=payload["razorpay_signature"],
        key_secret=settings.razorpay_key_secret,
    ):
        raise AppError(
            400,
            "PAYMENT_SIGNATURE_INVALID",
            "Payment could not be verified",
            "The mandate signature did not match.",
        )
    mandate = await razorpay.fetch_subscription(
        settings, payload["razorpay_subscription_id"]
    )
    status = str(mandate.get("status") or "created")
    return {
        "status": status,
        "autopay_enabled": status in ("authenticated", "active"),
    }


# ---------------------------------------------------------------------------
# Seats.
# ---------------------------------------------------------------------------
_SEAT_ERRORS: dict[str, tuple[int, str, str, str]] = {
    "NOT_WORKSPACE_OWNER": (403, "PERMISSION_DENIED", "Permission denied", "Only the owner can change seats."),
    "SHOP_PRO_REQUIRED": (
        402,
        "PLAN_UPGRADE_REQUIRED",
        "Base plan required",
        "Extra seats are available on the Base plan.",
    ),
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
    if subscription["billing_interval"] == "free":
        raise AppError(
            422,
            "AUTOPAY_PLAN_REQUIRED",
            "Choose a paid plan first",
            "Seats are an add-on to a paid plan.",
        )
    delta = int(payload["extra_seats_delta"])
    checkout_result = await checkout(
        ctx,
        settings,
        {
            "plan_code": subscription["plan_code"],
            "billing_interval": subscription["billing_interval"],
            "payment_purpose": "extra_seat_topup",
            "extra_seats_delta": delta,
            "storage_packs_delta": 0,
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
            FROM billing_invoices
            WHERE merchant_id = %s
            ORDER BY created_at DESC, id DESC
            LIMIT %s OFFSET %s
            """,
            (ctx.merchant_id, limit, offset),
        )
    ).fetchall()
    total = await (
        await ctx.conn.execute(
            "SELECT count(*) AS c FROM billing_invoices WHERE merchant_id = %s",
            (ctx.merchant_id,),
        )
    ).fetchone()
    return {
        "items": [dict(row) for row in rows],
        "total": int(total["c"] if total else 0),
        "limit": limit,
        "offset": offset,
    }


async def referral_summary(ctx: WorkspaceContext) -> dict[str, Any]:
    """Anonymous referral numbers - never shop names, phones or slugs."""
    config = await _billing_config(ctx.conn)
    referred = await (
        await ctx.conn.execute(
            "SELECT app.count_referred_merchants(%s) AS c", (ctx.merchant_id,)
        )
    ).fetchone()
    hold = await (
        await ctx.conn.execute(
            "SELECT COALESCE(sum(amount_paise), 0) AS amount FROM referral_rewards "
            "WHERE referrer_merchant_id = %s AND status = 'pending_hold'",
            (ctx.merchant_id,),
        )
    ).fetchone()
    trial_count = int(referred["c"]) if referred else 0
    per_shop = int(config.get("referral_credit_paise") or 10100)
    return {
        "shops_referred_trial_count": trial_count,
        "potential_credit_paise": trial_count * per_shop,
        "pending_hold_paise": int(hold["amount"]) if hold else 0,
        "unlocked_credit_balance_paise": await _credit_balance(ctx.conn, ctx.merchant_id),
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
