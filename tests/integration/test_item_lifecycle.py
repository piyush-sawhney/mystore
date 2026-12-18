"""Item lifecycle: archive is reversible, delete is a soft tombstone.

Archive hides an item from the shop but keeps its stock; delete hides it from
the workspace too while the row, variants and stock ledger stay in the
database. Runs only with ``MYSTORE_INTEGRATION=1`` and the three
``DATABASE_URL_*`` DSNs. Every tenant is randomly named, so it is safe to
re-run.
"""

from __future__ import annotations

import os
import uuid

import httpx
import psycopg
import pytest
from psycopg.rows import dict_row

from app.config import get_settings
from app.db.context import apply_context
from app.main import create_app

pytestmark = pytest.mark.integration


def _random_phone() -> str:
    return "+91" + str(uuid.uuid4().int)[:10].rjust(10, "7")


async def _stock_ledger_count(merchant_id: str, item_id: str) -> int:
    """Read the append-only ledger the way a workspace request would."""
    async with await psycopg.AsyncConnection.connect(
        os.environ["DATABASE_URL_RUNTIME"], row_factory=dict_row
    ) as conn, conn.transaction():
        await apply_context(conn, mode="workspace", merchant_id=merchant_id)
        row = await (
            await conn.execute(
                "SELECT count(*) AS c FROM catalog_stock_movements WHERE item_id = %s",
                (item_id,),
            )
        ).fetchone()
    return int(row["c"] if row else 0)


@pytest.mark.asyncio
async def test_archive_restore_and_soft_delete_keep_history() -> None:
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
                    "email": f"lifecycle-{suffix}@example.com",
                    "password": "S3cure-pass!",
                    "full_name": "Lifecycle Owner",
                    "phone": phone,
                },
            )
            assert register.status_code == 201, register.text
            headers = {"Authorization": f"Bearer {register.json()['access_token']}"}

            slug = f"lifecycle-{suffix}"
            onboard = await client.post(
                "/api/v1/merchants",
                headers=headers,
                json={
                    "display_name": "Lifecycle Shop",
                    "whatsapp_number": phone,
                    "slug": slug,
                },
            )
            assert onboard.status_code == 201, onboard.text
            merchant_id = onboard.json()["merchant_id"]
            base = f"/api/v1/m/{merchant_id}/catalog"

            created = await client.post(
                f"{base}/items",
                headers=headers,
                json={
                    "name": "Stocked Biscuit",
                    "pricing_mode": "fixed",
                    "base_price_paise": 5000,
                    "track_inventory": True,
                    "stock_qty": 5,
                },
            )
            assert created.status_code == 201, created.text
            item_id = created.json()["id"]

            # One ledger entry so the delete-survival assertion is meaningful.
            adjusted = await client.post(
                f"{base}/items/{item_id}/stock",
                headers=headers,
                json={"delta_qty": -2, "reason": "manual_adjustment"},
            )
            assert adjusted.status_code == 200, adjusted.text
            assert adjusted.json()["balance_after"] == 3
            assert await _stock_ledger_count(merchant_id, item_id) == 1

            # Archive: gone from the storefront, still in the workspace.
            archived = await client.delete(f"{base}/items/{item_id}", headers=headers)
            assert archived.status_code == 200, archived.text
            detail = await client.get(f"{base}/items/{item_id}", headers=headers)
            assert detail.status_code == 200, detail.text
            assert detail.json()["visibility"] == "archived"
            assert detail.json()["archived_at"] is not None
            assert detail.json()["stock_qty"] == 3
            storefront = await client.get(f"/api/v1/public/s/{slug}")
            assert storefront.status_code == 200, storefront.text
            assert all(row["id"] != item_id for row in storefront.json()["items"])
            archived_list = await client.get(
                f"{base}/items", headers=headers, params={"visibility": "archived"}
            )
            assert any(row["id"] == item_id for row in archived_list.json()["items"])

            # Restore: back to public, stock untouched.
            restored = await client.post(f"{base}/items/{item_id}/restore", headers=headers)
            assert restored.status_code == 200, restored.text
            assert restored.json()["visibility"] == "public"
            detail = await client.get(f"{base}/items/{item_id}", headers=headers)
            assert detail.json()["visibility"] == "public"
            assert detail.json()["archived_at"] is None
            assert detail.json()["stock_qty"] == 3

            # Restore remembers internal visibility too.
            internal = await client.post(
                f"{base}/items",
                headers=headers,
                json={"name": "Internal Note", "pricing_mode": "fixed", "base_price_paise": 100},
            )
            internal_id = internal.json()["id"]
            assert (
                await client.patch(
                    f"{base}/items/{internal_id}",
                    headers=headers,
                    json={"visibility": "internal"},
                )
            ).status_code == 200
            assert (
                await client.delete(f"{base}/items/{internal_id}", headers=headers)
            ).status_code == 200
            back = await client.post(f"{base}/items/{internal_id}/restore", headers=headers)
            assert back.json()["visibility"] == "internal"

            # Soft delete: invisible everywhere, history preserved.
            deleted = await client.delete(f"{base}/items/{item_id}/permanent", headers=headers)
            assert deleted.status_code == 200, deleted.text
            gone = await client.get(f"{base}/items/{item_id}", headers=headers)
            assert gone.status_code == 404
            listed = await client.get(f"{base}/items", headers=headers)
            assert all(row["id"] != item_id for row in listed.json()["items"])
            storefront = await client.get(f"/api/v1/public/s/{slug}")
            assert all(row["id"] != item_id for row in storefront.json()["items"])
            assert await _stock_ledger_count(merchant_id, item_id) == 1
