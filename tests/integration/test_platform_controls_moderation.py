"""End-to-end checks for the pre-save text policy, UPI kill switch, item
blocking and founder reports.

The founder HTTPS routes are exercised with a temporary platform-admin user.
Creating a platform admin through the HTTP API is intentionally impossible, so
the test promotes the temporary account with a superuser connection.
"""

from __future__ import annotations

import os
import uuid

import httpx
import psycopg
import pytest
from psycopg.rows import dict_row

from app.config import get_settings
from app.main import create_app

pytestmark = pytest.mark.integration


def _random_phone() -> str:
    return "+91" + str(uuid.uuid4().int)[:10].rjust(10, "7")


@pytest.mark.asyncio
async def test_text_policy_controls_blocking_and_reports() -> None:
    superuser_dsn = os.environ.get("DATABASE_URL_SUPERUSER")
    if not superuser_dsn:
        pytest.skip("set DATABASE_URL_SUPERUSER to exercise admin routes")
    settings = get_settings()
    settings.app_env = "test"
    app = create_app(settings)
    suffix = uuid.uuid4().hex[:10]
    admin_email = f"platform-admin-{suffix}@example.com"

    async with app.router.lifespan_context(app):
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            # A temporary platform admin, promoted directly in the database.
            admin_register = await client.post(
                "/api/v1/auth/register",
                json={
                    "email": admin_email,
                    "password": "S3cure-pass!",
                    "full_name": "Platform Admin Test",
                    "phone": _random_phone(),
                },
            )
            assert admin_register.status_code == 201, admin_register.text
            admin_headers = {
                "Authorization": f"Bearer {admin_register.json()['access_token']}"
            }
            async with await psycopg.AsyncConnection.connect(
                superuser_dsn, row_factory=dict_row
            ) as super_conn, super_conn.transaction():
                admin_row = await (
                    await super_conn.execute(
                        """
                        UPDATE users
                           SET is_platform_admin = true,
                               totp_secret = 'JBSWY3DPEHPK3PXP',
                               totp_enabled_at = now()
                         WHERE primary_email = %s
                        RETURNING id
                        """,
                        (admin_email,),
                    )
                ).fetchone()
                await super_conn.execute(
                    "UPDATE user_sessions SET mfa_verified = true WHERE user_id = %s",
                    (admin_row["id"],),
                )
            admin_id = admin_row["id"]

            try:
                phone = _random_phone()
                register = await client.post(
                    "/api/v1/auth/register",
                    json={
                        "email": f"policy-{suffix}@example.com",
                        "password": "S3cure-pass!",
                        "full_name": "Policy Owner",
                        "phone": phone,
                    },
                )
                assert register.status_code == 201, register.text
                headers = {"Authorization": f"Bearer {register.json()['access_token']}"}

                slug = f"policy-{suffix}"
                onboard = await client.post(
                    "/api/v1/merchants",
                    headers=headers,
                    json={
                        "display_name": "Policy Test Shop",
                        "whatsapp_number": phone,
                        "slug": slug,
                    },
                )
                assert onboard.status_code == 201, onboard.text
                merchant_id = onboard.json()["merchant_id"]
                base = f"/api/v1/m/{merchant_id}"

                # 1. Text policy rejects before the row is saved.
                blocked_create = await client.post(
                    f"{base}/catalog/items",
                    headers=headers,
                    json={
                        "name": "Viagra 100mg tablets",
                        "pricing_mode": "fixed",
                        "base_price_paise": 5000,
                    },
                )
                assert blocked_create.status_code == 422, blocked_create.text
                assert blocked_create.json()["code"] == "CONTENT_POLICY_VIOLATION"
                assert blocked_create.json()["field"] == "name"
                assert "viagra" not in blocked_create.json()["detail"].lower()
                listing = await client.get(f"{base}/catalog/items", headers=headers)
                assert listing.json()["total"] == 0

                item = await client.post(
                    f"{base}/catalog/items",
                    headers=headers,
                    json={
                        "name": "Clean Cotton Item",
                        "pricing_mode": "fixed",
                        "base_price_paise": 5000,
                    },
                )
                assert item.status_code == 201, item.text
                item_id = item.json()["id"]

                blocked_update = await client.patch(
                    f"{base}/catalog/items/{item_id}",
                    headers=headers,
                    json={"description": "Available with fake passport"},
                )
                assert blocked_update.status_code == 422, blocked_update.text
                assert blocked_update.json()["code"] == "CONTENT_POLICY_VIOLATION"

                # 2. Global UPI switch removes the public bill link, then restores it.
                financed = await client.patch(
                    f"{base}/settings",
                    headers=headers,
                    json={
                        "finance": {
                            "upi_id": f"policy{suffix[:6]}@okaxis",
                            "upi_payee_name": "Policy Test Shop",
                        }
                    },
                )
                assert financed.status_code == 200, financed.text

                submitted = await client.post(
                    f"/api/v1/public/s/{slug}/orders",
                    json={
                        "buyer_name": "Policy Buyer",
                        "buyer_phone": "+919888777666",
                        "lines": [{"item_id": item_id, "qty": 1}],
                    },
                )
                assert submitted.status_code == 201, submitted.text
                token = str(submitted.json()["tracking_url"]).rstrip("/").split("/")[-1]

                shown = await client.get(f"/api/v1/public/o/{token}")
                assert shown.status_code == 200, shown.text
                assert shown.json()["upi_link"] and "upi://pay" in shown.json()["upi_link"]

                controls = await client.get("/api/v1/admin/controls", headers=admin_headers)
                assert controls.status_code == 200, controls.text
                upi_control = next(row for row in controls.json() if row["key"] == "upi_on_bills")
                assert upi_control["enabled"] is True

                switched_off = await client.put(
                    "/api/v1/admin/controls/upi_on_bills",
                    headers=admin_headers,
                    json={"enabled": False, "reason": "test legal hold"},
                )
                assert switched_off.status_code == 200, switched_off.text
                assert switched_off.json()["enabled"] is False
                try:
                    runtime_config = await client.get("/api/v1/public/runtime-config")
                    assert runtime_config.status_code == 200, runtime_config.text
                    assert runtime_config.json()["upi_on_bills"] is False
                    hidden = await client.get(f"/api/v1/public/o/{token}")
                    assert hidden.status_code == 200, hidden.text
                    assert hidden.json()["upi_link"] is None
                finally:
                    restored_control = await client.put(
                        "/api/v1/admin/controls/upi_on_bills",
                        headers=admin_headers,
                        json={"enabled": True, "reason": "test cleanup"},
                    )
                    assert restored_control.status_code == 200, restored_control.text
                restored = await client.get(f"/api/v1/public/o/{token}")
                assert restored.json()["upi_link"] and "upi://pay" in restored.json()["upi_link"]

                # 3. Blocking one item hides it from the storefront and rejects new orders.
                found = await client.get(
                    "/api/v1/admin/items",
                    headers=admin_headers,
                    params={"q": "Clean Cotton Item", "merchant_id": merchant_id},
                )
                assert found.status_code == 200, found.text
                assert found.json()["total"] == 1
                assert found.json()["items"][0]["item_id"] == item_id
                assert found.json()["items"][0]["is_blocked"] is False

                blocked = await client.post(
                    f"/api/v1/admin/items/{item_id}/block",
                    headers=admin_headers,
                    json={
                        "reason_code": "prescription_drugs",
                        "merchant_message": "This item cannot be listed.",
                        "internal_note": "Integration test block",
                    },
                )
                assert blocked.status_code == 200, blocked.text
                assert blocked.json()["merchant_id"] == merchant_id

                catalog = await client.get(f"/api/v1/public/s/{slug}")
                assert catalog.status_code == 200, catalog.text
                assert all(row["id"] != item_id for row in catalog.json()["items"])

                blocked_public_order = await client.post(
                    f"/api/v1/public/s/{slug}/orders",
                    json={
                        "buyer_name": "Policy Buyer 2",
                        "buyer_phone": "+919888777667",
                        "lines": [{"item_id": item_id, "qty": 1}],
                    },
                )
                assert blocked_public_order.status_code == 404, blocked_public_order.text

                blocked_workspace_order = await client.post(
                    f"/api/v1/m/{merchant_id}/orders",
                    headers=headers,
                    json={"lines": [{"catalog_item_id": item_id, "qty": 1}]},
                )
                assert blocked_workspace_order.status_code == 409, blocked_workspace_order.text
                assert blocked_workspace_order.json()["code"] == "ITEM_BLOCKED"

                # 4. Reports expose the shop and the blocked item through narrow functions.
                shop_report = await client.get(
                    "/api/v1/admin/reports/shops",
                    headers=admin_headers,
                    params={"q": slug, "status": "all"},
                )
                assert shop_report.status_code == 200, shop_report.text
                assert shop_report.json()["total"] == 1
                assert shop_report.json()["items"][0]["merchant_id"] == merchant_id
                assert shop_report.json()["items"][0]["blocked_items"] == 1

                item_report = await client.get(
                    "/api/v1/admin/reports/items",
                    headers=admin_headers,
                    params={
                        "q": "Clean Cotton Item",
                        "merchant_id": merchant_id,
                        "block_status": "blocked",
                    },
                )
                assert item_report.status_code == 200, item_report.text
                assert item_report.json()["total"] == 1
                assert item_report.json()["items"][0]["item_id"] == item_id
                assert item_report.json()["items"][0]["is_blocked"] is True

                shop_csv = await client.get(
                    "/api/v1/admin/reports/shops/export.csv",
                    headers=admin_headers,
                    params={"q": slug},
                )
                assert shop_csv.status_code == 200, shop_csv.text
                assert "merchant_id,slug,display_name" in shop_csv.text

                # 5. Unblocking restores the item.
                unblocked = await client.post(
                    f"/api/v1/admin/items/{item_id}/unblock",
                    headers=admin_headers,
                    json={"reason": "Integration test cleanup"},
                )
                assert unblocked.status_code == 200, unblocked.text
                assert unblocked.json()["lifted_at"] is not None
                catalog_again = await client.get(f"/api/v1/public/s/{slug}")
                assert any(row["id"] == item_id for row in catalog_again.json()["items"])
            finally:
                async with await psycopg.AsyncConnection.connect(
                    superuser_dsn, row_factory=dict_row
                ) as super_conn, super_conn.transaction():
                    await super_conn.execute(
                        "DELETE FROM users WHERE id = %s", (admin_id,)
                    )
