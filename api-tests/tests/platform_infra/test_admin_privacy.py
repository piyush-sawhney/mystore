"""Founder admin surface: merchant isolation and zero end-customer PII."""

from __future__ import annotations

import pytest

from api_tests.accounts import Account
from api_tests.client import ApiClient
from api_tests.config import Settings
from api_tests.contracts import problem

END_CUSTOMER_PII_KEYS = {
    "buyer_email",
    "buyer_phone",
    "customer_email",
    "customer_phone",
    "customer_primary_phone",
}


def _walk_keys(node: object, path: str = "$") -> None:
    if isinstance(node, dict):
        for key, value in node.items():
            assert key not in END_CUSTOMER_PII_KEYS, f"end-customer PII key {key!r} at {path}"
            _walk_keys(value, f"{path}.{key}")
    elif isinstance(node, list):
        for index, value in enumerate(node):
            _walk_keys(value, f"{path}[{index}]")


def test_admin_requires_authentication(api: ApiClient) -> None:
    assert problem(api.get("/api/v1/admin/merchants", expected=401)).status == 401


def test_admin_rejects_a_regular_merchant(owner: Account) -> None:
    for path in ("/api/v1/admin/merchants", "/api/v1/admin/audit"):
        response = owner.client.get(path, expected=403)
        assert problem(response).code == "ADMIN_FORBIDDEN"
        assert "items" not in response.text


def test_admin_reads_expose_no_end_customer_pii(
    api: ApiClient, settings: Settings
) -> None:
    if not settings.admin_api_token:
        pytest.skip("ADMIN_API_TOKEN not configured")
    client = api.fork(settings.admin_api_token)
    try:
        merchants = client.get("/api/v1/admin/merchants", expected=200).json()
        _walk_keys(merchants)
        audit = client.get("/api/v1/admin/audit", expected=200).json()
        _walk_keys(audit)
    finally:
        client.close()
