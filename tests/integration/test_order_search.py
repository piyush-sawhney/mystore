"""Workspace order search (``q``) matches item names and invoice numbers.

The Orders page search box promises "name, phone, bill no, item"; since the
list is server-paginated the match has to happen in SQL, not in the browser.
Runs only with MYSTORE_INTEGRATION=1 (see tests/conftest.py).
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
async def test_order_search_matches_item_invoice_and_escapes_wildcards() -> None:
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
                    "email": f"order-search-{suffix}@example.com",
                    "password": "S3cure-pass!",
                    "full_name": "Order Search Owner",
                    "phone": phone,
                },
            )
            assert register.status_code == 201, register.text
            headers = {"Authorization": f"Bearer {register.json()['access_token']}"}

            onboard = await client.post(
                "/api/v1/merchants",
                headers=headers,
                json={
                    "display_name": "Order Search Shop",
                    "whatsapp_number": phone,
                    "slug": f"order-search-{suffix}",
                },
            )
            assert onboard.status_code == 201, onboard.text
            merchant_id = onboard.json()["merchant_id"]
            base = f"/api/v1/m/{merchant_id}"

            item_name = f"SearchableItem{suffix}"
            item = await client.post(
                f"{base}/catalog/items",
                headers=headers,
                json={"name": item_name, "pricing_mode": "fixed", "base_price_paise": 5000},
            )
            assert item.status_code == 201, item.text
            item_id = item.json()["id"]

            order = await client.post(
                f"{base}/orders",
                headers=headers,
                json={
                    "buyer_name": "Search Buyer",
                    "lines": [{"catalog_item_id": item_id, "qty": 1}],
                },
            )
            assert order.status_code == 201, order.text
            order_id = order.json()["id"]

            completed = await client.post(
                f"{base}/orders/{order_id}/actions/complete", headers=headers, json={}
            )
            assert completed.status_code == 200, completed.text
            invoiced = await client.post(f"{base}/orders/{order_id}/invoice", headers=headers, json={})
            assert invoiced.status_code == 200, invoiced.text
            invoice_number = invoiced.json()["invoice_number"]
            assert invoice_number

            async def search_ids(q: str) -> set[str]:
                listing = await client.get(f"{base}/orders", headers=headers, params={"q": q})
                assert listing.status_code == 200, listing.text
                return {row["id"] for row in listing.json()["items"]}

            # Item-name search (the new capability), case-insensitive partially.
            assert order_id in await search_ids(item_name.lower()[:12])
            # Invoice-number search.
            assert order_id in await search_ids(invoice_number)
            # A non-matching term finds nothing for this merchant.
            assert order_id not in await search_ids(f"no-such-thing-{suffix}")
            # LIKE wildcards in the term are literal, not "match everything".
            assert order_id not in await search_ids("%")
            assert order_id not in await search_ids("_")
