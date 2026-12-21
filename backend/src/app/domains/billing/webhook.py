from __future__ import annotations

import hashlib
import hmac
import json
import logging
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse
from psycopg import AsyncConnection
from psycopg.types.json import Jsonb

from app.config import Settings
from app.db.context import worker_transaction
from app.domains.billing.service import split_gst
from app.errors import AppError
from app.security import new_uuid7
from app.worker.jobs.push import dispatch_push

router = APIRouter(prefix="/webhooks", tags=["billing-webhook"])
logger = logging.getLogger("app.billing.webhook")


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
        raise AppError(401, "WEBHOOK_SIGNATURE_MISSING", "Invalid webhook", "Signature missing.")
    expected = hmac.new(secret.encode(), raw, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected, signature):
        raise AppError(401, "WEBHOOK_SIGNATURE_INVALID", "Invalid webhook", "Signature mismatch.")


async def _resolve_merchant_id(
    conn: AsyncConnection, payload: dict[str, Any], notes: dict[str, Any]
) -> uuid.UUID | None:
    """Find the tenant before taking any locks (canonical hierarchy: merchants first)."""
    if notes.get("merchant_id"):
        try:
            return uuid.UUID(str(notes["merchant_id"]))
        except ValueError:
            return None
    payment = _entity(payload, "payment")
    order = _entity(payload, "order")
    candidates = (
        ("razorpay_order_id", payment.get("order_id") or order.get("id")),
        ("razorpay_payment_id", payment.get("id")),
        ("razorpay_subscription_id", _entity(payload, "subscription").get("id")),
    )
    for column, value in candidates:
        if not value:
            continue
        row = await (
            await conn.execute(
                f"SELECT merchant_id FROM billing_invoices WHERE {column} = %s LIMIT 1",
                (value,),
            )
        ).fetchone()
        if row is not None:
            return row["merchant_id"]
        row = await (
            await conn.execute(
                "SELECT merchant_id FROM merchant_subscriptions "
                "WHERE razorpay_subscription_id = %s LIMIT 1",
                (value,),
            )
        ).fetchone()
        if row is not None:
            return row["merchant_id"]
    return None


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
                    "SELECT * FROM billing_invoices WHERE id = %s FOR UPDATE",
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
                "SELECT * FROM billing_invoices WHERE razorpay_order_id = %s FOR UPDATE",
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
    """Settle through the same definer function used by the Rs 0 credit path."""
    if billing["status"] == "paid":
        return
    try:
        paid_paise = int(payment_entity.get("amount"))
    except (TypeError, ValueError) as exc:
        raise AppError(
            422, "WEBHOOK_AMOUNT_MISMATCH", "Payment amount invalid", "The amount is missing."
        ) from exc
    if paid_paise != int(billing["gross_amount_paise"]):
        raise AppError(
            422,
            "WEBHOOK_AMOUNT_MISMATCH",
            "Payment amount mismatch",
            "The settled amount does not match the checkout order.",
        )
    await conn.execute(
        "SELECT app.settle_billing_invoice(%s, %s, %s)",
        (billing["id"], payment_entity.get("id"), payment_entity.get("method")),
    )


async def _autopay_charge(
    conn: AsyncConnection,
    settings: Settings,
    subscription: dict[str, Any],
    payment_entity: dict[str, Any],
) -> uuid.UUID | None:
    plan = await (
        await conn.execute(
            "SELECT period_days FROM billing_plans "
            "WHERE plan_code = %s AND billing_interval = %s",
            (subscription["plan_code"], subscription["billing_interval"]),
        )
    ).fetchone()
    if plan is None:
        return None
    # Trust the amount Razorpay actually charged for the mandate; recomputing
    # from the plan would drift whenever seats or prices changed.
    gross = int(payment_entity.get("amount") or 0)
    if gross <= 0:
        return None
    provider_payment_id = payment_entity.get("id")
    if provider_payment_id:
        existing = await (
            await conn.execute(
                "SELECT 1 FROM billing_invoices WHERE razorpay_payment_id = %s",
                (provider_payment_id,),
            )
        ).fetchone()
        if existing is not None:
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
    period_start = now
    if subscription["current_period_end"] is not None and subscription["current_period_end"] > now:
        period_start = subscription["current_period_end"]
    billing_id = new_uuid7()
    inserted = await (
        await conn.execute(
            """
            INSERT INTO billing_invoices
                (id, merchant_id, payment_purpose, target_plan_code, target_interval,
                 extra_seats_delta, total_extra_seats_snapshot, status,
                 gross_amount_paise, taxable_amount_paise, gst_rate_bps,
                 cgst_paise, sgst_paise, igst_paise,
                 subtotal_paise, credit_applied_paise, net_payable_paise,
                 is_gst_invoice, base_plan_code, total_storage_packs_snapshot,
                 platform_invoice_number, buyer_legal_name_snapshot,
                 buyer_gstin_snapshot, buyer_state_code_snapshot,
                 razorpay_payment_id, razorpay_subscription_id, payment_method,
                 period_granted_start, period_granted_end, captured_at)
            VALUES (%s, %s, 'autopay_charge', %s, %s, 0, %s, 'paid',
                    %s, %s, %s, %s, %s, %s, %s, 0, %s, false, %s, %s, %s, %s, %s, %s,
                    %s, %s, %s, %s, %s + make_interval(days => %s), now())
            ON CONFLICT DO NOTHING
            RETURNING id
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
                breakdown["gross_amount_paise"],
                breakdown["gross_amount_paise"],
                subscription["plan_code"],
                int(subscription["extra_storage_packs"]),
                invoice_number,
                finance["legal_name"] if finance else None,
                finance["gstin"] if finance else None,
                buyer_state,
                provider_payment_id,
                subscription["razorpay_subscription_id"],
                payment_entity.get("method"),
                period_start,
                period_start,
                period_days,
            ),
        )
    ).fetchone()
    if inserted is None:
        return None
    await conn.execute(
        """
        UPDATE merchant_subscriptions
           SET status = 'active', autopay_enabled = true,
               current_period_start = %s,
               current_period_end = %s + make_interval(days => %s),
               grace_until = %s
         WHERE merchant_id = %s
         RETURNING old.status AS prev_status, new.status AS next_status
        """,
        (
            period_start,
            period_start,
            period_days,
            period_start + timedelta(days=period_days + 7),
            subscription["merchant_id"],
        ),
    ).fetchone()
    return billing_id


async def _maybe_create_referral_reward(
    conn: AsyncConnection,
    settings: Settings,
    invoice_id: uuid.UUID,
    merchant_id: uuid.UUID,
) -> None:
    """First paid invoice >= Rs 301 starts a 7-day referral credit hold."""
    config = await (
        await conn.execute(
            "SELECT referral_credit_paise, referral_hold_days "
            "FROM platform_billing_config WHERE id"
        )
    ).fetchone()
    if config is None or int(config["referral_credit_paise"]) <= 0:
        return
    merchant = await (
        await conn.execute(
            "SELECT referred_by_merchant_id FROM merchants WHERE id = %s",
            (merchant_id,),
        )
    ).fetchone()
    referrer_id = merchant["referred_by_merchant_id"] if merchant else None
    if referrer_id is None or referrer_id == merchant_id:
        return
    exists = await (
        await conn.execute(
            "SELECT 1 FROM referral_rewards WHERE referred_merchant_id = %s",
            (merchant_id,),
        )
    ).fetchone()
    if exists is not None:
        return

    # Self-referral guardrails: shared owner, phone or email.
    fraud = await (
        await conn.execute(
            """
            SELECT 1
            FROM merchant_members a
            JOIN merchant_members b ON a.user_id = b.user_id
            WHERE a.merchant_id = %s AND b.merchant_id = %s
              AND a.role = 'owner' AND b.role = 'owner'
            UNION ALL
            SELECT 1
            FROM merchant_storefronts a
            JOIN merchant_storefronts b ON a.whatsapp_number = b.whatsapp_number
            WHERE a.merchant_id = %s AND b.merchant_id = %s
            UNION ALL
            SELECT 1
            FROM merchant_members a
            JOIN users ua ON ua.id = a.user_id
            JOIN merchant_members b ON b.role = 'owner'
            JOIN users ub ON ub.id = b.user_id
            WHERE a.merchant_id = %s AND b.merchant_id = %s
              AND a.role = 'owner' AND ua.primary_email = ub.primary_email
              AND ua.primary_email IS NOT NULL
            LIMIT 1
            """,
            (referrer_id, merchant_id, referrer_id, merchant_id, referrer_id, merchant_id),
        )
    ).fetchone()
    if fraud is not None:
        logger.warning(
            "billing.referral_blocked",
            extra={"referrer": str(referrer_id), "referred": str(merchant_id)},
        )
        return

    await conn.execute(
        """
        INSERT INTO referral_rewards
            (referrer_merchant_id, referred_merchant_id, amount_paise,
             status, unlocks_at, paid_invoice_id)
        VALUES (%s, %s, %s, 'pending_hold', now() + make_interval(days => %s), %s)
        ON CONFLICT (referred_merchant_id) DO NOTHING
        """,
        (
            referrer_id,
            merchant_id,
            int(config["referral_credit_paise"]),
            int(config["referral_hold_days"]),
            invoice_id,
        ),
    )


async def _process(conn: AsyncConnection, payload: dict[str, Any], settings: Settings) -> str:
    event = payload.get("event") or ""
    payment_entity = _entity(payload, "payment")

    if event.startswith("subscription.") and not settings.razorpay_autopay_enabled:
        return "ignored"

    if event in ("payment.captured", "order.paid"):
        billing = await _billing_payment(conn, payload)
        if billing is None:
            return "ignored"
        await _settle_payment(conn, billing, payment_entity)
        if int(billing["gross_amount_paise"]) >= 30100:
            await _maybe_create_referral_reward(
                conn, settings, billing["id"], billing["merchant_id"]
            )
        return "processed"

    if event == "payment.failed":
        billing = await _billing_payment(conn, payload)
        if billing is None:
            return "ignored"
        await conn.execute(
            "UPDATE billing_invoices SET status = 'failed' WHERE id = %s AND status = 'pending'",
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

    if event == "subscription.authenticated":
        sub_id = _entity(payload, "subscription").get("id")
        if not sub_id:
            return "ignored"
        await conn.execute(
            "UPDATE merchant_subscriptions SET autopay_enabled = true "
            "WHERE razorpay_subscription_id = %s",
            (sub_id,),
        )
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
        # The paid period is kept: access follows current_period_end, and the
        # next renewal simply stops being automatic.
        await conn.execute(
            "UPDATE merchant_subscriptions SET autopay_enabled = false "
            "WHERE razorpay_subscription_id = %s",
            (sub_id,),
        )
        return "processed"

    return "ignored"


async def _notify_payment_owners(
    settings: Settings, pool: Any, merchant_id: uuid.UUID, event: str
) -> None:
    """Free VAPID confirmation after the settlement transaction commits."""
    async with worker_transaction(pool) as conn:
        owners = await (
            await conn.execute(
                "SELECT user_id FROM merchant_members "
                "WHERE merchant_id = %s AND is_active = true AND role = 'owner'",
                (merchant_id,),
            )
        ).fetchall()
        await dispatch_push(
            conn,
            settings,
            merchant_id=merchant_id,
            user_ids=[row["user_id"] for row in owners],
            category="recurring_due",
            payload={
                "title": "Payment received",
                "body": "Your plan payment was received. Thank you!",
                "url": "/app/billing",
                "tag": f"billing-{event}",
            },
        )


@router.post("/razorpay", response_model=None)
async def razorpay_webhook(request: Request) -> dict[str, Any] | JSONResponse:
    settings: Settings = request.app.state.settings
    raw = await request.body()
    _verify_signature(settings, raw, request.headers.get("x-razorpay-signature"))
    try:
        payload = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise AppError(400, "WEBHOOK_INVALID_JSON", "Invalid webhook", "Body is not JSON.") from exc
    if not isinstance(payload, dict):
        raise AppError(400, "WEBHOOK_INVALID", "Invalid webhook", "Unexpected payload shape.")

    event_id = request.headers.get("x-razorpay-event-id")
    if not event_id:
        raise AppError(
            400,
            "WEBHOOK_EVENT_ID_MISSING",
            "Invalid webhook",
            "The x-razorpay-event-id header is required.",
        )
    event_type = str(payload.get("event") or "unknown")[:80]
    notes = _notes(payload)

    async with worker_transaction(request.app.state.pools.worker) as conn:
        merchant_id = await _resolve_merchant_id(conn, payload, notes)
        if merchant_id is not None:
            # Serialize webhook processing per tenant without needing write
            # access to `merchants` (the worker role has none by design).
            await conn.execute(
                "SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))",
                (str(merchant_id),),
            )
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
        except Exception as exc:  # noqa: BLE001 - audited, then retried by Razorpay
            await conn.execute(
                "UPDATE billing_webhook_events SET processing_status = 'failed', "
                "error_message = %s WHERE id = %s",
                (str(exc)[:1000], event_row_id),
            )
            failed = True
            status = "failed"
        else:
            failed = False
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
    if failed:
        # Non-2xx so Razorpay retries. The stored event id makes the retry safe:
        # a retried event re-enters only when its row is marked failed.
        return JSONResponse(status_code=500, content={"status": "failed"})
    if status == "processed" and merchant_id is not None:
        # Post-commit: notifications must never roll back a settled payment.
        await _notify_payment_owners(
            settings, request.app.state.pools.worker, merchant_id, event_type
        )
    return {"status": status}
