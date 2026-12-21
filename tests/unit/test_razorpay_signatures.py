"""Razorpay checkout signature helpers (pure, no network or database)."""

from __future__ import annotations

import hashlib
import hmac

from app.domains.billing import razorpay

SECRET = "test_key_secret"  # noqa: S105 - test-only value


def _digest(message: str) -> str:
    return hmac.new(SECRET.encode(), message.encode(), hashlib.sha256).hexdigest()


def test_payment_signature_verifies_order_then_payment() -> None:
    order_id = "order_Test123"
    payment_id = "pay_Test456"
    signature = _digest(f"{order_id}|{payment_id}")

    assert razorpay.verify_payment_signature(
        order_id=order_id,
        payment_id=payment_id,
        signature=signature,
        key_secret=SECRET,
    )
    assert not razorpay.verify_payment_signature(
        order_id=order_id,
        payment_id="pay_Other",
        signature=signature,
        key_secret=SECRET,
    )
    assert not razorpay.verify_payment_signature(
        order_id=order_id,
        payment_id=payment_id,
        signature="deadbeef",
        key_secret=SECRET,
    )
    assert not razorpay.verify_payment_signature(
        order_id=order_id,
        payment_id=payment_id,
        signature=signature,
        key_secret=None,
    )


def test_subscription_signature_verifies_payment_then_subscription() -> None:
    subscription_id = "sub_Test123"
    payment_id = "pay_Test456"
    signature = _digest(f"{payment_id}|{subscription_id}")

    assert razorpay.verify_subscription_signature(
        subscription_id=subscription_id,
        payment_id=payment_id,
        signature=signature,
        key_secret=SECRET,
    )
    assert not razorpay.verify_subscription_signature(
        subscription_id="sub_Other",
        payment_id=payment_id,
        signature=signature,
        key_secret=SECRET,
    )
