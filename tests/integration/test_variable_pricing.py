"""Variable pricing end-to-end: request -> finalize -> confirm -> parchi unlock.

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
async def test_requested_order_with_variable_pricing_is_finalized_on_confirm() -> None:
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
                    "email": f"pricing-{suffix}@example.com",
                    "password": "S3cure-pass!",
                    "full_name": "Pricing Owner",
                    "phone": phone,
                },
            )
            assert register.status_code == 201, register.text
            headers = {"Authorization": f"Bearer {register.json()['access_token']}"}

            slug = f"pricing-{suffix}"
            onboard = await client.post(
                "/api/v1/merchants",
                headers=headers,
                json={
                    "display_name": "Pricing Shop",
                    "whatsapp_number": phone,
                    "slug": slug,
                },
            )
            assert onboard.status_code == 201, onboard.text
            merchant_id = onboard.json()["merchant_id"]

            async def create_item(body: dict) -> dict:
                response = await client.post(
                    f"/api/v1/m/{merchant_id}/catalog/items",
                    headers=headers,
                    json=body,
                )
                assert response.status_code == 201, response.text
                return response.json()

            fixed = await create_item(
                {"name": "Fixed Cake", "pricing_mode": "fixed", "base_price_paise": 85000}
            )
            starting = await create_item(
                {
                    "name": "Theme Cake",
                    "pricing_mode": "starting_from",
                    "base_price_paise": 90000,
                }
            )
            ask = await create_item(
                {"name": "Gift Hamper", "pricing_mode": "on_request", "base_price_paise": None}
            )
            assert ask["base_price_paise"] is None

            submitted = await client.post(
                f"/api/v1/public/s/{slug}/orders",
                json={
                    "buyer_name": "Variable Buyer",
                    "buyer_phone": phone,
                    "lines": [
                        {"item_id": fixed["id"], "qty": 1},
                        {"item_id": starting["id"], "qty": 1},
                        {"item_id": ask["id"], "qty": 2},
                    ],
                },
            )
            assert submitted.status_code == 201, submitted.text
            order = submitted.json()
            assert order["has_unfinalized_pricing"] is True
            token = order["public_token"]
            order_id = order["order_id"]

            parchi = await client.get(f"/api/v1/public/o/{token}")
            assert parchi.status_code == 200, parchi.text
            payload = parchi.json()
            assert payload["has_unfinalized_pricing"] is True
            assert payload["upi_link"] is None
            by_name = {item["name"]: item for item in payload["items"]}
            assert by_name["Fixed Cake"]["is_price_finalized"] is True
            assert by_name["Theme Cake"]["is_price_finalized"] is False
            assert by_name["Theme Cake"]["unit_price_paise"] == 90000
            assert by_name["Gift Hamper"]["is_price_finalized"] is False
            assert by_name["Gift Hamper"]["unit_price_paise"] is None
            assert by_name["Gift Hamper"]["line_total_paise"] is None

            detail = await client.get(
                f"/api/v1/m/{merchant_id}/orders/{order_id}", headers=headers
            )
            assert detail.status_code == 200, detail.text
            items = {item["name"]: item for item in detail.json()["items"]}
            unfinalized_ids = [
                items["Theme Cake"]["id"],
                items["Gift Hamper"]["id"],
            ]

            blocked = await client.post(
                f"/api/v1/m/{merchant_id}/orders/{order_id}/actions/confirm",
                headers=headers,
                json={"reason": None, "finalized_item_prices": []},
            )
            assert blocked.status_code == 422, blocked.text
            problem = blocked.json()
            assert problem["code"] == "ORDER_PRICE_FINALIZATION_REQUIRED"
            assert set(problem["unfinalized_item_ids"]) == set(unfinalized_ids)

            confirmed = await client.post(
                f"/api/v1/m/{merchant_id}/orders/{order_id}/actions/confirm",
                headers=headers,
                json={
                    "reason": None,
                    "finalized_item_prices": [
                        {
                            "order_item_id": items["Theme Cake"]["id"],
                            "unit_price_paise": 95000,
                        },
                        {
                            "order_item_id": items["Gift Hamper"]["id"],
                            "unit_price_paise": 123400,
                        },
                    ],
                },
            )
            assert confirmed.status_code == 200, confirmed.text
            confirmed_order = confirmed.json()
            assert confirmed_order["order_status"] == "confirmed"
            assert confirmed_order["has_unfinalized_pricing"] is False
            # 85000 + 95000 + (123400 * 2) = 426800
            assert confirmed_order["grand_total_paise"] == 426800

            parchi_after = await client.get(f"/api/v1/public/o/{token}")
            assert parchi_after.status_code == 200, parchi_after.text
            after = parchi_after.json()
            assert after["has_unfinalized_pricing"] is False
            assert all(item["is_price_finalized"] for item in after["items"])
            assert after["grand_total_paise"] == 426800


@pytest.mark.asyncio
async def test_storefront_appearance_round_trips_to_the_public_page() -> None:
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
                    "email": f"look-{suffix}@example.com",
                    "password": "S3cure-pass!",
                    "full_name": "Look Owner",
                    "phone": phone,
                },
            )
            assert register.status_code == 201, register.text
            headers = {"Authorization": f"Bearer {register.json()['access_token']}"}
            slug = f"look-{suffix}"
            onboard = await client.post(
                "/api/v1/merchants",
                headers=headers,
                json={"display_name": "Look Shop", "whatsapp_number": phone, "slug": slug},
            )
            assert onboard.status_code == 201, onboard.text
            merchant_id = onboard.json()["merchant_id"]

            patched = await client.patch(
                f"/api/v1/m/{merchant_id}/storefront-appearance",
                headers=headers,
                json={
                    "storefront_layout": "grid",
                    "storefront_accent": "terracotta",
                    "shop_notice": "Free delivery within 3 km",
                },
            )
            assert patched.status_code == 200, patched.text
            storefront = patched.json()["storefront"]
            assert storefront["storefront_layout"] == "grid"
            assert storefront["storefront_accent"] == "terracotta"
            assert storefront["shop_notice"] == "Free delivery within 3 km"

            public = await client.get(f"/api/v1/public/s/{slug}")
            assert public.status_code == 200, public.text
            public_storefront = public.json()["storefront"]
            assert public_storefront["storefront_layout"] == "grid"
            assert public_storefront["storefront_accent"] == "terracotta"
            assert public_storefront["shop_notice"] == "Free delivery within 3 km"
            assert public_storefront["banner_url"] is None

            invalid = await client.patch(
                f"/api/v1/m/{merchant_id}/storefront-appearance",
                headers=headers,
                json={"storefront_accent": "neon"},
            )
            assert invalid.status_code == 422, invalid.text


@pytest.mark.asyncio
async def test_featured_cap_and_og_thumb_round_trip() -> None:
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
                    "email": f"feat-{suffix}@example.com",
                    "password": "S3cure-pass!",
                    "full_name": "Feature Owner",
                    "phone": phone,
                },
            )
            assert register.status_code == 201, register.text
            headers = {"Authorization": f"Bearer {register.json()['access_token']}"}
            slug = f"feat-{suffix}"
            onboard = await client.post(
                "/api/v1/merchants",
                headers=headers,
                json={"display_name": "Feature Shop", "whatsapp_number": phone, "slug": slug},
            )
            assert onboard.status_code == 201, onboard.text
            merchant_id = onboard.json()["merchant_id"]

            for index in range(4):
                created = await client.post(
                    f"/api/v1/m/{merchant_id}/catalog/items",
                    headers=headers,
                    json={
                        "name": f"Pinned {index}",
                        "pricing_mode": "fixed",
                        "base_price_paise": 10000,
                        "is_featured": True,
                        "media": [
                            {
                                "media_key": f"merchant/{merchant_id}/items/demo-{index}.webp",
                                "og_thumb_key": f"merchant/{merchant_id}/items/demo-{index}-thumb.jpg",
                                "sort_order": 0,
                            }
                        ],
                    },
                )
                if index < 3:
                    assert created.status_code == 201, created.text
                else:
                    assert created.status_code == 422, created.text
                    assert created.json()["code"] == "MAX_FEATURED_ITEMS_REACHED"

            public = await client.get(f"/api/v1/public/s/{slug}")
            assert public.status_code == 200, public.text
            media = public.json()["items"][0]["media"][0]
            assert media["og_thumb_url"].endswith("-thumb.jpg")


@pytest.mark.asyncio
async def test_local_media_upload_serves_and_attaches_to_an_item() -> None:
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
                    "email": f"media-{suffix}@example.com",
                    "password": "S3cure-pass!",
                    "full_name": "Media Owner",
                    "phone": phone,
                },
            )
            assert register.status_code == 201, register.text
            headers = {"Authorization": f"Bearer {register.json()['access_token']}"}
            onboard = await client.post(
                "/api/v1/merchants",
                headers=headers,
                json={
                    "display_name": "Media Shop",
                    "whatsapp_number": phone,
                    "slug": f"media-{suffix}",
                },
            )
            assert onboard.status_code == 201, onboard.text
            merchant_id = onboard.json()["merchant_id"]

            presigned = await client.post(
                f"/api/v1/m/{merchant_id}/catalog/presign",
                headers=headers,
                json={"content_type": "image/webp", "content_length": 64},
            )
            assert presigned.status_code == 200, presigned.text
            target = presigned.json()
            assert target["upload_url"].startswith("/api/")

            body = b"RIFF\x24\x00\x00\x00WEBPVP8 " + b"\x00" * 40
            uploaded = await client.put(
                target["upload_url"],
                headers={**headers, "Content-Type": "image/webp"},
                content=body,
            )
            assert uploaded.status_code == 200, uploaded.text
            assert uploaded.json()["media_key"] == target["media_key"]

            served = await client.get(target["public_url"])
            assert served.status_code == 200, served.text
            assert served.content == body

            item = await client.post(
                f"/api/v1/m/{merchant_id}/catalog/items",
                headers=headers,
                json={
                    "name": "With Photo",
                    "pricing_mode": "fixed",
                    "base_price_paise": 5000,
                    "media": [{"media_key": target["media_key"], "sort_order": 0}],
                },
            )
            assert item.status_code == 201, item.text
            assert item.json()["media"][0]["media_key"] == target["media_key"]
