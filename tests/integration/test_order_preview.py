"""Order preview: dry-run totals and line-level issues without side effects.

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


async def _setup(client: httpx.AsyncClient) -> tuple[dict[str, str], str]:
    suffix = uuid.uuid4().hex[:10]
    phone = _random_phone()
    register = await client.post(
        "/api/v1/auth/register",
        json={
            "email": f"preview-{suffix}@example.com",
            "password": "S3cure-pass!",
            "full_name": "Preview Owner",
            "phone": phone,
        },
    )
    assert register.status_code == 201, register.text
    headers = {"Authorization": f"Bearer {register.json()['access_token']}"}
    onboard = await client.post(
        "/api/v1/merchants",
        headers=headers,
        json={
            "display_name": "Preview Shop",
            "whatsapp_number": phone,
            "slug": f"preview-{suffix}",
        },
    )
    assert onboard.status_code == 201, onboard.text
    return headers, onboard.json()["merchant_id"]


@pytest.mark.asyncio
async def test_order_preview_totals_and_no_side_effects() -> None:
    settings = get_settings()
    settings.app_env = "test"
    app = create_app(settings)

    async with app.router.lifespan_context(app):
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            headers, merchant_id = await _setup(client)
            base = f"/api/v1/m/{merchant_id}/catalog"
            item = await client.post(
                f"{base}/items",
                headers=headers,
                json={
                    "name": "Steel Dabba",
                    "pricing_mode": "fixed",
                    "base_price_paise": 10000,
                    "track_inventory": True,
                    "stock_qty": 10,
                },
            )
            assert item.status_code == 201, item.text
            item_id = item.json()["id"]

            preview = await client.post(
                f"/api/v1/m/{merchant_id}/orders/preview",
                headers=headers,
                json={
                    "lines": [{"catalog_item_id": item_id, "qty": 2}],
                    "discount_type": "flat",
                    "discount_value": 1000,
                    "extra_charges": [
                        {
                            "label": "Delivery",
                            "charge_type": "delivery",
                            "amount_paise": 500,
                            "is_taxable": False,
                        }
                    ],
                    "round_off_paise": 0,
                    "accepted": True,
                },
            )
            assert preview.status_code == 200, preview.text
            body = preview.json()
            assert body["issues"] == []
            assert body["has_unfinalized_pricing"] is False
            assert body["gst_enabled"] is False
            totals = body["totals"]
            assert totals["subtotal_paise"] == 20000
            assert totals["discount_paise"] == 1000
            assert totals["extra_charges_paise"] == 500
            assert totals["round_off_paise"] == 0
            assert totals["grand_total_paise"] == 19500
            assert body["lines"] == [
                {
                    "line_index": 0,
                    "line_total_paise": 19000,
                    "tax_amount_paise": 0,
                }
            ]

            # Nothing was written: no order, stock untouched.
            orders = await client.get(f"/api/v1/m/{merchant_id}/orders", headers=headers)
            assert orders.status_code == 200, orders.text
            assert orders.json()["total"] == 0
            detail = await client.get(f"{base}/items/{item_id}", headers=headers)
            assert detail.status_code == 200, detail.text
            assert detail.json()["stock_qty"] == 10

            unauthorized = await client.post(
                f"/api/v1/m/{merchant_id}/orders/preview",
                json={"lines": [{"catalog_item_id": item_id, "qty": 1}]},
            )
            assert unauthorized.status_code == 401  # noqa: PLR2004


@pytest.mark.asyncio
async def test_order_preview_reports_line_level_issues() -> None:
    settings = get_settings()
    settings.app_env = "test"
    app = create_app(settings)

    async with app.router.lifespan_context(app):
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            headers, merchant_id = await _setup(client)
            base = f"/api/v1/m/{merchant_id}/catalog"
            ask = await client.post(
                f"{base}/items",
                headers=headers,
                json={"name": "Gift Hamper", "pricing_mode": "ask_price"},
            )
            assert ask.status_code == 201, ask.text
            variant_item = await client.post(
                f"{base}/items",
                headers=headers,
                json={
                    "name": "T-shirt",
                    "pricing_mode": "fixed",
                    "variant_options": [{"name": "Size", "values": ["S", "L"]}],
                    "variants": [
                        {"option1": "S", "price_paise": 5000},
                        {"option1": "L", "price_paise": 7000},
                    ],
                },
            )
            assert variant_item.status_code == 201, variant_item.text

            preview = await client.post(
                f"/api/v1/m/{merchant_id}/orders/preview",
                headers=headers,
                json={
                    "lines": [
                        {"catalog_item_id": ask.json()["id"], "qty": 1},
                        {"catalog_item_id": variant_item.json()["id"], "qty": 1},
                    ],
                    "accepted": True,
                },
            )
            assert preview.status_code == 200, preview.text
            body = preview.json()
            assert body["has_unfinalized_pricing"] is True
            issues = {(issue["code"], issue["line_index"]) for issue in body["issues"]}
            assert ("ORDER_PRICE_FINALIZATION_REQUIRED", None) in issues
            assert ("VARIANT_REQUIRED", 1) in issues
            # The ask-price line has no price yet and the variant line failed to resolve.
            assert body["totals"]["subtotal_paise"] == 0

            # Saving the ask-price line as a request is allowed (no finalization yet).
            as_request = await client.post(
                f"/api/v1/m/{merchant_id}/orders/preview",
                headers=headers,
                json={
                    "lines": [{"catalog_item_id": ask.json()["id"], "qty": 1}],
                    "accepted": False,
                },
            )
            assert as_request.status_code == 200, as_request.text
            assert as_request.json()["issues"] == []

            # With a final price the accepted ask-price line is complete.
            priced = await client.post(
                f"/api/v1/m/{merchant_id}/orders/preview",
                headers=headers,
                json={
                    "lines": [
                        {
                            "catalog_item_id": ask.json()["id"],
                            "qty": 1,
                            "unit_price_paise": 25000,
                        }
                    ],
                    "accepted": True,
                },
            )
            assert priced.status_code == 200, priced.text
            assert priced.json()["issues"] == []
            assert priced.json()["totals"]["grand_total_paise"] == 25000
