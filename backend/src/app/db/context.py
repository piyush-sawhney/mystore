from __future__ import annotations

import uuid
from collections.abc import AsyncIterator
from contextlib import AbstractAsyncContextManager, asynccontextmanager
from typing import Literal

from psycopg import AsyncConnection
from psycopg_pool import AsyncConnectionPool

ContextMode = Literal[
    "none",
    "auth",
    "workspace",
    "public_storefront",
    "public_order",
    "worker",
    "admin",
]

# Empty strings are parsed back to NULL by the STABLE app.* GUC helpers.
_EMPTY = ""


async def apply_context(
    conn: AsyncConnection,
    *,
    mode: ContextMode,
    user_id: uuid.UUID | str | None = None,
    merchant_id: uuid.UUID | str | None = None,
    order_id: uuid.UUID | str | None = None,
) -> None:
    """Set transaction-local RLS context.

    `set_config(..., true)` is PgBouncer transaction-pooling safe and guarantees
    fail-closed behaviour: once the transaction ends the context disappears.
    """

    await conn.execute(
        """
        SELECT set_config('app.access_mode', %s, true),
               set_config('app.current_user_id', %s, true),
               set_config('app.current_merchant_id', %s, true),
               set_config('app.current_order_id', %s, true)
        """,
        (
            mode,
            _EMPTY if user_id is None else str(user_id),
            _EMPTY if merchant_id is None else str(merchant_id),
            _EMPTY if order_id is None else str(order_id),
        ),
    )


@asynccontextmanager
async def _transaction(
    pool: AsyncConnectionPool,
    *,
    mode: ContextMode,
    user_id: uuid.UUID | str | None = None,
    merchant_id: uuid.UUID | str | None = None,
    order_id: uuid.UUID | str | None = None,
) -> AsyncIterator[AsyncConnection]:
    async with pool.connection() as conn, conn.transaction():
        await apply_context(
            conn,
            mode=mode,
            user_id=user_id,
            merchant_id=merchant_id,
            order_id=order_id,
        )
        yield conn


def tenant_transaction(
    pool: AsyncConnectionPool,
    *,
    user_id: uuid.UUID | str,
    merchant_id: uuid.UUID | str,
) -> AbstractAsyncContextManager[AsyncConnection]:
    return _transaction(
        pool, mode="workspace", user_id=user_id, merchant_id=merchant_id
    )


def public_storefront_transaction(
    pool: AsyncConnectionPool, *, merchant_id: uuid.UUID | str
) -> AbstractAsyncContextManager[AsyncConnection]:
    return _transaction(pool, mode="public_storefront", merchant_id=merchant_id)


def public_order_transaction(
    pool: AsyncConnectionPool,
    *,
    merchant_id: uuid.UUID | str,
    order_id: uuid.UUID | str,
) -> AbstractAsyncContextManager[AsyncConnection]:
    return _transaction(
        pool, mode="public_order", merchant_id=merchant_id, order_id=order_id
    )


def auth_transaction(
    pool: AsyncConnectionPool, *, user_id: uuid.UUID | str | None = None
) -> AbstractAsyncContextManager[AsyncConnection]:
    return _transaction(pool, mode="auth", user_id=user_id)


def worker_transaction(
    pool: AsyncConnectionPool,
) -> AbstractAsyncContextManager[AsyncConnection]:
    return _transaction(pool, mode="worker")


def admin_transaction(
    pool: AsyncConnectionPool, *, user_id: uuid.UUID | str
) -> AbstractAsyncContextManager[AsyncConnection]:
    return _transaction(pool, mode="admin", user_id=user_id)


__all__ = [
    "ContextMode",
    "admin_transaction",
    "apply_context",
    "auth_transaction",
    "public_order_transaction",
    "public_storefront_transaction",
    "tenant_transaction",
    "worker_transaction",
]
