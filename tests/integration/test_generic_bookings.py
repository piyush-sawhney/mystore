"""Generic slot capacity: overlap, double-booking race, block and reschedule."""

from __future__ import annotations

import asyncio
import uuid
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import httpx
import pytest

from app.config import get_settings
from app.main import create_app

pytestmark = pytest.mark.integration

IST = ZoneInfo("Asia/Kolkata")
WEEK = {day: {"open": "09:00", "close": "18:00"} for day in (
    "mon", "tue", "wed", "thu", "fri", "sat", "sun"
)}


def _random_phone() -> str:
    return "+91" + str(uuid.uuid4().int)[:10].rjust(10, "7")


@pytest.mark.asyncio
async def test_slot_capacity_overlap_block_and_reschedule() -> None:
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
                    # Slot items require appointments on (opted in here).
                    "offers": "services",
                    "service_modes": ["slots"],
                },
            )
            assert onboard.status_code == 201, onboard.text
            merchant_id = onboard.json()["merchant_id"]
            await client.patch(
                f"/api/v1/m/{merchant_id}/settings",
                headers=headers,
                json={"storefront": {"weekly_hours": WEEK}},
            )

            async def item(name: str, minutes: int) -> dict:
                response = await client.post(
                    f"/api/v1/m/{merchant_id}/catalog/items",
                    headers=headers,
                    json={
                        "name": name,
                        "visibility": "public",
                        "pricing_mode": "fixed",
                        "base_price_paise": 50000,
                        "timing_mode": "exact_slot",
                        "duration_mins": minutes,
                        "max_bookings_per_slot": 1,
                    },
                )
                assert response.status_code == 201, response.text
                return response.json()

            haircut = await item("Haircut 45", 45)
            facial = await item("Facial 30", 30)

            start = (datetime.now(IST) + timedelta(days=1)).replace(
                hour=10, minute=0, second=0, microsecond=0
            )
            end = start + timedelta(minutes=45)

            def order_body(item_id: str, starts: datetime, ends: datetime) -> dict:
                return {
                    "buyer_name": "Slot Buyer",
                    "buyer_phone": _random_phone(),
                    "lines": [
                        {
                            "item_id": item_id,
                            "qty": 1,
                            "timing_mode": "exact_slot",
                            "starts_at": starts.isoformat(),
                            "ends_at": ends.isoformat(),
                        }
                    ],
                }

            async def place(item_id: str, starts: datetime, ends: datetime) -> httpx.Response:
                return await client.post(
                    f"/api/v1/public/s/{slug}/orders", json=order_body(item_id, starts, ends)
                )

            # Slots sweep: the 10:00 start exists before anyone books it.
            day = start.date().isoformat()
            before = await client.get(
                f"/api/v1/public/s/{slug}/items/{haircut['slug']}/slots",
                params={"start_date": day, "days": 1},
            )
            assert before.status_code == 200, before.text
            starts_before = [slot["starts_at"] for slot in before.json()["slots"]]
            assert start.isoformat() in starts_before

            # Concurrent double-booking: exactly one wins, one gets 409.
            first, second = await asyncio.gather(
                place(haircut["id"], start, end),
                place(haircut["id"], start, end),
            )
            assert sorted([first.status_code, second.status_code]) == [201, 409], (
                first.text,
                second.text,
            )
            winner = first if first.status_code == 201 else second
            loser = second if winner is first else first
            assert loser.json()["code"] == "SLOT_UNAVAILABLE"
            order_id = winner.json()["order_id"]

            # The 45-minute booking blocks a 30-minute service that overlaps it,
            # but not one that starts exactly at its end.
            overlap = await place(facial["id"], start + timedelta(minutes=20), end + timedelta(minutes=20))
            assert overlap.status_code == 409, overlap.text
            after = await place(facial["id"], end, end + timedelta(minutes=30))
            assert after.status_code == 201, after.text

            # Reschedule releases the original window.
            detail = await client.get(
                f"/api/v1/m/{merchant_id}/orders/{order_id}", headers=headers
            )
            order_item_id = detail.json()["items"][0]["id"]
            new_start = start + timedelta(hours=4)
            moved = await client.post(
                f"/api/v1/m/{merchant_id}/orders/{order_id}/items/{order_item_id}/reschedule",
                headers=headers,
                json={
                    "starts_at": new_start.isoformat(),
                    "ends_at": (new_start + timedelta(minutes=45)).isoformat(),
                },
            )
            assert moved.status_code == 200, moved.text
            reclaimed = await place(facial["id"], start, end)
            assert reclaimed.status_code == 201, reclaimed.text

            # Blocked time disappears from public availability and booking.
            block_start = start + timedelta(hours=8)
            blocked = await client.post(
                f"/api/v1/m/{merchant_id}/schedule/block",
                headers=headers,
                json={
                    "starts_at": block_start.isoformat(),
                    "ends_at": (block_start + timedelta(hours=1)).isoformat(),
                    "note": "Lunch break",
                },
            )
            assert blocked.status_code == 201, blocked.text
            rejected = await place(
                facial["id"], block_start, block_start + timedelta(minutes=30)
            )
            assert rejected.status_code == 409, rejected.text

            schedule = await client.get(
                f"/api/v1/m/{merchant_id}/schedule",
                headers=headers,
                params={"date": day},
            )
            assert schedule.status_code == 200, schedule.text
            payload = schedule.json()
            assert len(payload["bookings"]) >= 3
            assert any(block["block_note"] == "Lunch break" for block in payload["blocks"])

            # The month summary powers the calendar: one entry per busy day.
            month = await client.get(
                f"/api/v1/m/{merchant_id}/schedule/month",
                headers=headers,
                params={"month": day[:7]},
            )
            assert month.status_code == 200, month.text
            month_days = {entry["date"]: entry for entry in month.json()["days"]}
            assert month_days[day]["bookings"] >= 3
            assert month_days[day]["blocks"] >= 1
            bad_month = await client.get(
                f"/api/v1/m/{merchant_id}/schedule/month",
                headers=headers,
                params={"month": "2026-13"},
            )
            assert bad_month.status_code == 422, bad_month.text
