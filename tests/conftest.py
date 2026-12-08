"""Shared pytest configuration.

Unit tests run with zero infrastructure. Integration tests only run when
``MYSTORE_INTEGRATION=1`` and the three least-privilege DSNs are exported.
"""

from __future__ import annotations

import os

import pytest


def pytest_configure(config: pytest.Config) -> None:
    config.addinivalue_line(
        "markers",
        "integration: requires a live PostgreSQL database and the three app roles",
    )


def _integration_ready() -> bool:
    required = (
        "DATABASE_URL_RUNTIME",
        "DATABASE_URL_WORKER",
        "DATABASE_URL_ADMIN",
    )
    return os.environ.get("MYSTORE_INTEGRATION") == "1" and all(
        os.environ.get(name) for name in required
    )


def pytest_collection_modifyitems(
    config: pytest.Config, items: list[pytest.Item]
) -> None:
    if _integration_ready():
        return
    skip = pytest.mark.skip(
        reason="set MYSTORE_INTEGRATION=1 and the three DATABASE_URL_* DSNs"
    )
    for item in items:
        if "integration" in item.keywords:
            item.add_marker(skip)


@pytest.fixture
def anyio_backend() -> str:
    return "asyncio"
