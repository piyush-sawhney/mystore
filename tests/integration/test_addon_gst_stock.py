"""Add-on GST split and stock: an add-on can carry its own HSN/rate and stock.

Runs only with ``MYSTORE_INTEGRATION=1`` and the three ``DATABASE_URL_*`` DSNs.
Every tenant is randomly named, so it is safe to re-run.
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
async def test_addon_gst_split_and_stock_round_trip() -> None:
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
                    "email": f"addon-{suffix}@example.com",
                    "password": "S3cure-pass!",
                    "full_name": "Addon Owner",
                    "phone": phone,
                },
            )
            assert register.status_code == 201, register.text
            headers = {"Authorization": f"Bearer {register.json()['access_token']}"}

            onboard = await client.post(
                "/api/v1/merchants",
                headers=headers,
                json={
                    "display_name": "Addon Shop",
                    "whatsapp_number": phone,
                    "slug": f"addon-{suffix}",
                },
            )
            assert onboard.status_code == 201, onboard.text
            merchant_id = onboard.json()["merchant_id"]
            base = f"/api/v1/m/{merchant_id}/catalog"

            # GST on, so order lines are GST invoices.
            gst = await client.patch(
                f"/api/v1/m/{merchant_id}/settings",
                headers=headers,
                json={
                    "finance": {
                        "gst_enabled": True,
                        "gstin": "27AAPFU0939F1ZV",
                        "legal_name": "Addon Shop",
                        "state_code": "27",
                    }
                },
            )
            assert gst.status_code == 200, gst.text

            item = await client.post(
                f"{base}/items",
                headers=headers,
                json={
                    "name": "Burger",
                    "pricing_mode": "fixed",
                    "base_price_paise": 10000,
                    "tax_rate_bps": 500,
                    "hsn_sac_code": "996331",
                    "is_tax_inclusive": True,
                    "cost_price_paise": 7000,
                },
            )
            assert item.status_code == 201, item.text
            item_id = item.json()["id"]

            group = await client.post(
                f"{base}/modifier-groups",
                headers=headers,
                json={
                    "name": "Drinks",
                    "selection_type": "multiple",
                    "options": [
                        {
                            "label": "Cola",
                            "price_delta_paise": 500,
                            "tax_rate_bps": 1800,
                            "hsn_sac_code": "2202",
                            "track_inventory": True,
                            "stock_qty": 2,
                            "cost_price_paise": 200,
                        }
                    ],
                },
            )
            assert group.status_code == 201, group.text
            group_payload = group.json()
            group_id = group_payload["id"]
            option = group_payload["options"][0]
            assert option["tax_rate_bps"] == 1800
            assert option["stock_qty"] == 2

            attached = await client.patch(
                f"{base}/items/{item_id}",
                headers=headers,
                json={"modifier_group_ids": [group_id]},
            )
            assert attached.status_code == 200, attached.text

            order = await client.post(
                f"/api/v1/m/{merchant_id}/orders",
                headers=headers,
                json={
                    "lines": [
                        {
                            "catalog_item_id": item_id,
                            "qty": 1,
                            "selected_modifiers": [
                                {"option_id": option["id"], "price_delta_paise": 500}
                            ],
                        }
                    ]
                },
            )
            assert order.status_code == 201, order.text
            order_id = order.json()["id"]

            due = await client.get(
                f"/api/v1/m/{merchant_id}/orders",
                headers=headers,
                params={"has_balance_due": "true"},
            )
            assert due.status_code == 200, due.text
            assert order_id in {row["id"] for row in due.json()["items"]}
            settled = await client.get(
                f"/api/v1/m/{merchant_id}/orders",
                headers=headers,
                params={"has_balance_due": "false"},
            )
            assert settled.status_code == 200, settled.text
            assert order_id not in {row["id"] for row in settled.json()["items"]}

            detail = await client.get(
                f"/api/v1/m/{merchant_id}/orders/{order_id}", headers=headers
            )
            assert detail.status_code == 200, detail.text
            line = detail.json()["items"][0]
            breakdown = line["tax_breakdown"]
            assert len(breakdown) == 2, breakdown
            assert {row["hsn_sac_code"] for row in breakdown} == {"996331", "2202"}
            assert sum(row["tax_amount_paise"] for row in breakdown) == line[
                "tax_amount_paise"
            ]
            # COGS = item cost + the selected add-on's cost.
            assert line["cost_price_paise"] == 7200
            # Buying cost never leaks into the customer-visible snapshot.
            assert all(
                "cost_price_paise" not in (modifier or {})
                for modifier in line["selected_modifiers"]
            )

            groups = await client.get(f"{base}/modifier-groups", headers=headers)
            cola = groups.json()[0]["options"][0]
            assert cola["stock_qty"] == 1, cola

            canceled = await client.post(
                f"/api/v1/m/{merchant_id}/orders/{order_id}/actions/cancel",
                headers=headers,
                json={"reason": "Integration test"},
            )
            assert canceled.status_code == 200, canceled.text
            groups = await client.get(f"{base}/modifier-groups", headers=headers)
            assert groups.json()[0]["options"][0]["stock_qty"] == 2
