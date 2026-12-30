"""Deleting customers: only profiles with no orders or khata history go.

A customer with no orders and no ledger entries can be deleted permanently.
Orders, khata entries and recurring plans keep a customer record alive so the
immutable history is never orphaned. Runs only with ``MYSTORE_INTEGRATION=1``
and the three ``DATABASE_URL_*`` DSNs.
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
async def test_delete_customer_only_without_history() -> None:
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
                    "email": f"customer-delete-{suffix}@example.com",
                    "password": "S3cure-pass!",
                    "full_name": "Customer Delete Owner",
                    "phone": phone,
                },
            )
            assert register.status_code == 201, register.text
            headers = {"Authorization": f"Bearer {register.json()['access_token']}"}

            onboard = await client.post(
                "/api/v1/merchants",
                headers=headers,
                json={
                    "display_name": "Customer Delete Shop",
                    "whatsapp_number": phone,
                    "slug": f"customer-delete-{suffix}",
                },
            )
            assert onboard.status_code == 201, onboard.text
            merchant_id = onboard.json()["merchant_id"]
            base = f"/api/v1/m/{merchant_id}"

            # A customer with no orders or khata history is removed for good.
            plain = await client.post(
                f"{base}/customers",
                headers=headers,
                json={"name": "No History"},
            )
            assert plain.status_code == 201, plain.text
            plain_id = plain.json()["id"]
            deleted = await client.delete(
                f"{base}/customers/{plain_id}", headers=headers
            )
            assert deleted.status_code == 200, deleted.text
            assert deleted.json() == {"message": "Customer deleted."}
            gone = await client.get(f"{base}/customers/{plain_id}", headers=headers)
            assert gone.status_code == 404, gone.text

            # Khata history blocks deletion: the immutable ledger keeps its owner.
            with_ledger = await client.post(
                f"{base}/customers",
                headers=headers,
                json={"name": "Has Khata"},
            )
            assert with_ledger.status_code == 201, with_ledger.text
            ledger_id = with_ledger.json()["id"]
            entry = await client.post(
                f"{base}/customers/{ledger_id}/ledger",
                headers=headers,
                json={"kind": "you_gave", "amount_paise": 5000},
            )
            assert entry.status_code == 201, entry.text
            blocked_ledger = await client.delete(
                f"{base}/customers/{ledger_id}", headers=headers
            )
            assert blocked_ledger.status_code == 409, blocked_ledger.text
            assert blocked_ledger.json()["code"] == "CUSTOMER_HAS_HISTORY"
            kept_ledger = await client.get(
                f"{base}/customers/{ledger_id}", headers=headers
            )
            assert kept_ledger.status_code == 200, kept_ledger.text

            # Order history blocks deletion too, even though the order needs
            # a catalog item to be created through the workspace API.
            item = await client.post(
                f"{base}/catalog/items",
                headers=headers,
                json={
                    "name": "Test Biscuit",
                    "pricing_mode": "fixed",
                    "base_price_paise": 5000,
                    "track_inventory": False,
                },
            )
            assert item.status_code == 201, item.text
            with_order = await client.post(
                f"{base}/customers",
                headers=headers,
                json={"name": "Has Order"},
            )
            assert with_order.status_code == 201, with_order.text
            order_id = with_order.json()["id"]
            order = await client.post(
                f"{base}/orders",
                headers=headers,
                json={
                    "customer_id": order_id,
                    "lines": [{"catalog_item_id": item.json()["id"], "qty": 1}],
                },
            )
            assert order.status_code == 201, order.text
            blocked_order = await client.delete(
                f"{base}/customers/{order_id}", headers=headers
            )
            assert blocked_order.status_code == 409, blocked_order.text
            assert blocked_order.json()["code"] == "CUSTOMER_HAS_ORDERS"
            kept_order = await client.get(
                f"{base}/customers/{order_id}", headers=headers
            )
            assert kept_order.status_code == 200, kept_order.text
