"""Sold-out items: shown by default, hidden only when the merchant opts out.

Runs only with ``MYSTORE_INTEGRATION=1`` and the three ``DATABASE_URL_*`` DSNs.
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
async def test_out_of_stock_item_can_be_shown_or_hidden() -> None:
    settings = get_settings()
    settings.app_env = "test"
    app = create_app(settings)

    async with app.router.lifespan_context(app):
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            suffix = uuid.uuid4().hex[:10]
            phone = _random_phone()
            register = await client.post(
                "/api/v1/auth/register",
                json={
                    "email": f"soldout-{suffix}@example.com",
                    "password": "S3cure-pass!",
                    "full_name": "Sold Out Owner",
                    "phone": phone,
                },
            )
            assert register.status_code == 201, register.text
            headers = {"Authorization": f"Bearer {register.json()['access_token']}"}
            slug = f"soldout-{suffix}"
            onboard = await client.post(
                "/api/v1/merchants",
                headers=headers,
                json={
                    "display_name": "Sold Out Shop",
                    "whatsapp_number": phone,
                    "slug": slug,
                },
            )
            assert onboard.status_code == 201, onboard.text
            merchant_id = onboard.json()["merchant_id"]
            base = f"/api/v1/m/{merchant_id}/catalog"

            created = await client.post(
                f"{base}/items",
                headers=headers,
                json={
                    "name": "Limited Cake",
                    "pricing_mode": "fixed",
                    "base_price_paise": 5000,
                    "track_inventory": True,
                    "stock_qty": 1,
                },
            )
            assert created.status_code == 201, created.text
            item = created.json()
            item_id = item["id"]
            item_slug = item["slug"]

            async def public_names() -> list[str]:
                response = await client.get(f"/api/v1/public/s/{slug}")
                assert response.status_code == 200, response.text
                return [row["name"] for row in response.json()["items"]]

            # In stock: listed.
            assert "Limited Cake" in await public_names()

            # Sold out, default choice: still listed with the badge.
            sold_out = await client.patch(
                f"{base}/items/{item_id}", headers=headers, json={"is_out_of_stock": True}
            )
            assert sold_out.status_code == 200, sold_out.text
            assert "Limited Cake" in await public_names()

            # Opt out: hidden from the shop and its item page.
            hidden = await client.patch(
                f"{base}/items/{item_id}",
                headers=headers,
                json={"show_when_out_of_stock": False},
            )
            assert hidden.status_code == 200, hidden.text
            assert "Limited Cake" not in await public_names()
            page = await client.get(f"/api/v1/public/s/{slug}/items/{item_slug}")
            assert page.status_code == 404, page.text

            # Back in stock: reappears even with the hide preference.
            back = await client.patch(
                f"{base}/items/{item_id}",
                headers=headers,
                json={"is_out_of_stock": False},
            )
            assert back.status_code == 200, back.text
            assert "Limited Cake" in await public_names()
