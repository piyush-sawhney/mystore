"""Onboarding setup question: bookings on means hours + a schedule pool.

Also covers slot enforcement: only times the picker would offer can be booked,
and date-window items respect their daily capacity.

Runs only with ``MYSTORE_INTEGRATION=1`` and the three ``DATABASE_URL_*`` DSNs.
Every tenant is randomly named, so it is safe to re-run.
"""

from __future__ import annotations

import os
import uuid
from datetime import date, datetime, timedelta

import httpx
import psycopg
import pytest

from app.config import get_settings
from app.main import create_app

pytestmark = pytest.mark.integration


def _random_phone() -> str:
    return "+91" + str(uuid.uuid4().int)[:10].rjust(10, "7")


def _all_week(open_time: str, close_time: str) -> dict[str, dict[str, str]]:
    return {
        day: {"open": open_time, "close": close_time}
        for day in ("mon", "tue", "wed", "thu", "fri", "sat", "sun")
    }


async def _worker_can_run_hold_sweep() -> int:
    """The function the worker job calls must exist and be executable."""
    async with await psycopg.AsyncConnection.connect(
        os.environ["DATABASE_URL_WORKER"]
    ) as conn, conn.transaction():
        row = await (await conn.execute("SELECT app.release_expired_booking_holds() AS n")).fetchone()
    return int(row[0] if row else 0)


@pytest.mark.asyncio
async def test_onboarding_with_bookings_sets_hours_and_schedule() -> None:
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
                    "email": f"slots-{suffix}@example.com",
                    "password": "S3cure-pass!",
                    "full_name": "Slots Owner",
                    "phone": phone,
                },
            )
            assert register.status_code == 201, register.text
            headers = {"Authorization": f"Bearer {register.json()['access_token']}"}

            slug = f"slots-{suffix}"
            onboard = await client.post(
                "/api/v1/merchants",
                headers=headers,
                json={
                    "display_name": "Slots Shop",
                    "whatsapp_number": phone,
                    "slug": slug,
                    "accepts_bookings": True,
                    "weekly_hours": _all_week("00:00", "23:59"),
                },
            )
            assert onboard.status_code == 201, onboard.text
            merchant_id = onboard.json()["merchant_id"]
            base = f"/api/v1/m/{merchant_id}"

            setup = (await client.get(f"{base}/settings", headers=headers)).json()
            assert setup["merchant"]["feature_flags"]["slots"] is True
            assert setup["storefront"]["weekly_hours"]["mon"] == {
                "open": "00:00",
                "close": "23:59",
            }

            resources = await client.get(f"{base}/resources", headers=headers)
            assert resources.status_code == 200, resources.text
            assert len(resources.json()) == 1

            item = await client.post(
                f"{base}/catalog/items",
                headers=headers,
                json={
                    "name": "Consultation",
                    "pricing_mode": "fixed",
                    "base_price_paise": 50000,
                    "timing_mode": "exact_slot",
                    "duration_mins": 30,
                },
            )
            assert item.status_code == 201, item.text
            item_slug = item.json()["slug"]

            slots = await client.get(
                f"/api/v1/public/s/{slug}/items/{item_slug}/slots", params={"days": 2}
            )
            assert slots.status_code == 200, slots.text
            offered = slots.json()["slots"]
            assert offered, "onboarding hours should make slots bookable"

            # A slot the picker offered can be booked.
            booked = await client.post(
                f"/api/v1/public/s/{slug}/orders",
                json={
                    "buyer_name": "Slot Buyer",
                    "buyer_phone": _random_phone(),
                    "lines": [
                        {
                            "item_id": item.json()["id"],
                            "qty": 1,
                            "timing_mode": "exact_slot",
                            "starts_at": offered[0]["starts_at"],
                            "ends_at": offered[0]["ends_at"],
                        }
                    ],
                },
            )
            assert booked.status_code == 201, booked.text

            # An off-grid time is rejected even though it is inside the day.
            off_grid = datetime.fromisoformat(offered[0]["starts_at"]) + timedelta(minutes=7)
            rejected = await client.post(
                f"/api/v1/public/s/{slug}/orders",
                json={
                    "buyer_name": "Slot Buyer",
                    "buyer_phone": _random_phone(),
                    "lines": [
                        {
                            "item_id": item.json()["id"],
                            "qty": 1,
                            "timing_mode": "exact_slot",
                            "starts_at": off_grid.isoformat(),
                            "ends_at": (off_grid + timedelta(minutes=30)).isoformat(),
                        }
                    ],
                },
            )
            assert rejected.status_code == 409, rejected.text
            assert rejected.json()["code"] == "SLOT_UNAVAILABLE"

            # Date-window items honour their daily capacity.
            window_item = await client.post(
                f"{base}/catalog/items",
                headers=headers,
                json={
                    "name": "Cake Order",
                    "pricing_mode": "fixed",
                    "base_price_paise": 90000,
                    "timing_mode": "date_window",
                    "daily_capacity_limit": 1,
                },
            )
            assert window_item.status_code == 201, window_item.text
            tomorrow = (date.today() + timedelta(days=1)).isoformat()

            def window_order() -> dict:
                return {
                    "buyer_name": "Cake Buyer",
                    "buyer_phone": _random_phone(),
                    "lines": [
                        {
                            "item_id": window_item.json()["id"],
                            "qty": 1,
                            "timing_mode": "date_window",
                            "preferred_date": tomorrow,
                            "preferred_window": "morning",
                        }
                    ],
                }

            first_day = await client.post(f"/api/v1/public/s/{slug}/orders", json=window_order())
            assert first_day.status_code == 201, first_day.text
            second_day = await client.post(f"/api/v1/public/s/{slug}/orders", json=window_order())
            assert second_day.status_code == 409, second_day.text
            assert second_day.json()["code"] == "DATE_FULL"

            assert await _worker_can_run_hold_sweep() >= 0

            # Toggling bookings off keeps the other feature flags untouched.
            patched = await client.patch(
                f"{base}/settings",
                headers=headers,
                json={"merchant": {"feature_flags": {"slots": False}}},
            )
            assert patched.status_code == 200, patched.text
            after = (await client.get(f"{base}/settings", headers=headers)).json()
            assert after["merchant"]["feature_flags"]["slots"] is False
            assert after["merchant"]["feature_flags"]["khata"] is True


@pytest.mark.asyncio
async def test_onboarding_offer_answers_set_feature_flags() -> None:
    """Products only turns services off; slots/plans follow the service modes."""
    settings = get_settings()
    settings.app_env = "test"
    app = create_app(settings)

    async with app.router.lifespan_context(app):
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:

            async def onboard(
                offers: str, modes: list[str] | None, collect_customer_address: bool | None = None
            ) -> dict:
                suffix = uuid.uuid4().hex[:10]
                phone = _random_phone()
                register = await client.post(
                    "/api/v1/auth/register",
                    json={
                        "email": f"offer-{suffix}@example.com",
                        "password": "S3cure-pass!",
                        "full_name": "Offer Owner",
                        "phone": phone,
                    },
                )
                assert register.status_code == 201, register.text
                headers = {"Authorization": f"Bearer {register.json()['access_token']}"}
                created = await client.post(
                    "/api/v1/merchants",
                    headers=headers,
                    json={
                        "display_name": "Offer Shop",
                        "whatsapp_number": phone,
                        "slug": f"offer-{suffix}",
                        "offers": offers,
                        "service_modes": modes,
                        "collect_customer_address": collect_customer_address,
                    },
                )
                assert created.status_code == 201, created.text
                merchant_id = created.json()["merchant_id"]
                setup = await client.get(f"/api/v1/m/{merchant_id}/settings", headers=headers)
                assert setup.status_code == 200, setup.text
                resources = await client.get(
                    f"/api/v1/m/{merchant_id}/resources", headers=headers
                )
                assert resources.status_code == 200, resources.text
                return {
                    "headers": headers,
                    "merchant_id": merchant_id,
                    "slug": f"offer-{suffix}",
                    "flags": setup.json()["merchant"]["feature_flags"],
                    "resources": resources.json(),
                }

            products = await onboard("products", None, collect_customer_address=True)
            assert products["flags"]["products"] is True
            assert products["flags"]["services"] is False
            assert products["flags"]["slots"] is False
            assert products["flags"]["plans"] is False
            assert products["flags"]["customer_address"] is True
            assert products["resources"] == []

            plans = await onboard("products_services", ["plans"], collect_customer_address=True)
            assert plans["flags"]["services"] is True
            assert plans["flags"]["slots"] is False
            assert plans["flags"]["plans"] is True
            assert plans["flags"]["customer_address"] is True
            assert plans["resources"] == []

            slots = await onboard("products_services", ["slots"])
            assert slots["flags"]["slots"] is True
            assert slots["flags"]["plans"] is False
            assert len(slots["resources"]) == 1

            services = await onboard("services", ["slots", "plans"], collect_customer_address=False)
            assert services["flags"]["products"] is False
            assert services["flags"]["services"] is True
            assert services["flags"]["slots"] is True
            assert services["flags"]["plans"] is True
            assert services["flags"]["customer_address"] is False
            assert len(services["resources"]) == 1

            public_shop = await client.get(f"/api/v1/public/s/{services['slug']}")
            assert public_shop.status_code == 200, public_shop.text
            assert public_shop.json()["storefront"]["customer_address"] is False

            # Addresses are dropped on write while the flag is off ...
            blocked = await client.post(
                f"/api/v1/m/{services['merchant_id']}/customers",
                headers=services["headers"],
                json={
                    "name": "No Address Buyer",
                    "phone": _random_phone(),
                    "address_line1": "12 Gandhi Road",
                    "city": "Pune",
                    "pincode": "411038",
                },
            )
            assert blocked.status_code == 201, blocked.text
            assert blocked.json()["address_line1"] is None
            assert blocked.json()["city"] is None
            customer_id = blocked.json()["id"]

            # ... and the same PATCH starts storing them once it is back on.
            enabled = await client.patch(
                f"/api/v1/m/{services['merchant_id']}/settings",
                headers=services["headers"],
                json={"merchant": {"feature_flags": {"customer_address": True}}},
            )
            assert enabled.status_code == 200, enabled.text
            patched = await client.patch(
                f"/api/v1/m/{services['merchant_id']}/customers/{customer_id}",
                headers=services["headers"],
                json={"address_line1": "12 Gandhi Road", "city": "Pune", "pincode": "411038"},
            )
            assert patched.status_code == 200, patched.text
            assert patched.json()["address_line1"] == "12 Gandhi Road"
            assert patched.json()["city"] == "Pune"

            # Customer GST follows the same opt-out: with B2B off the whole
            # GST bundle is dropped on write, and the public payload says so.
            gst_off = await client.patch(
                f"/api/v1/m/{services['merchant_id']}/settings",
                headers=services["headers"],
                json={"merchant": {"feature_flags": {"customer_gst": False}}},
            )
            assert gst_off.status_code == 200, gst_off.text
            public_shop = await client.get(f"/api/v1/public/s/{services['slug']}")
            assert public_shop.json()["storefront"]["customer_gst"] is False

            gst_blocked = await client.post(
                f"/api/v1/m/{services['merchant_id']}/customers",
                headers=services["headers"],
                json={
                    "name": "No GST Buyer",
                    "phone": _random_phone(),
                    "company_name": "No GST Traders",
                    "legal_name": "No GST Traders LLP",
                    "gstin": "27AAPFU0939F1ZV",
                    "state_code": "27",
                },
            )
            assert gst_blocked.status_code == 201, gst_blocked.text
            assert gst_blocked.json()["gstin"] is None
            assert gst_blocked.json()["legal_name"] is None
            assert gst_blocked.json()["company_name"] is None
            gst_customer_id = gst_blocked.json()["id"]

            # ... and the same PATCH stores the bundle once B2B is back on.
            gst_on = await client.patch(
                f"/api/v1/m/{services['merchant_id']}/settings",
                headers=services["headers"],
                json={"merchant": {"feature_flags": {"customer_gst": True}}},
            )
            assert gst_on.status_code == 200, gst_on.text
            gst_patched = await client.patch(
                f"/api/v1/m/{services['merchant_id']}/customers/{gst_customer_id}",
                headers=services["headers"],
                json={
                    "company_name": "No GST Traders",
                    "legal_name": "No GST Traders LLP",
                    "gstin": "27AAPFU0939F1ZV",
                    "state_code": "27",
                },
            )
            assert gst_patched.status_code == 200, gst_patched.text
            assert gst_patched.json()["gstin"] == "27AAPFU0939F1ZV"
            assert gst_patched.json()["legal_name"] == "No GST Traders LLP"
            assert gst_patched.json()["company_name"] == "No GST Traders"
