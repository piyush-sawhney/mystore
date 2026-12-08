from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from psycopg.rows import dict_row
from psycopg_pool import AsyncConnectionPool

from app.config import Settings


@dataclass(slots=True)
class DatabasePools:
    runtime: AsyncConnectionPool
    admin: AsyncConnectionPool
    worker: AsyncConnectionPool

    async def open(self) -> None:
        for pool in (self.runtime, self.worker, self.admin):
            await pool.open()
            await pool.wait(timeout=15)

    async def close(self) -> None:
        for pool in (self.runtime, self.worker, self.admin):
            await pool.close()


def _pool(
    conninfo: str,
    settings: Settings,
    *,
    application_name: str,
) -> AsyncConnectionPool:
    async def _configure(conn: Any) -> None:
        await conn.set_autocommit(True)
        await conn.execute(
            "SELECT set_config('application_name', %s, false)", (application_name,)
        )

    return AsyncConnectionPool(
        conninfo=conninfo,
        min_size=settings.db_pool_min,
        max_size=settings.db_pool_max,
        open=False,
        timeout=settings.db_pool_timeout_seconds,
        kwargs={"row_factory": dict_row},
        configure=_configure,
        name=application_name,
    )


def build_pools(settings: Settings) -> DatabasePools:
    return DatabasePools(
        runtime=_pool(settings.database_url_runtime, settings, application_name="mystore-api"),
        worker=_pool(settings.database_url_worker, settings, application_name="mystore-worker"),
        admin=_pool(settings.database_url_admin, settings, application_name="mystore-admin"),
    )
