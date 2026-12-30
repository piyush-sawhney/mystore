"""The server-side setup-guide flag set at onboarding stays active until done.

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
async def test_onboarding_starts_setup_guide_active() -> None:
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
                    "email": f"setup-guide-{suffix}@example.com",
                    "password": "S3cure-pass!",
                    "full_name": "Setup Guide Owner",
                    "phone": phone,
                },
            )
            assert register.status_code == 201, register.text
            headers = {"Authorization": f"Bearer {register.json()['access_token']}"}

            onboard = await client.post(
                "/api/v1/merchants",
                headers=headers,
                json={
                    "display_name": "Setup Guide Shop",
                    "whatsapp_number": phone,
                    "slug": f"setup-guide-{suffix}",
                },
            )
            assert onboard.status_code == 201, onboard.text
            merchant_id = onboard.json()["merchant_id"]

            # Onboarding starts the setup guide server-side, so it survives
            # sign-out/sign-in until marked done.
            setup = await client.get(
                f"/api/v1/m/{merchant_id}/settings", headers=headers
            )
            assert setup.status_code == 200, setup.text
            assert setup.json()["merchant"]["settings"]["setup_guide"]["active"] is True

            # Choosing "I shared it" or "Skip" on the share step finishes the
            # guide permanently.
            finished = await client.patch(
                f"/api/v1/m/{merchant_id}/settings",
                headers=headers,
                json={"merchant": {"settings": {"setup_guide": {"share": "skipped"}}}},
            )
            assert finished.status_code == 200, finished.text
            after = await client.get(
                f"/api/v1/m/{merchant_id}/settings", headers=headers
            )
            guide = after.json()["merchant"]["settings"]["setup_guide"]
            assert guide["active"] is False
            assert guide["share"] == "skipped"
