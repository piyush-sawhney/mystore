"""Production sanity mode: strictly read-only checks after a deploy."""

from __future__ import annotations

import httpx
import pytest

from api_tests.client import ApiClient
from api_tests.config import Settings

pytestmark = pytest.mark.prod_sanity


def test_api_health(api: ApiClient) -> None:
    assert api.get("/healthz", expected=200).json() == {"status": "ok"}
    ready = api.get("/readyz", expected=200)
    assert ready.json()["database"] == "up"


def test_public_plans_are_served(api: ApiClient) -> None:
    plans = api.get("/api/v1/public/plans", expected=200).json()
    assert isinstance(plans, list)


def test_web_home_renders(settings: Settings) -> None:
    with httpx.Client(
        base_url=settings.web_base_url, timeout=settings.http_timeout_seconds
    ) as client:
        response = client.get("/")
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/html")


def test_canary_storefront_preview(api: ApiClient, settings: Settings) -> None:
    if not settings.canary_slug:
        pytest.skip("CANARY_SLUG not configured")
    response = api.get(f"/{settings.canary_slug}", expected=200)
    assert response.headers["content-type"].startswith("text/html")


def test_admin_is_read_only(api: ApiClient, settings: Settings) -> None:
    if not settings.admin_api_token:
        pytest.skip("ADMIN_API_TOKEN not configured")
    client = api.fork(settings.admin_api_token)
    try:
        client.get("/api/v1/admin/merchants", expected=200)
        client.get("/api/v1/admin/audit", expected=200)
    finally:
        client.close()
