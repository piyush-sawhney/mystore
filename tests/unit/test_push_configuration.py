from __future__ import annotations

from app.config import Settings
from app.domains.merchants.router import _configured_push_public_key


def test_push_public_key_requires_both_vapid_keys() -> None:
    assert _configured_push_public_key(
        Settings(vapid_public_key="public")
    ) is None
    assert _configured_push_public_key(
        Settings(vapid_private_key="private")
    ) is None


def test_push_public_key_is_available_when_both_vapid_keys_exist() -> None:
    settings = Settings(vapid_private_key="private", vapid_public_key="public")

    assert _configured_push_public_key(settings) == "public"
