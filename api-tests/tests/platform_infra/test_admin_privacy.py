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

ADMIN_READ_PATHS = (
    "/api/v1/admin/merchants",
    "/api/v1/admin/audit",
    "/api/v1/admin/platform-stats",
    "/api/v1/admin/daily-series?days=14",
    "/api/v1/admin/growth-metrics",
    "/api/v1/admin/admins",
    "/api/v1/admin/plans",
    "/api/v1/admin/controls",
    "/api/v1/admin/items",
    "/api/v1/admin/reports/shops",
    "/api/v1/admin/reports/items",
    "/api/v1/admin/security/overview",
    "/api/v1/admin/security/auth-events",
)


def _walk_keys(node: object, path: str = "$") -> None:
    if isinstance(node, dict):
        for key, value in node.items():
            assert key not in END_CUSTOMER_PII_KEYS, f"end-customer PII key {key!r} at {path}"
            _walk_keys(value, f"{path}.{key}")
    elif isinstance(node, list):
        for index, value in enumerate(node):
            _walk_keys(value, f"{path}[{index}]")


def test_admin_requires_authentication(api: ApiClient) -> None:
    for path in ADMIN_READ_PATHS:
        assert problem(api.get(path, expected=401)).status == 401


def test_admin_rejects_a_regular_merchant(owner: Account) -> None:
    for path in ADMIN_READ_PATHS:
        response = owner.client.get(path, expected=403)
        assert problem(response).code == "ADMIN_FORBIDDEN"
        payload = response.json()
        assert set(payload) <= {"type", "title", "status", "detail", "instance", "code"}
        assert "items" not in payload
        assert not END_CUSTOMER_PII_KEYS & payload.keys()


def test_admin_reads_expose_no_end_customer_pii(
    api: ApiClient, settings: Settings
) -> None:
    if not settings.admin_api_token:
        pytest.skip("ADMIN_API_TOKEN not configured")
    client = api.fork(settings.admin_api_token)
    try:
        for path in ADMIN_READ_PATHS:
            _walk_keys(client.get(path, expected=200).json())
        merchants = client.get("/api/v1/admin/merchants", expected=200).json()
        if merchants.get("items"):
            merchant_id = merchants["items"][0]["id"]
            _walk_keys(
                client.get(f"/api/v1/admin/merchants/{merchant_id}", expected=200).json()
            )
    finally:
        client.close()
