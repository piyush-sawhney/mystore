"""The production write firewall is enforced at the transport layer."""

from __future__ import annotations

import pytest

from api_tests.client import ApiClient
from api_tests.config import Settings


def test_prod_client_blocks_writes_except_the_refresh_allowlist() -> None:
    settings = Settings(test_env="prod", api_base_url="https://api.app.in")
    client = ApiClient(settings, run_id="guard")
    try:
        assert client.write_allowed("GET", "/api/v1/public/plans")
        assert client.write_allowed("HEAD", "/healthz")
        assert not client.write_allowed("POST", "/api/v1/merchants")
        assert not client.write_allowed("PATCH", "/api/v1/m/x/settings")
        assert not client.write_allowed("DELETE", "/api/v1/m/x/catalog/items/y")
        assert client.write_allowed("POST", "/api/v1/auth/refresh")

        with pytest.raises(RuntimeError, match="Production write blocked"):
            client.post("/api/v1/merchants", json={"display_name": "nope"})
    finally:
        client.close()


def test_non_prod_client_allows_writes() -> None:
    settings = Settings(test_env="local", api_base_url="http://localhost:8000")
    client = ApiClient(settings, run_id="guard")
    try:
        assert client.write_allowed("POST", "/api/v1/merchants")
    finally:
        client.close()
