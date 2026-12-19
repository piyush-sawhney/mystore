"""Option-level stock drives availability; option prices can replace the base.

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
async def test_option_only_pricing_and_stock_aggregate() -> None:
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
                    "email": f"variant-{suffix}@example.com",
                    "password": "S3cure-pass!",
                    "full_name": "Variant Owner",
                    "phone": phone,
                },
            )
            assert register.status_code == 201, register.text
            headers = {"Authorization": f"Bearer {register.json()['access_token']}"}
            slug = f"variant-{suffix}"
            onboard = await client.post(
                "/api/v1/merchants",
                headers=headers,
                json={
                    "display_name": "Variant Shop",
                    "whatsapp_number": phone,
                    "slug": slug,
                },
            )
            assert onboard.status_code == 201, onboard.text
            merchant_id = onboard.json()["merchant_id"]
            base = f"/api/v1/m/{merchant_id}/catalog"

            # No base price: the two options carry the prices.
            created = await client.post(
                f"{base}/items",
                headers=headers,
                json={
                    "name": "T-shirt",
                    "pricing_mode": "fixed",
                    "track_inventory": True,
                    "variant_options": [{"name": "Size", "values": ["S", "L"]}],
                    "variants": [
                        {"option1": "S", "price_paise": 5000, "stock_qty": 1},
                        {"option1": "L", "price_paise": 7000, "stock_qty": 0},
                    ],
                },
            )
            assert created.status_code == 201, created.text
            item = created.json()
            assert item["base_price_paise"] is None
            # The DB trigger clears simple stock once options exist.
            assert item["stock_qty"] is None

            listing = await client.get(f"{base}/items", headers=headers)
            row = next(row for row in listing.json()["items"] if row["id"] == item["id"])
            assert row["variant_count"] == 2
            assert row["variant_in_stock"] == 1
            assert row["min_variant_price_paise"] == 5000

            async def public_item() -> dict:
                page = await client.get(f"/api/v1/public/s/{slug}")
                assert page.status_code == 200, page.text
                return next(entry for entry in page.json()["items"] if entry["id"] == item["id"])

            entry = await public_item()
            badges = {
                variant["option1"]: variant["availability_badge"]
                for variant in entry["variants"]
            }
            assert badges == {"S": "available", "L": "out_of_stock"}
            # One option is sold out -> the item is at least low stock.
            assert entry["availability_badge"] == "low_stock"

            # Everything sold out -> the item itself is out of stock.
            emptied = await client.patch(
                f"{base}/items/{item['id']}",
                headers=headers,
                json={
                    "variants": [
                        {"option1": "S", "price_paise": 5000, "stock_qty": 0},
                        {"option1": "L", "price_paise": 7000, "stock_qty": 0},
                    ]
                },
            )
            assert emptied.status_code == 200, emptied.text
            assert (await public_item())["availability_badge"] == "out_of_stock"

            # The manual flag overrides option stock.
            manual = await client.patch(
                f"{base}/items/{item['id']}",
                headers=headers,
                json={"is_out_of_stock": True},
            )
            assert manual.status_code == 200, manual.text
            assert (await public_item())["availability_badge"] == "out_of_stock"
