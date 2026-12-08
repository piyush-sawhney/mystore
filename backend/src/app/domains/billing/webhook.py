from __future__ import annotations

import hashlib
import hmac
import json
import uuid
from datetime import UTC, datetime
from typing import Any

from fastapi import APIRouter, Request
from psycopg import AsyncConnection
from psycopg.types.json import Jsonb

from app.config import Settings
from app.db.context import worker_transaction
from app.domains.billing.service import split_gst
from app.errors import AppError
from app.security import new_uuid7

router = APIRouter(prefix="/webhooks", tags=["billing-webhook"])


def _verify_signature(settings: Settings, raw: bytes, signature: str | None) -> None:
    secret = settings.razorpay_webhook_secret
    if not secret:
        if settings.app_env == "production":
            raise AppError(
                503,
                "WEBHOOK_NOT_CONFIGURED",
                "Webhook unavailable",
                "Razorpay webhook secret is not configured.",
            )
        return
    if not signature:
        raise AppError(400, "WEBHOOK_SIGNATURE_MISSING", "Invalid webhook", "Signature missing.")
    expected = hmac.new(secret.encode(), raw, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected, signature):
        raise AppError(400, "WEBHOOK_SIGNATURE_INVALID", "Invalid webhook", "Signature mismatch.")


def _entity(payload: dict[str, Any], key: str) -> dict[str, Any]:
    node = payload.get("payload") or {}
    value = node.get(key) or {}
    return value.get("entity") or {}


def _notes(payload: dict[str, Any]) -> dict[str, Any]:
    notes: dict[str, Any] = {}
    for key in ("payment", "order", "subscription"):
        entity = _entity(payload, key)
        if isinstance(entity.get("notes"), dict):
            notes.update(entity["notes"])
    return notes


async def _billing_payment(
    conn: AsyncConnection, payload: dict[str, Any]
) -> dict[str, Any] | None:
    notes = _notes(payload)
    payment_id = notes.get("billing_payment_id")
    if payment_id:
        try:
            row = await (
                await conn.execute(
                    "SELECT * FROM billing_payments WHERE id = %s FOR UPDATE",
                    (uuid.UUID(str(payment_id)),),
                )
            ).fetchone()
        except ValueError:
            row = None
        if row is not None:
            return dict(row)
    order_id = _entity(payload, "payment").get("order_id")
    if not order_id:
        order_id = _entity(payload, "order").get("id")
    if order_id:
        row = await (
            await conn.execute(
                "SELECT * FROM billing_payments WHERE razorpay_order_id = %s FOR UPDATE",
                (order_id,),
            )
        ).fetchone()
        if row is not None:
            return dict(row)
    return None


async def _settle_payment(
    conn: AsyncConnection,
    billing: dict[str, Any],
    payment_entity: dict[str, Any],
) -> None:
    if billing["status"] == "captured":
        return
    plan = await (
        await conn.execute(
            "SELECT period_days FROM billing_plans WHERE plan_code = %s AND billing_interval = %s",
            (billing["target_plan_code"], billing["target_interval"]),
        )
    ).fetchone()
    period_days = int(plan["period_days"]) if plan else 0
    invoice_row = await (
        await conn.execute("SELECT app.next_platform_invoice_number() AS n")
    ).fetchone()
    invoice_number = invoice_row["n"] if invoice_row else None
    now = datetime.now(UTC)
    payment_id = payment_entity.get("id")
    method = payment_entity.get("method")

    if billing["payment_purpose"] == "extra_seat_topup":
        await conn.execute(
            """
            UPDATE billing_payments
               SET status = 'captured', captured_at = now(),
                   razorpay_payment_id = %s, payment_method = %s,
                   platform_invoice_number = %s,
                   period_granted_start = now(), period_granted_end = now()
             WHERE id = %s
            """,
            (payment_id, method, invoice_number, billing["id"]),
        )
        await conn.execute(
            """
            UPDATE merchant_subscriptions
               SET extra_staff_seats = LEAST(22, extra_staff_seats + %s)
             WHERE merchant_id = %s
            """,
            (int(billing["extra_seats_delta"]), billing["merchant_id"]),
        )
        return

    period_start = now
    if billing["payment_purpose"] == "plan_renewal":
        row = await (
            await conn.execute(
                "SELECT current_period_end FROM merchant_subscriptions WHERE merchant_id = %s",
                (billing["merchant_id"],),
            )
        ).fetchone()
        if row is not None and row["current_period_end"] is not None:
            period_start = max(now, row["current_period_end"])
    await conn.execute(
        """
        UPDATE billing_payments
           SET status = 'captured', captured_at = now(),
               razorpay_payment_id = %s, payment_method = %s,
               platform_invoice_number = %s,
               period_granted_start = %s,
               period_granted_end = %s + make_interval(days => %s)
         WHERE id = %s
        """,
        (payment_id, method, invoice_number, period_start, period_start, period_days, billing["id"]),
    )
    await conn.execute(
        """
        UPDATE merchant_subscriptions
           SET plan_code = %s, billing_interval = %s, status = 'active',
               plan_price_paise = %s,
               current_period_start = %s,
               current_period_end = %s + make_interval(days => %s),
               grace_until = NULL,
               extra_staff_seats = GREATEST(extra_staff_seats, %s),
               scheduled_extra_staff_seats = NULL
         WHERE merchant_id = %s
        """,
        (
            billing["target_plan_code"],
            billing["target_interval"],
            int(billing["gross_amount_paise"]),
            period_start,
            period_start,
            period_days,
            int(billing["total_extra_seats_snapshot"]),
            billing["merchant_id"],
        ),
    )


async def _autopay_charge(
    conn: AsyncConnection,
    settings: Settings,
    subscription: dict[str, Any],
    payment_entity: dict[str, Any],
) -> uuid.UUID | None:
    plan = await (
        await conn.execute(
            "SELECT period_days, base_price_paise, extra_seat_price_paise "
            "FROM billing_plans WHERE plan_code = %s AND billing_interval = %s",
            (subscription["plan_code"], subscription["billing_interval"]),
        )
    ).fetchone()
    if plan is None:
        return None
    gross = int(plan["base_price_paise"])
    if subscription["plan_code"] == "shop_pro":
        gross += int(subscription["extra_staff_seats"]) * int(
            plan["extra_seat_price_paise"] or 0
        )
    if gross <= 0:
        return None
    finance = await (
        await conn.execute(
            "SELECT legal_name, gstin, state_code FROM merchant_finance_profiles "
            "WHERE merchant_id = %s",
            (subscription["merchant_id"],),
        )
    ).fetchone()
    buyer_state = finance["state_code"] if finance else None
    breakdown = split_gst(
        gross,
        platform_gst_enabled=settings.platform_gst_enabled,
        platform_state_code=settings.platform_state_code,
        buyer_state_code=buyer_state,
    )
    invoice_row = await (
        await conn.execute("SELECT app.next_platform_invoice_number() AS n")
    ).fetchone()
    invoice_number = invoice_row["n"] if invoice_row else None
    period_days = int(plan["period_days"])
    now = datetime.now(UTC)
    billing_id = new_uuid7()
    try:
        await conn.execute(
            """
            INSERT INTO billing_payments
                (id, merchant_id, payment_purpose, target_plan_code, target_interval,
                 extra_seats_delta, total_extra_seats_snapshot, status,
                 gross_amount_paise, taxable_amount_paise, gst_rate_bps,
                 cgst_paise, sgst_paise, igst_paise,
                 platform_invoice_number, buyer_legal_name_snapshot,
                 buyer_gstin_snapshot, buyer_state_code_snapshot,
                 razorpay_payment_id, razorpay_subscription_id, payment_method,
                 period_granted_start, period_granted_end, captured_at)
            VALUES (%s, %s, 'autopay_charge', %s, %s, 0, %s, 'captured',
                    %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s,
                    %s, %s + make_interval(days => %s), now())
            """,
            (
                billing_id,
                subscription["merchant_id"],
                subscription["plan_code"],
                subscription["billing_interval"],
                int(subscription["extra_staff_seats"]),
                breakdown["gross_amount_paise"],
                breakdown["taxable_amount_paise"],
                breakdown["gst_rate_bps"],
                breakdown["cgst_paise"],
                breakdown["sgst_paise"],
                breakdown["igst_paise"],
                invoice_number,
                finance["legal_name"] if finance else None,
                finance["gstin"] if finance else None,
                buyer_state,
                payment_entity.get("id"),
                subscription["razorpay_subscription_id"],
                payment_entity.get("method"),
                now,
                now,
                period_days,
            ),
        )
    except Exception:
        # A retried event may already have created this charge; settlement below
        # is still safe because it only moves the period forward once.
        return None
    await conn.execute(
        """
        UPDATE merchant_subscriptions
           SET status = 'active', current_period_start = %s,
               current_period_end = %s + make_interval(days => %s),
               grace_until = NULL
         WHERE merchant_id = %s
        """,
        (now, now, period_days, subscription["merchant_id"]),
    )
    return billing_id


async def _process(conn: AsyncConnection, payload: dict[str, Any], settings: Settings) -> str:
    event = payload.get("event") or ""
    payment_entity = _entity(payload, "payment")

    if event in ("payment.captured", "order.paid"):
        billing = await _billing_payment(conn, payload)
        if billing is None:
            return "ignored"
        await _settle_payment(conn, billing, payment_entity)
        return "processed"

    if event == "payment.failed":
        billing = await _billing_payment(conn, payload)
        if billing is None:
            return "ignored"
        await conn.execute(
            "UPDATE billing_payments SET status = 'failed' WHERE id = %s AND status = 'created'",
            (billing["id"],),
        )
        return "processed"

    if event == "subscription.charged":
        billing = await _billing_payment(conn, payload)
        if billing is not None:
            await _settle_payment(conn, billing, payment_entity)
            return "processed"
        subscription_entity = _entity(payload, "subscription")
        sub_id = subscription_entity.get("id")
        if not sub_id:
            return "ignored"
        row = await (
            await conn.execute(
                "SELECT * FROM merchant_subscriptions WHERE razorpay_subscription_id = %s FOR UPDATE",
                (sub_id,),
            )
        ).fetchone()
        if row is None:
            return "ignored"
        await _autopay_charge(conn, settings, dict(row), payment_entity)
        return "processed"

    if event in ("subscription.halted", "subscription.paused"):
        sub_id = _entity(payload, "subscription").get("id")
        if not sub_id:
            return "ignored"
        await conn.execute(
            """
            UPDATE merchant_subscriptions
               SET status = 'grace_period',
                   grace_until = COALESCE(current_period_end, now()) + interval '7 days'
             WHERE razorpay_subscription_id = %s
            """,
            (sub_id,),
        )
        return "processed"

    if event in ("subscription.cancelled", "subscription.canceled"):
        sub_id = _entity(payload, "subscription").get("id")
        if not sub_id:
            return "ignored"
        await conn.execute(
            "UPDATE merchant_subscriptions SET autopay_enabled = false, status = 'canceled' "
            "WHERE razorpay_subscription_id = %s",
            (sub_id,),
        )
        return "processed"

    return "ignored"


@router.post("/razorpay")
async def razorpay_webhook(request: Request) -> dict[str, Any]:
    settings: Settings = request.app.state.settings
    raw = await request.body()
    _verify_signature(settings, raw, request.headers.get("x-razorpay-signature"))
    try:
        payload = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise AppError(400, "WEBHOOK_INVALID_JSON", "Invalid webhook", "Body is not JSON.") from exc
    if not isinstance(payload, dict):
        raise AppError(400, "WEBHOOK_INVALID", "Invalid webhook", "Unexpected payload shape.")

    event_id = (
        request.headers.get("x-razorpay-event-id")
        or payload.get("event_id")
        or hashlib.sha256(raw).hexdigest()
    )
    event_type = str(payload.get("event") or "unknown")[:80]
    notes = _notes(payload)
    merchant_id: uuid.UUID | None = None
    if notes.get("merchant_id"):
        try:
            merchant_id = uuid.UUID(str(notes["merchant_id"]))
        except ValueError:
            merchant_id = None

    async with worker_transaction(request.app.state.pools.worker) as conn:
        inserted = await (
            await conn.execute(
                """
                INSERT INTO billing_webhook_events
                    (provider_event_id, event_type, merchant_id, payload, processing_status)
                VALUES (%s, %s, %s, %s, 'received')
                ON CONFLICT (provider_event_id) DO NOTHING
                RETURNING id
                """,
                (event_id, event_type, merchant_id, Jsonb(payload)),
            )
        ).fetchone()
        if inserted is None:
            existing = await (
                await conn.execute(
                    "SELECT id, processing_status FROM billing_webhook_events "
                    "WHERE provider_event_id = %s FOR UPDATE",
                    (event_id,),
                )
            ).fetchone()
            if existing is None or existing["processing_status"] != "failed":
                return {"status": "duplicate"}
            event_row_id = existing["id"]
            await conn.execute(
                "UPDATE billing_webhook_events SET processing_status = 'received', "
                "error_message = NULL WHERE id = %s",
                (event_row_id,),
            )
        else:
            event_row_id = inserted["id"]

        try:
            status = await _process(conn, payload, settings)
        except Exception as exc:  # noqa: BLE001 - audited and retried via admin replay
            await conn.execute(
                "UPDATE billing_webhook_events SET processing_status = 'failed', "
                "error_message = %s WHERE id = %s",
                (str(exc)[:1000], event_row_id),
            )
            return {"status": "failed"}
        await conn.execute(
            "UPDATE billing_webhook_events "
            "SET processing_status = %s, processed_at = now() WHERE id = %s",
            (status, event_row_id),
        )
        if merchant_id is None:
            billing = await _billing_payment(conn, payload)
            if billing is not None:
                await conn.execute(
                    "UPDATE billing_webhook_events SET merchant_id = %s WHERE id = %s",
                    (billing["merchant_id"], event_row_id),
                )
    return {"status": status}
