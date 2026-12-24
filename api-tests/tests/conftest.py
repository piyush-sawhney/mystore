"""Session fixtures: isolated synthetic merchants + guaranteed cleanup."""

from __future__ import annotations

import os
import uuid

import pytest

from api_tests.accounts import PASSWORD, Account, unique_phone, unique_slug
from api_tests.cleanup import CleanupRegistry
from api_tests.client import ApiClient
from api_tests.config import Settings, get_settings
from api_tests.contracts import (
    InviteCreated,
    ItemOut,
    MerchantOnboarding,
    TokenResponse,
    parse,
)


def _settle_checkout(
    api: ApiClient,
    settings: Settings,
    checkout: dict,
    *,
    billing_client: ApiClient,
    merchant_id: str,
) -> None:
    """Deliver a capture webhook for a locally created checkout."""
    import hashlib
    import hmac
    import json

    payment_path = (
        f"/api/v1/m/{merchant_id}/billing/payments/{checkout['payment_id']}"
    )
    billing_client.wait_for_status("GET", payment_path, 200)

    payload = {
        "event": "payment.captured",
        "payload": {
            "payment": {
                "entity": {
                    "id": f"pay_{uuid.uuid4().hex[:14]}",
                    "order_id": checkout["razorpay_order_id"],
                    "amount": checkout["amount_paise"],
                    "method": "upi",
                    "notes": {"billing_payment_id": checkout["payment_id"]},
                }
            }
        },
    }
    body = json.dumps(payload).encode()
    headers = {"x-razorpay-event-id": f"evt-{uuid.uuid4().hex}"}
    if settings.webhook_test_secret:
        headers["x-razorpay-signature"] = hmac.new(
            settings.webhook_test_secret.encode(), body, hashlib.sha256
        ).hexdigest()
    settlement = api.post(
        "/api/v1/webhooks/razorpay", content=body, headers=headers, expected=200
    ).json()
    if settlement.get("status") != "processed":
        raise AssertionError(f"Checkout webhook did not settle the invoice: {settlement!r}")

    payment = billing_client.wait_for_status("GET", payment_path, 200).json()
    if payment["status"] != "paid":
        raise AssertionError(f"Checkout invoice was not paid after settlement: {payment!r}")


def pytest_collection_modifyitems(config: pytest.Config, items: list[pytest.Item]) -> None:
    """TEST_ENV=prod runs only read-only sanity checks; every other env skips them."""
    is_prod = get_settings().is_prod
    for item in items:
        is_sanity = "prod_sanity" in item.keywords
        if is_prod and not is_sanity:
            item.add_marker(pytest.mark.skip(reason="TEST_ENV=prod runs read-only sanity checks only"))
        elif not is_prod and is_sanity:
            item.add_marker(pytest.mark.skip(reason="prod sanity checks require TEST_ENV=prod"))


@pytest.fixture(scope="session")
def settings() -> Settings:
    return get_settings()


@pytest.fixture(scope="session")
def run_id() -> str:
    worker = os.environ.get("PYTEST_XDIST_WORKER", "gw0")
    return f"{worker}-{uuid.uuid4().hex[:10]}"


@pytest.fixture(scope="session")
def api(settings: Settings, run_id: str):
    client = ApiClient(settings, run_id=run_id)
    yield client
    client.close()


@pytest.fixture
def cleanup() -> CleanupRegistry:
    registry = CleanupRegistry()
    yield registry
    registry.run()


@pytest.fixture
def make_account(api: ApiClient, run_id: str, cleanup: CleanupRegistry):
    def _make(label: str = "owner") -> Account:
        suffix = uuid.uuid4().hex[:8]
        email = f"{label}-{run_id}-{suffix}@example.com"
        response = api.post(
            "/api/v1/auth/register",
            json={
                "email": email,
                "password": PASSWORD,
                "full_name": f"{label.title()} {suffix}",
                "phone": unique_phone(),
            },
            expected=201,
        )
        tokens = parse(TokenResponse, response)
        client = api.fork(tokens.access_token)
        cleanup.add(client.close)
        cleanup.add(client.post, "/api/v1/auth/logout", expected={200, 401})
        return Account(
            user_id=tokens.user.id,
            email=email,
            password=PASSWORD,
            tokens=tokens,
            client=client,
        )

    return _make


@pytest.fixture
def owner(make_account, api: ApiClient, settings: Settings):
    account = make_account("owner")
    slug = unique_slug()
    response = account.client.post(
        "/api/v1/merchants",
        json={
            "display_name": "Sharma Kirana",
            "whatsapp_number": unique_phone(),
            "slug": slug,
        },
        expected=201,
    )
    merchant = parse(MerchantOnboarding, response)
    account.merchant_id = merchant.merchant_id
    account.slug = merchant.slug
    account.display_name = merchant.display_name
    # Three extra seats let team/RBAC tests exercise invites under the 3-knob
    # model (the trial includes the owner seat only).
    checkout = account.client.post(
        f"/api/v1/m/{account.merchant_id}/billing/checkout",
        json={
            "plan_code": "base_qtr_v1",
            "billing_interval": "quarterly",
            "payment_purpose": "extra_seat_topup",
            "extra_seats_delta": 3,
        },
        expected=200,
    ).json()
    _settle_checkout(
        api,
        settings,
        checkout,
        billing_client=account.client,
        merchant_id=account.merchant_id,
    )
    subscription = account.client.get(
        f"/api/v1/m/{account.merchant_id}/billing/subscription", expected=200
    ).json()
    max_active_seats = subscription["entitlements"]["max_active_seats"]
    if max_active_seats < 4:
        raise AssertionError(
            "The API-test owner fixture requires four active seats after its top-up; "
            f"the server reported {max_active_seats}."
        )
    return account


@pytest.fixture
def create_item(owner: Account, cleanup: CleanupRegistry):
    def _create(**overrides: object) -> dict:
        payload: dict[str, object] = {
            "name": f"Item {uuid.uuid4().hex[:8]}",
            "base_price_paise": 10000,
            "visibility": "public",
        }
        payload.update(overrides)
        response = owner.client.post(
            f"/api/v1/m/{owner.merchant_id}/catalog/items", json=payload, expected=201
        )
        item = parse(ItemOut, response)
        cleanup.add(
            owner.client.delete,
            f"/api/v1/m/{owner.merchant_id}/catalog/items/{item.id}",
            expected={200, 404},
        )
        return response.json()

    return _create


@pytest.fixture
def create_customer(owner: Account, cleanup: CleanupRegistry):
    def _create(**overrides: object) -> dict:
        payload: dict[str, object] = {
            "name": f"Customer {uuid.uuid4().hex[:6]}",
            "phone": unique_phone(),
        }
        payload.update(overrides)
        response = owner.client.post(
            f"/api/v1/m/{owner.merchant_id}/customers", json=payload, expected=201
        )
        customer_id = response.json()["id"]
        cleanup.add(
            owner.client.delete,
            f"/api/v1/m/{owner.merchant_id}/customers/{customer_id}",
            expected={200, 404},
        )
        return response.json()

    return _create


@pytest.fixture
def join_member(owner: Account, make_account, cleanup: CleanupRegistry):
    def _join(role: str = "staff", *, restricted_email: str | None = None) -> Account:
        invite_response = owner.client.post(
            f"/api/v1/m/{owner.merchant_id}/team/invites",
            json={
                "role": role,
                "invitee_label": f"Test {role}",
                "restricted_email": restricted_email,
            },
            expected=201,
        )
        invite = parse(InviteCreated, invite_response)
        account = make_account(role)
        accept = account.client.post(
            f"/api/v1/invites/{invite.raw_token}/accept", expected=200
        )
        assert accept.json()["merchant_id"] == owner.merchant_id
        cleanup.add(
            owner.client.delete,
            f"/api/v1/m/{owner.merchant_id}/team/members/{account.user_id}",
            expected={200, 404},
        )
        return account

    return _join


@pytest.fixture
def staff(join_member) -> Account:
    return join_member("staff")


@pytest.fixture
def manager(join_member) -> Account:
    return join_member("manager")
