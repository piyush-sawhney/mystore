"""SaaS billing surface: plans, checkout, webhook signature/replay, ZIP export."""

from __future__ import annotations

import hashlib
import hmac
import io
import json
import uuid
import zipfile
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import pytest

from api_tests.accounts import Account
from api_tests.client import ApiClient
from api_tests.config import Settings
from api_tests.contracts import CheckoutResponse, SubscriptionOverview, parse, problem


def test_public_plans_and_subscription_overview(api: ApiClient, owner: Account) -> None:
    plans = api.get("/api/v1/public/plans", expected=200).json()
    assert plans
    codes = {(plan["plan_code"], plan["billing_interval"]) for plan in plans}
    assert ("base_qtr_v1", "quarterly") in codes
    assert ("base_yr_v1", "yearly") in codes

    overview = parse(
        SubscriptionOverview,
        owner.client.get(
            f"/api/v1/m/{owner.merchant_id}/billing/subscription", expected=200
        ),
    )
    entitlements = overview.entitlements
    assert entitlements["effective_plan"] == "trial_90_plus_90"
    assert entitlements["max_active_seats"] >= 1
    assert entitlements["limits"]["money_tasks"] is True


def test_checkout_creates_a_payable_local_order(owner: Account) -> None:
    checkout = parse(
        CheckoutResponse,
        owner.client.post(
            f"/api/v1/m/{owner.merchant_id}/billing/checkout",
            json={"plan_code": "base_qtr_v1", "billing_interval": "quarterly"},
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
    assert row["status"] == "pending"
    assert row["razorpay_order_id"] == checkout.razorpay_order_id

    detail = owner.client.get(
        f"/api/v1/m/{owner.merchant_id}/billing/payments/{checkout.payment_id}",
        expected=200,
    ).json()
    assert detail["payment_purpose"] == "plan_upgrade"


def test_autopay_is_disabled_for_one_time_billing(owner: Account) -> None:
    response = owner.client.post(
        f"/api/v1/m/{owner.merchant_id}/billing/autopay", expected=404
    )
    assert problem(response).code == "AUTOPAY_DISABLED"

    cancel = owner.client.delete(
        f"/api/v1/m/{owner.merchant_id}/billing/autopay", expected=404
    )
    assert problem(cancel).code == "AUTOPAY_DISABLED"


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


def test_signed_capture_settles_checkout_and_plan(
    owner: Account, api: ApiClient, settings: Settings
) -> None:
    if not settings.webhook_test_secret:
        pytest.skip("WEBHOOK_TEST_SECRET not set for this environment")

    checkout = parse(
        CheckoutResponse,
        owner.client.post(
            f"/api/v1/m/{owner.merchant_id}/billing/checkout",
            json={"plan_code": "base_qtr_v1", "billing_interval": "quarterly"},
            expected=200,
        ),
    )
    payment_id = f"pay_{uuid.uuid4().hex[:14]}"
    payload = {
        "event": "payment.captured",
        "payload": {
            "payment": {
                "entity": {
                    "id": payment_id,
                    "order_id": checkout.razorpay_order_id,
                    "amount": checkout.amount_paise,
                    "method": "upi",
                    "notes": {"billing_payment_id": checkout.payment_id},
                }
            }
        },
    }
    body = json.dumps(payload).encode()
    signature = hmac.new(
        settings.webhook_test_secret.encode(), body, hashlib.sha256
    ).hexdigest()
    response = api.post(
        "/api/v1/webhooks/razorpay",
        content=body,
        headers={
            "x-razorpay-signature": signature,
            "x-razorpay-event-id": f"evt-{uuid.uuid4().hex}",
        },
        expected=200,
    )
    assert response.json()["status"] == "processed"

    detail = owner.client.get(
        f"/api/v1/m/{owner.merchant_id}/billing/payments/{checkout.payment_id}",
        expected=200,
    ).json()
    assert detail["status"] == "paid"
    assert detail["razorpay_payment_id"] == payment_id

    overview = owner.client.get(
        f"/api/v1/m/{owner.merchant_id}/billing/subscription", expected=200
    ).json()
    assert overview["entitlements"]["effective_plan"] == "base"
    first_period_end = overview["subscription"]["current_period_end"]

    # A second event for the same payment (new event id) must not extend again.
    replay_payload = dict(payload)
    replay_payload["event"] = "order.paid"
    replay_body = json.dumps(replay_payload).encode()
    replay_signature = hmac.new(
        settings.webhook_test_secret.encode(), replay_body, hashlib.sha256
    ).hexdigest()
    api.post(
        "/api/v1/webhooks/razorpay",
        content=replay_body,
        headers={
            "x-razorpay-signature": replay_signature,
            "x-razorpay-event-id": f"evt-{uuid.uuid4().hex}",
        },
        expected=200,
    )
    after = owner.client.get(
        f"/api/v1/m/{owner.merchant_id}/billing/subscription", expected=200
    ).json()
    assert after["subscription"]["current_period_end"] == first_period_end


def test_tenth_accepted_order_unlocks_bonus_trial(owner: Account, create_item) -> None:
    before = owner.client.get(
        f"/api/v1/m/{owner.merchant_id}/billing/subscription", expected=200
    ).json()["subscription"]["trial_ends_at"]

    item = create_item(name="Bonus Item", base_price_paise=1000)
    for _ in range(10):
        owner.client.post(
            f"/api/v1/m/{owner.merchant_id}/orders",
            json={"lines": [{"catalog_item_id": item["id"], "qty": 1}]},
            expected=201,
        )

    after = owner.client.get(
        f"/api/v1/m/{owner.merchant_id}/billing/subscription", expected=200
    ).json()["subscription"]["trial_ends_at"]
    assert after > before




def test_account_deletion_request_and_cancel(owner: Account) -> None:
    requested = owner.client.post(
        f"/api/v1/m/{owner.merchant_id}/account/deletion", expected=200
    ).json()
    assert requested["deletion_scheduled_for"]

    overview = owner.client.get(
        f"/api/v1/m/{owner.merchant_id}/billing/subscription", expected=200
    ).json()
    assert overview["deletion_scheduled_for"]

    owner.client.delete(
        f"/api/v1/m/{owner.merchant_id}/account/deletion", expected=200
    )
    after = owner.client.get(
        f"/api/v1/m/{owner.merchant_id}/billing/subscription", expected=200
    ).json()
    assert after["deletion_scheduled_for"] is None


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
            "order_items.csv",
            "payments.csv",
            "money.csv",
            "tasks.csv",
            "appointments.csv",
            "README.txt",
        } <= names
        readme = archive.read("README.txt").decode()
        assert owner.slug in readme
        assert "Period: all time" in readme


def test_zip_export_filters_by_period(owner: Account, create_item) -> None:
    item = create_item(name="Period Export Item", base_price_paise=1000)
    order = owner.client.post(
        f"/api/v1/m/{owner.merchant_id}/orders",
        json={"lines": [{"catalog_item_id": item["id"], "qty": 1}]},
        expected=201,
    ).json()
    # A write returns before its transaction commits; wait for the order.
    owner.client.wait_for_status(
        "GET", f"/api/v1/m/{owner.merchant_id}/orders/{order['id']}", 200
    )
    order_number = order["order_number"]
    shop_today = datetime.now(ZoneInfo("Asia/Kolkata")).date()

    today_export = owner.client.get(
        f"/api/v1/m/{owner.merchant_id}/billing/export",
        params={
            "date_from": shop_today.isoformat(),
            "date_to": shop_today.isoformat(),
        },
        expected=200,
    )
    with zipfile.ZipFile(io.BytesIO(today_export.content)) as archive:
        assert order_number in archive.read("orders.csv").decode()
        assert order_number in archive.read("order_items.csv").decode()
        readme = archive.read("README.txt").decode()
        assert f"Period: {shop_today.isoformat()} to {shop_today.isoformat()}" in readme

    past_day = shop_today - timedelta(days=30)
    past_export = owner.client.get(
        f"/api/v1/m/{owner.merchant_id}/billing/export",
        params={
            "date_from": past_day.isoformat(),
            "date_to": past_day.isoformat(),
        },
        expected=200,
    )
    with zipfile.ZipFile(io.BytesIO(past_export.content)) as archive:
        assert order_number not in archive.read("orders.csv").decode()
        assert order_number not in archive.read("order_items.csv").decode()
        # Master data stays complete outside the period.
        assert "Period Export Item" in archive.read("items.csv").decode()

    invalid = owner.client.get(
        f"/api/v1/m/{owner.merchant_id}/billing/export",
        params={
            "date_from": shop_today.isoformat(),
            "date_to": past_day.isoformat(),
        },
        expected=422,
    )
    assert problem(invalid).code == "INVALID_DATE_RANGE"
