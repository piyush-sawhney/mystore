from __future__ import annotations

from typing import Any

from psycopg_pool import AsyncConnectionPool

from app.db.context import auth_transaction
from app.errors import AppError


async def resolve_slug(
    pool: AsyncConnectionPool, slug: str, *, require_live: bool = True
) -> dict[str, Any]:
    """Resolve a current or historical slug through a SECURITY DEFINER helper.

    Returns a dict with `merchant_id`, `current_slug`, `is_redirect`, `is_live`
    and `status`. `is_redirect = true` means the caller should send a 301 to
    `current_slug`. Fail-closed: unknown or offline storefronts are a 404.
    """
    async with auth_transaction(pool) as conn:
        row = await (
            await conn.execute(
                "SELECT * FROM app.resolve_merchant_by_slug(%s)", (slug,)
            )
        ).fetchone()
    if row is None:
        raise AppError(404, "STOREFRONT_NOT_FOUND", "Shop not found", "Check the link.")
    resolved = dict(row)
    if resolved["status"] == "suspended":
        raise AppError(404, "STOREFRONT_NOT_FOUND", "Shop not found", "This shop is offline.")
    if require_live and not resolved["is_live"]:
        raise AppError(404, "STOREFRONT_NOT_FOUND", "Shop not found", "This storefront is offline.")
    return resolved


async def resolve_order_token(
    pool: AsyncConnectionPool, token: str
) -> dict[str, Any]:
    async with auth_transaction(pool) as conn:
        row = await (
            await conn.execute(
                "SELECT * FROM app.resolve_order_by_public_token(%s)", (token,)
            )
        ).fetchone()
    if row is None:
        raise AppError(404, "ORDER_NOT_FOUND", "Order not found", "Check the link.")
    return dict(row)
