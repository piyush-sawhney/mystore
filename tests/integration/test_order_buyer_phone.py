"""Workspace orders normalize buyer_phone like every other phone field.

The New Bill sheet accepts a bare 10-digit number; orders.buyer_phone has
an E.164 CHECK constraint, so without schema normalization the insert used
to fail with an unhandled DB error. Runs only with MYSTORE_INTEGRATION=1.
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
async def test_workspace_order_buyer_phone_is_normalized() -> None:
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
                    "email": f"order-phone-{suffix}@example.com",
                    "password": "S3cure-pass!",
                    "full_name": "Order Phone Owner",
                    "phone": phone,
                },
            )
            assert register.status_code == 201, register.text
            headers = {"Authorization": f"Bearer {register.json()['access_token']}"}

            onboard = await client.post(
                "/api/v1/merchants",
                headers=headers,
                json={
                    "display_name": "Order Phone Shop",
                    "whatsapp_number": phone,
                    "slug": f"order-phone-{suffix}",
                },
            )
            assert onboard.status_code == 201, onboard.text
            merchant_id = onboard.json()["merchant_id"]
            base = f"/api/v1/m/{merchant_id}"

            item = await client.post(
                f"{base}/catalog/items",
                headers=headers,
                json={"name": "Phone Item", "pricing_mode": "fixed", "base_price_paise": 5000},
            )
            assert item.status_code == 201, item.text
            item_id = item.json()["id"]

            # Bare 10-digit form (what the +91-prefixed input emits while
            # typing) and the spaced form both canonicalize to E.164.
            order = await client.post(
                f"{base}/orders",
                headers=headers,
                json={
                    "buyer_phone": "98111 22334",
                    "lines": [{"catalog_item_id": item_id, "qty": 1}],
                },
            )
            assert order.status_code == 201, order.text
            order_id = order.json()["id"]

            detail = await client.get(f"{base}/orders/{order_id}", headers=headers)
            assert detail.status_code == 200, detail.text
            assert detail.json()["buyer_phone"] == "+919811122334"

            updated = await client.patch(
                f"{base}/orders/{order_id}",
                headers=headers,
                json={"buyer_phone": "9811122335"},
            )
            assert updated.status_code == 200, updated.text
            detail = await client.get(f"{base}/orders/{order_id}", headers=headers)
            assert detail.json()["buyer_phone"] == "+919811122335"

            # List rows carry a lightweight item summary for order cards, and
            # counts carry the total unpaid amount for the home strip.
            listing = await client.get(f"{base}/orders", headers=headers)
            assert listing.status_code == 200, listing.text
            row = next(item for item in listing.json()["items"] if item["id"] == order_id)
            assert row["item_count"] == 1
            assert row["items_summary"] == "Phone Item"
            assert listing.json()["counts"]["unpaid_paise"] == 5000
