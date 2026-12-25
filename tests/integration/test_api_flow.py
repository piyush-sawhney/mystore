"""End-to-end API smoke test against a live PostgreSQL + three app roles.

Skipped unless ``MYSTORE_INTEGRATION=1`` and all ``DATABASE_URL_*`` variables
are present. Creates only randomly named tenants, so it is safe to re-run.
"""

from __future__ import annotations

import uuid

import httpx
import pytest

from app.config import get_settings
from app.main import create_app

pytestmark = pytest.mark.integration


def _random_phone() -> str:
    return "+91" + str(uuid.uuid4().int)[:10].rjust(10, "7")


@pytest.mark.asyncio
async def test_owner_shop_flow_end_to_end() -> None:
    settings = get_settings()
    settings.app_env = "test"
    app = create_app(settings)

    async with app.router.lifespan_context(app):
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(
            transport=transport, base_url="http://test"
        ) as client:
            assert (await client.get("/healthz")).json() == {"status": "ok"}
            ready = await client.get("/readyz")
            assert ready.status_code == 200  # noqa: PLR2004
            assert ready.json()["database"] == "up"

            suffix = uuid.uuid4().hex[:10]
            email = f"owner-{suffix}@example.com"
            phone = _random_phone()
            register = await client.post(
                "/api/v1/auth/register",
                json={
                    "email": email,
                    "password": "S3cure-pass!",
                    "full_name": "Integration Owner",
                    "phone": phone,
                },
            )
            assert register.status_code == 201, register.text  # noqa: PLR2004
            tokens = register.json()
            assert tokens["token_type"] == "bearer"
            headers = {"Authorization": f"Bearer {tokens['access_token']}"}

            me = await client.get("/api/v1/auth/me", headers=headers)
            assert me.status_code == 200  # noqa: PLR2004
            assert me.json()["user"]["email"] == email

            slug = f"shop-{suffix}"
            onboard = await client.post(
                "/api/v1/merchants",
                headers=headers,
                json={
                    "display_name": "Integration Shop",
                    "whatsapp_number": phone,
                    "slug": slug,
                },
            )
            assert onboard.status_code == 201, onboard.text  # noqa: PLR2004
            merchant_id = onboard.json()["merchant_id"]

            activity_path = f"/api/v1/m/{merchant_id}/orders/activity"
            unauthorized_activity = await client.get(activity_path)
            assert unauthorized_activity.status_code == 401  # noqa: PLR2004

            activity = await client.get(
                activity_path, headers=headers
            )
            assert activity.status_code == 200, activity.text  # noqa: PLR2004
            assert activity.json() == {"latest_storefront_order_id": None}

            for path in (
                f"/api/v1/m/{merchant_id}/catalog/categories",
                f"/api/v1/m/{merchant_id}/catalog/items",
                f"/api/v1/m/{merchant_id}/tasks/today",
                f"/api/v1/m/{merchant_id}/money/cashflow",
                f"/api/v1/m/{merchant_id}/billing/subscription",
                "/api/v1/public/plans",
            ):
                response = await client.get(path, headers=headers)
                assert response.status_code == 200, (path, response.text)  # noqa: PLR2004

            today = await client.get(
                f"/api/v1/m/{merchant_id}/tasks/today", headers=headers
            )
            assert today.status_code == 200, today.text
            today_counts = today.json()["counts"]
            assert today_counts["orders_today"] == 0
            assert today_counts["orders_today_closed"] == 0
            assert today_counts["orders_today_sales_paise"] == 0

            closed = await client.get(
                f"/api/v1/m/{merchant_id}/orders",
                headers=headers,
                params={"order_status": "cancelled"},
            )
            assert closed.status_code == 200, closed.text
            assert closed.json()["items"] == []
            assert closed.json()["counts"]["cancelled"] == 0

            storefront = await client.get(f"/api/v1/public/s/{slug}")
            assert storefront.status_code == 200  # noqa: PLR2004
            assert storefront.json()["merchant"]["slug"] == slug

            admin = await client.get("/api/v1/admin/merchants", headers=headers)
            assert admin.status_code == 403  # noqa: PLR2004

            export = await client.get(
                f"/api/v1/m/{merchant_id}/billing/export", headers=headers
            )
            assert export.status_code == 200  # noqa: PLR2004
            assert export.headers["content-type"].startswith("application/zip")
            assert export.content[:2] == b"PK"

            og = await client.get(f"/{slug}")
            assert og.status_code == 200  # noqa: PLR2004
            assert og.headers["content-type"].startswith("text/html")
            assert "Integration Shop" in og.text


@pytest.mark.asyncio
async def test_duplicate_registration_is_a_problem_document() -> None:
    settings = get_settings()
    settings.app_env = "test"
    app = create_app(settings)

    async with app.router.lifespan_context(app):
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(
            transport=transport, base_url="http://test"
        ) as client:
            email = f"dup-{uuid.uuid4().hex[:10]}@example.com"
            payload = {
                "email": email,
                "password": "S3cure-pass!",
                "full_name": "Duplicate Owner",
                "phone": _random_phone(),
            }
            first = await client.post("/api/v1/auth/register", json=payload)
            assert first.status_code == 201, first.text  # noqa: PLR2004
            second = await client.post("/api/v1/auth/register", json=payload)
            assert second.status_code == 409  # noqa: PLR2004
            assert second.headers["content-type"].startswith("application/problem+json")
            assert second.json()["code"] == "EMAIL_IN_USE"
