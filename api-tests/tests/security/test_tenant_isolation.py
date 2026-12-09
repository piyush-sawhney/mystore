"""Merchant A vs Merchant B isolation across every workspace surface."""

from __future__ import annotations

import pytest

from api_tests.accounts import Account, unique_phone, unique_slug
from api_tests.contracts import MerchantOnboarding, parse, problem

WORKSPACE_PATHS = (
    "/settings",
    "/team",
    "/catalog/items",
    "/catalog/categories",
    "/customers",
    "/khata/summary",
    "/orders",
    "/money/cashflow",
    "/money/entries",
    "/tasks",
    "/billing/subscription",
)


@pytest.fixture
def other_owner(make_account) -> Account:
    account = make_account("intruder")
    merchant = parse(
        MerchantOnboarding,
        account.client.post(
            "/api/v1/merchants",
            json={
                "display_name": "Intruder Shop",
                "whatsapp_number": unique_phone(),
                "slug": unique_slug("intruder"),
            },
            expected=201,
        ),
    )
    account.merchant_id = merchant.merchant_id
    account.slug = merchant.slug
    account.display_name = merchant.display_name
    return account


def test_cross_tenant_workspace_access_is_denied(owner: Account, other_owner: Account) -> None:
    for suffix in WORKSPACE_PATHS:
        response = other_owner.client.get(
            f"/api/v1/m/{owner.merchant_id}{suffix}", expected={403, 404}
        )
        payload = problem(response)
        assert payload.code in {"WORKSPACE_FORBIDDEN", "MERCHANT_NOT_FOUND"}
        assert owner.display_name not in response.text
        assert owner.slug not in response.text


def test_resource_ids_do_not_cross_tenants(
    owner: Account, other_owner: Account, create_customer
) -> None:
    secret = create_customer(name="Secret Customer")

    # Same token, foreign merchant path: denied before any row lookup.
    other_owner.client.get(
        f"/api/v1/m/{owner.merchant_id}/customers/{secret['id']}", expected={403, 404}
    )

    # Own merchant path with a foreign row id: RLS hides the row as a 404.
    hidden = other_owner.client.get(
        f"/api/v1/m/{other_owner.merchant_id}/customers/{secret['id']}", expected=404
    )
    assert problem(hidden).code == "CUSTOMER_NOT_FOUND"

    # And the other tenant's list never contains the secret customer.
    listing = other_owner.client.get(
        f"/api/v1/m/{other_owner.merchant_id}/customers", expected=200
    ).json()
    assert secret["name"] not in {row["name"] for row in listing["items"]}
