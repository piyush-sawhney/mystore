from __future__ import annotations

import uuid
from unittest.mock import AsyncMock

import pytest

from app.domains.orders.service import order_activity


@pytest.mark.asyncio
async def test_order_activity_returns_latest_storefront_order_id() -> None:
    merchant_id = uuid.uuid4()
    order_id = uuid.uuid4()
    conn = AsyncMock()
    conn.execute.return_value.fetchone.return_value = {"id": order_id}

    result = await order_activity(conn, merchant_id)

    assert result == order_id
    conn.execute.assert_awaited_once()
    assert conn.execute.await_args.args[1] == (merchant_id,)


@pytest.mark.asyncio
async def test_order_activity_returns_none_when_shop_has_no_storefront_orders() -> None:
    conn = AsyncMock()
    conn.execute.return_value.fetchone.return_value = None

    result = await order_activity(conn, uuid.uuid4())

    assert result is None
