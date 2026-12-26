"""Per-shop PWA manifest: shop name/icon identity at /{slug}.

Icons are generated in the browser at logo-upload time and stored as media
keys; the manifest just points at them (platform icons until a shop has
uploaded them).
"""

from __future__ import annotations

from app.config import Settings
from app.og_injector import _shop_manifest


def test_shop_manifest_uses_stored_icon_keys() -> None:
    settings = Settings(
        app_name="MyStore",
        media_storage="r2",
        r2_public_base_url="https://cdn.example.com",
    )
    data = _shop_manifest(
        settings,
        "gupta-store",
        "Gupta Store",
        {
            "icon_192_key": "icons/gupta-192.png",
            "icon_512_key": "icons/gupta-512.png",
            "icon_maskable_key": "icons/gupta-maskable.png",
        },
    )

    assert data["id"] == "/gupta-store"
    assert data["scope"] == "/gupta-store/"
    assert data["start_url"] == "/gupta-store"
    assert data["name"] == "Gupta Store"
    assert data["short_name"] == "Gupta Store"
    assert [icon["sizes"] for icon in data["icons"]] == ["192x192", "512x512", "512x512"]
    assert data["icons"][0]["src"] == "https://cdn.example.com/icons/gupta-192.png"
    assert data["icons"][2]["purpose"] == "maskable"
    assert "shortcuts" not in data


def test_shop_manifest_without_icon_keys_falls_back_to_platform_icons() -> None:
    settings = Settings(app_name="MyStore")
    data = _shop_manifest(settings, "no-icons", "No Icons Shop", {})
    assert data["icons"]
    assert data["icons"][0]["src"].startswith("/icons/")


def test_shop_manifest_partial_icon_keys_fall_back() -> None:
    settings = Settings(app_name="MyStore")
    data = _shop_manifest(
        settings, "partial", "Partial Shop", {"icon_192_key": "icons/only-192.png"}
    )
    assert data["icons"][0]["src"].startswith("/icons/")
