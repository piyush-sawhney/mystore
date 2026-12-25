"""One shop toggle: is_live open/closed.

Closed shops stay browsable (the public catalog still serves, flagged
is_live=false so the page shows its closed notice) but refuse new orders at
submission; reopening accepts orders again. Runs only with
MYSTORE_INTEGRATION=1 (see tests/conftest.py).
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
async def test_closed_shop_is_browsable_but_refuses_orders() -> None:
    settings = get_settings()
    settings.app_env = "test"
    app = create_app(settings)

    async with app.router.lifespan_context(app):
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(
            transport=transport, base_url="http://test"
        ) as client:
            suffix = uuid.uuid4().hex[:10]
            phone = _random_phone()
            register = await client.post(
                "/api/v1/auth/register",
                json={
                    "email": f"shop-status-{suffix}@example.com",
                    "password": "S3cure-pass!",
                    "full_name": "Shop Status Owner",
                    "phone": phone,
                },
            )
            assert register.status_code == 201, register.text
            headers = {"Authorization": f"Bearer {register.json()['access_token']}"}

            slug = f"shop-status-{suffix}"
            onboard = await client.post(
                "/api/v1/merchants",
                headers=headers,
                json={
                    "display_name": "Shop Status Shop",
                    "whatsapp_number": phone,
                    "slug": slug,
                },
            )
            assert onboard.status_code == 201, onboard.text
            merchant_id = onboard.json()["merchant_id"]
            base = f"/api/v1/m/{merchant_id}"

            item = await client.post(
                f"{base}/catalog/items",
                headers=headers,
                json={
                    "name": "Status Item",
                    "pricing_mode": "fixed",
                    "base_price_paise": 5000,
                },
            )
            assert item.status_code == 201, item.text
            item_id = item.json()["id"]

            def public_order() -> dict:
                return {
                    "buyer_name": "Status Buyer",
                    "buyer_phone": "+919888777666",
                    "lines": [{"item_id": item_id, "qty": 1}],
                }

            closed = await client.patch(
                f"{base}/settings",
                headers=headers,
                json={"storefront": {"is_live": False}},
            )
            assert closed.status_code == 200, closed.text

            # Browsable while closed, and the payload says so.
            catalog = await client.get(f"/api/v1/public/s/{slug}")
            assert catalog.status_code == 200, catalog.text
            assert catalog.json()["storefront"]["is_live"] is False
            assert "accepting_orders" not in catalog.json()["storefront"]

            refused = await client.post(
                f"/api/v1/public/s/{slug}/orders", json=public_order()
            )
            assert refused.status_code == 409, refused.text
            assert refused.json()["code"] == "STORE_NOT_ACCEPTING"

            reopened = await client.patch(
                f"{base}/settings",
                headers=headers,
                json={"storefront": {"is_live": True}},
            )
            assert reopened.status_code == 200, reopened.text

            accepted = await client.post(
                f"/api/v1/public/s/{slug}/orders", json=public_order()
            )
            assert accepted.status_code == 201, accepted.text
