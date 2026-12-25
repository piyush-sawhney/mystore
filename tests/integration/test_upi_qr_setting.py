"""The show_upi_qr storefront setting gates the QR on the customer bill.

Default on: the public order payload carries a UPI link for the QR. Turning
the setting off removes the link (no QR on the parchi) even though a UPI ID
is configured. Runs only with MYSTORE_INTEGRATION=1 (see tests/conftest.py).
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
async def test_show_upi_qr_setting_gates_public_upi_link() -> None:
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
                    "email": f"upi-qr-{suffix}@example.com",
                    "password": "S3cure-pass!",
                    "full_name": "UPI QR Owner",
                    "phone": phone,
                },
            )
            assert register.status_code == 201, register.text
            headers = {"Authorization": f"Bearer {register.json()['access_token']}"}

            slug = f"upi-qr-{suffix}"
            onboard = await client.post(
                "/api/v1/merchants",
                headers=headers,
                json={
                    "display_name": "UPI QR Shop",
                    "whatsapp_number": phone,
                    "slug": slug,
                },
            )
            assert onboard.status_code == 201, onboard.text
            merchant_id = onboard.json()["merchant_id"]
            base = f"/api/v1/m/{merchant_id}"

            financed = await client.patch(
                f"{base}/settings",
                headers=headers,
                json={
                    "finance": {
                        "upi_id": f"shop{suffix[:6]}@okaxis",
                        "upi_payee_name": "UPI QR Shop",
                    }
                },
            )
            assert financed.status_code == 200, financed.text

            item = await client.post(
                f"{base}/catalog/items",
                headers=headers,
                json={"name": "QR Item", "pricing_mode": "fixed", "base_price_paise": 5000},
            )
            assert item.status_code == 201, item.text
            item_id = item.json()["id"]

            submitted = await client.post(
                f"/api/v1/public/s/{slug}/orders",
                json={
                    "buyer_name": "QR Buyer",
                    "buyer_phone": "+919888777666",
                    "lines": [{"item_id": item_id, "qty": 1}],
                },
            )
            assert submitted.status_code == 201, submitted.text
            token = str(submitted.json()["tracking_url"]).rstrip("/").split("/")[-1]

            shown = await client.get(f"/api/v1/public/o/{token}")
            assert shown.status_code == 200, shown.text
            assert shown.json()["upi_link"] and "upi://pay" in shown.json()["upi_link"]

            hidden = await client.patch(
                f"{base}/settings",
                headers=headers,
                json={"storefront": {"show_upi_qr": False}},
            )
            assert hidden.status_code == 200, hidden.text

            concealed = await client.get(f"/api/v1/public/o/{token}")
            assert concealed.status_code == 200, concealed.text
            assert concealed.json()["upi_link"] is None
