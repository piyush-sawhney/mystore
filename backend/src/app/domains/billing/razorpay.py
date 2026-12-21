"""Minimal Razorpay REST client and checkout signature helpers.

Only the endpoints this product needs are wrapped: Orders, Payments, Customers
and Subscriptions. The Key Secret never leaves the server; the frontend only
receives the Key ID.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import logging
import uuid
from typing import Any

import httpx

from app.config import Settings
from app.errors import AppError

_API_BASE = "https://api.razorpay.com/v1"
logger = logging.getLogger("app.billing.razorpay")


def is_configured(settings: Settings) -> bool:
    return bool(settings.razorpay_key_id and settings.razorpay_key_secret)


def _headers(settings: Settings) -> dict[str, str]:
    token = base64.b64encode(
        f"{settings.razorpay_key_id}:{settings.razorpay_key_secret}".encode()
    ).decode()
    return {
        "Authorization": f"Basic {token}",
        "Content-Type": "application/json",
        "User-Agent": "MyStore/1.0",
    }


def _not_configured() -> AppError:
    return AppError(
        503,
        "PAYMENTS_NOT_CONFIGURED",
        "Payments unavailable",
        "Razorpay keys are not configured for this deployment.",
    )


async def _request(
    settings: Settings, method: str, path: str, *, body: dict[str, Any] | None = None
) -> dict[str, Any]:
    if not is_configured(settings):
        raise _not_configured()
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            response = await client.request(
                method, f"{_API_BASE}{path}", json=body, headers=_headers(settings)
            )
    except httpx.HTTPError as exc:
        logger.warning("razorpay.unreachable", extra={"path": path, "error": str(exc)})
        raise AppError(
            502,
            "PAYMENT_PROVIDER_UNAVAILABLE",
            "Payment provider unavailable",
            "Please try again in a moment.",
        ) from exc

    if response.status_code >= 400:
        reason = description = None
        try:
            provider_error = response.json().get("error") or {}
            reason = provider_error.get("reason")
            description = provider_error.get("description")
        except ValueError:
            pass
        logger.warning(
            "razorpay.request_failed",
            extra={
                "path": path,
                "status": response.status_code,
                "reason": reason,
                "description": description,
            },
        )
        raise AppError(
            502,
            "PAYMENT_PROVIDER_ERROR",
            "Payment provider error",
            "Could not complete this with the payment provider. Please try again.",
        )

    data = response.json()
    if not isinstance(data, dict):
        raise AppError(
            502,
            "PAYMENT_PROVIDER_ERROR",
            "Payment provider error",
            "Unexpected response from the payment provider.",
        )
    return data


# ---------------------------------------------------------------------------
# Orders & payments.
# ---------------------------------------------------------------------------
async def create_order(
    settings: Settings,
    *,
    amount_paise: int,
    receipt: str,
    notes: dict[str, str],
) -> dict[str, Any]:
    if not is_configured(settings):
        if settings.app_env == "production":
            raise _not_configured()
        # Local development: a placeholder order so the checkout row and the
        # webhook plumbing can be exercised without Razorpay keys.
        return {
            "id": f"local_{uuid.uuid4().hex[:24]}",
            "amount": amount_paise,
            "currency": "INR",
            "provider": "local",
        }
    order = await _request(
        settings,
        "POST",
        "/orders",
        body={
            "amount": amount_paise,
            "currency": "INR",
            "receipt": receipt,
            "capture": "automatic",
            "notes": notes,
        },
    )
    order["provider"] = "razorpay"
    return order


async def fetch_payment(settings: Settings, payment_id: str) -> dict[str, Any]:
    return await _request(settings, "GET", f"/payments/{payment_id}")


# ---------------------------------------------------------------------------
# Customers & subscriptions (UPI AutoPay).
# ---------------------------------------------------------------------------
async def create_customer(
    settings: Settings, *, name: str, email: str, contact: str | None
) -> dict[str, Any]:
    body: dict[str, Any] = {"name": name[:120], "email": email, "fail_existing": "1"}
    if contact:
        body["contact"] = contact
    return await _request(settings, "POST", "/customers", body=body)


async def create_subscription(
    settings: Settings,
    *,
    plan_id: str,
    total_count: int,
    customer_id: str,
    start_at: int | None,
    notes: dict[str, str],
) -> dict[str, Any]:
    body: dict[str, Any] = {
        "plan_id": plan_id,
        "total_count": total_count,
        "quantity": 1,
        "customer_id": customer_id,
        "customer_notify": 1,
        "notes": notes,
    }
    if start_at is not None:
        body["start_at"] = start_at
    return await _request(settings, "POST", "/subscriptions", body=body)


async def cancel_subscription(
    settings: Settings, subscription_id: str, *, at_cycle_end: bool = True
) -> dict[str, Any]:
    return await _request(
        settings,
        "POST",
        f"/subscriptions/{subscription_id}/cancel",
        body={"cancel_at_cycle_end": at_cycle_end},
    )


async def fetch_subscription(settings: Settings, subscription_id: str) -> dict[str, Any]:
    return await _request(settings, "GET", f"/subscriptions/{subscription_id}")


# ---------------------------------------------------------------------------
# Checkout signature verification (constant-time).
# ---------------------------------------------------------------------------
def expected_signature(message: str, secret: str) -> str:
    return hmac.new(secret.encode(), message.encode(), hashlib.sha256).hexdigest()


def verify_signature(message: str, signature: str | None, secret: str | None) -> bool:
    if not message or not signature or not secret:
        return False
    return hmac.compare_digest(expected_signature(message, secret), signature)


def verify_payment_signature(
    *,
    order_id: str,
    payment_id: str,
    signature: str | None,
    key_secret: str | None,
) -> bool:
    """HMAC-SHA256(order_id + "|" + payment_id, Key Secret)."""
    return verify_signature(f"{order_id}|{payment_id}", signature, key_secret)


def verify_subscription_signature(
    *,
    subscription_id: str,
    payment_id: str,
    signature: str | None,
    key_secret: str | None,
) -> bool:
    """HMAC-SHA256(payment_id + "|" + subscription_id, Key Secret)."""
    return verify_signature(f"{payment_id}|{subscription_id}", signature, key_secret)
