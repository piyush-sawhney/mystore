"""Recurring items: cadence round-trip and plan creation on confirmation.

Runs only with ``MYSTORE_INTEGRATION=1`` and the three ``DATABASE_URL_*`` DSNs.
Every tenant is randomly named, so it is safe to re-run.
"""

from __future__ import annotations

import uuid
from datetime import date

import httpx
import pytest

from app.config import get_settings
from app.main import create_app

pytestmark = pytest.mark.integration


def _random_phone() -> str:
    return "+91" + str(uuid.uuid4().int)[:10].rjust(10, "7")


@pytest.mark.asyncio
async def test_recurring_item_spawns_a_plan_on_confirm() -> None:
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
                    "email": f"plan-{suffix}@example.com",
                    "password": "S3cure-pass!",
                    "full_name": "Plan Owner",
                    "phone": phone,
                },
            )
            assert register.status_code == 201, register.text
            headers = {"Authorization": f"Bearer {register.json()['access_token']}"}

            slug = f"plan-{suffix}"
            onboard = await client.post(
                "/api/v1/merchants",
                headers=headers,
                json={
                    "display_name": "Plan Shop",
                    "whatsapp_number": phone,
                    "slug": slug,
                },
            )
            assert onboard.status_code == 201, onboard.text
            merchant_id = onboard.json()["merchant_id"]
            base = f"/api/v1/m/{merchant_id}"

            created = await client.post(
                f"{base}/catalog/items",
                headers=headers,
                json={
                    "name": "Monthly Tiffin",
                    "pricing_mode": "fixed",
                    "base_price_paise": 250000,
                    "billing_cadence": "recurring",
                    "recurring_interval": "monthly",
                },
            )
            assert created.status_code == 201, created.text
            item_id = created.json()["id"]
            detail = await client.get(f"{base}/catalog/items/{item_id}", headers=headers)
            assert detail.json()["billing_cadence"] == "recurring"
            assert detail.json()["recurring_interval"] == "monthly"

            submitted = await client.post(
                f"/api/v1/public/s/{slug}/orders",
                json={
                    "buyer_name": "Tiffin Customer",
                    "buyer_phone": _random_phone(),
                    "lines": [{"item_id": item_id, "qty": 1}],
                },
            )
            assert submitted.status_code == 201, submitted.text
            order_id = submitted.json()["order_id"]

            confirmed = await client.post(
                f"{base}/orders/{order_id}/actions/confirm",
                headers=headers,
                json={},
            )
            assert confirmed.status_code == 200, confirmed.text

            plans = await client.get(
                f"{base}/recurring-plans", headers=headers, params={"status": "active"}
            )
            assert plans.status_code == 200, plans.text
            rows = plans.json()["items"]
            assert len(rows) == 1
            assert rows[0]["recurring_interval"] == "monthly"
            assert rows[0]["catalog_item_id"] == item_id

            # One tap bills every due plan and mints its Digital Parchi.
            moved = await client.patch(
                f"{base}/recurring-plans/{rows[0]['id']}",
                headers=headers,
                json={"next_due_date": date.today().isoformat()},
            )
            assert moved.status_code == 200, moved.text
            batch = await client.post(f"{base}/recurring-plans/bill-due", headers=headers)
            assert batch.status_code == 200, batch.text
            assert len(batch.json()["billed"]) == 1
            assert batch.json()["failed"] == []
