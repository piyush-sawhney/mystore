"""SaaS billing surface: plans, checkout, webhook signature/replay, ZIP export."""

from __future__ import annotations

import hashlib
import hmac
import io
import json
import uuid
import zipfile

import pytest

from api_tests.accounts import Account
from api_tests.client import ApiClient
from api_tests.config import Settings
from api_tests.contracts import CheckoutResponse, SubscriptionOverview, parse, problem


def test_public_plans_and_subscription_overview(api: ApiClient, owner: Account) -> None:
    plans = api.get("/api/v1/public/plans", expected=200).json()
    assert plans
    codes = {(plan["plan_code"], plan["billing_interval"]) for plan in plans}
    assert ("solo", "quarterly") in codes
    assert ("shop_pro", "yearly") in codes

    overview = parse(
        SubscriptionOverview,
        owner.client.get(
            f"/api/v1/m/{owner.merchant_id}/billing/subscription", expected=200
        ),
    )
    entitlements = overview.entitlements
    assert entitlements["effective_plan"] == "trial_90d"
    assert entitlements["max_active_seats"] >= 1
    assert entitlements["limits"]["money_tasks"] is True


def test_checkout_creates_a_payable_local_order(owner: Account) -> None:
    checkout = parse(
        CheckoutResponse,
        owner.client.post(
            f"/api/v1/m/{owner.merchant_id}/billing/checkout",
            json={"plan_code": "solo", "billing_interval": "quarterly"},
            expected=200,
        ),
    )
    assert checkout.amount_paise > 0
    assert (
        checkout.taxable_amount_paise
        + checkout.cgst_paise
        + checkout.sgst_paise
        + checkout.igst_paise
        == checkout.amount_paise
    )

    payments = owner.client.get(
        f"/api/v1/m/{owner.merchant_id}/billing/payments", expected=200
    ).json()
    row = next(payment for payment in payments["items"] if payment["id"] == checkout.payment_id)
    assert row["status"] == "created"
    assert row["razorpay_order_id"] == checkout.razorpay_order_id

    detail = owner.client.get(
        f"/api/v1/m/{owner.merchant_id}/billing/payments/{checkout.payment_id}",
        expected=200,
    ).json()
    assert detail["payment_purpose"] == "plan_upgrade"


def test_razorpay_webhook_signature_and_event_replay(
    api: ApiClient, settings: Settings
) -> None:
    if not settings.webhook_test_secret:
        pytest.skip("WEBHOOK_TEST_SECRET not set for this environment")

    body = json.dumps({"event": "payment.captured", "payload": {}}).encode()
    bad = api.post(
        "/api/v1/webhooks/razorpay",
        content=body,
        headers={
            "x-razorpay-signature": "deadbeef",
            "x-razorpay-event-id": f"evt-{uuid.uuid4().hex}",
        },
        expected=401,
    )
    assert problem(bad).code == "WEBHOOK_SIGNATURE_INVALID"

    signature = hmac.new(
        settings.webhook_test_secret.encode(), body, hashlib.sha256
    ).hexdigest()
    missing_event = api.post(
        "/api/v1/webhooks/razorpay",
        content=body,
        headers={"x-razorpay-signature": signature},
        expected=400,
    )
    assert problem(missing_event).code == "WEBHOOK_EVENT_ID_MISSING"

    event_id = f"evt-{uuid.uuid4().hex}"
    headers = {"x-razorpay-signature": signature, "x-razorpay-event-id": event_id}
    first = api.post("/api/v1/webhooks/razorpay", content=body, headers=headers, expected=200)
    assert first.json()["status"] in {"ignored", "processed", "failed"}
    replay = api.post("/api/v1/webhooks/razorpay", content=body, headers=headers, expected=200)
    assert replay.json()["status"] == "duplicate"


def test_one_tap_zip_export_has_all_datasets(owner: Account) -> None:
    response = owner.client.get(
        f"/api/v1/m/{owner.merchant_id}/billing/export", expected=200
    )
    assert response.headers["content-type"].startswith("application/zip")
    assert response.content[:2] == b"PK"

    with zipfile.ZipFile(io.BytesIO(response.content)) as archive:
        names = set(archive.namelist())
        assert {
            "customers.csv",
            "khata.csv",
            "items.csv",
            "orders.csv",
            "payments.csv",
            "money.csv",
            "tasks.csv",
            "README.txt",
        } <= names
        readme = archive.read("README.txt").decode()
        assert owner.slug in readme
