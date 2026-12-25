"""Customer lifecycle: archive is reversible, permanent delete is guarded.

Archiving hides a customer but keeps it restorable. Permanent delete removes
an archived customer only when it has no orders/khata history - the immutable
ledger and order references must survive, so such customers stay archived.
Also covers the server-side setup-guide flag set at onboarding, which keeps
the tutorial alive across sign-out/sign-in until it is marked done.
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
async def test_archive_restore_and_permanent_delete() -> None:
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
                    "email": f"customer-lifecycle-{suffix}@example.com",
                    "password": "S3cure-pass!",
                    "full_name": "Customer Lifecycle Owner",
                    "phone": phone,
                },
            )
            assert register.status_code == 201, register.text
            headers = {"Authorization": f"Bearer {register.json()['access_token']}"}

            slug = f"customer-lifecycle-{suffix}"
            onboard = await client.post(
                "/api/v1/merchants",
                headers=headers,
                json={
                    "display_name": "Customer Lifecycle Shop",
                    "whatsapp_number": phone,
                    "slug": slug,
                },
            )
            assert onboard.status_code == 201, onboard.text
            merchant_id = onboard.json()["merchant_id"]
            base = f"/api/v1/m/{merchant_id}"

            # Onboarding starts the setup guide server-side, so it survives
            # sign-out/sign-in until marked done.
            setup = await client.get(f"{base}/settings", headers=headers)
            assert setup.status_code == 200, setup.text
            assert setup.json()["merchant"]["settings"]["setup_guide"]["active"] is True

            created = await client.post(
                f"{base}/customers",
                headers=headers,
                json={"name": "No History"},
            )
            assert created.status_code == 201, created.text
            customer_id = created.json()["id"]

            # Permanent delete requires the archived state first.
            too_early = await client.delete(
                f"{base}/customers/{customer_id}/permanent", headers=headers
            )
            assert too_early.status_code == 409, too_early.text

            archived = await client.delete(
                f"{base}/customers/{customer_id}", headers=headers
            )
            assert archived.status_code == 200, archived.text
            detail = await client.get(
                f"{base}/customers/{customer_id}", headers=headers
            )
            assert detail.json()["lifecycle_status"] == "archived"

            # Restore brings an archived customer back to active.
            restored = await client.post(
                f"{base}/customers/{customer_id}/restore", headers=headers
            )
            assert restored.status_code == 200, restored.text
            assert restored.json()["lifecycle_status"] == "active"

            # Archive again, then delete permanently: with no history it goes.
            assert (
                await client.delete(f"{base}/customers/{customer_id}", headers=headers)
            ).status_code == 200
            deleted = await client.delete(
                f"{base}/customers/{customer_id}/permanent", headers=headers
            )
            assert deleted.status_code == 200, deleted.text
            gone = await client.get(f"{base}/customers/{customer_id}", headers=headers)
            assert gone.status_code == 404

            # A customer with khata history stays archived: permanent delete
            # is refused so the immutable ledger keeps its owner.
            with_history = await client.post(
                f"{base}/customers",
                headers=headers,
                json={"name": "Has Dues"},
            )
            assert with_history.status_code == 201, with_history.text
            history_id = with_history.json()["id"]
            ledger = await client.post(
                f"{base}/customers/{history_id}/ledger",
                headers=headers,
                json={"kind": "you_gave", "amount_paise": 5000, "payment_mode": "cash"},
            )
            assert ledger.status_code == 201, ledger.text
            assert (
                await client.delete(f"{base}/customers/{history_id}", headers=headers)
            ).status_code == 200
            blocked = await client.delete(
                f"{base}/customers/{history_id}/permanent", headers=headers
            )
            assert blocked.status_code == 409, blocked.text
            kept = await client.get(f"{base}/customers/{history_id}", headers=headers)
            assert kept.status_code == 200, kept.text
            assert kept.json()["lifecycle_status"] == "archived"
