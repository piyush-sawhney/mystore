"""Per-shop PWA manifest: shop name/icon identity at /{slug}."""

from __future__ import annotations

import io
from pathlib import Path

from app.config import Settings
from app.og_injector import _generated_icon, _shop_manifest


def _png_bytes(width: int = 400, height: int = 200) -> bytes:
    from PIL import Image

    buffer = io.BytesIO()
    Image.new("RGB", (width, height), (200, 40, 40)).save(buffer, format="PNG")
    return buffer.getvalue()


def test_shop_manifest_uses_shop_identity(tmp_path: Path) -> None:
    settings = Settings(app_name="MyStore")
    data = _shop_manifest(settings, "gupta-store", "Gupta Store", "logos/gupta.png")

    assert data["id"] == "/gupta-store"
    assert data["scope"] == "/gupta-store/"
    assert data["start_url"] == "/gupta-store"
    assert data["name"] == "Gupta Store"
    assert data["short_name"] == "Gupta Store"
    assert [icon["sizes"] for icon in data["icons"]] == ["192x192", "512x512", "512x512"]
    assert data["icons"][0]["src"] == "/gupta-store/manifest-icons/icon-192.png"
    assert data["icons"][2]["purpose"] == "maskable"
    assert "shortcuts" not in data


def test_shop_manifest_without_logo_falls_back_to_platform_icons() -> None:
    data = _shop_manifest(Settings(app_name="MyStore"), "no-logo", "No Logo Shop", None)
    assert data["icons"]
    assert data["icons"][0]["src"].startswith("/icons/")


def test_generated_icon_resizes_and_caches(tmp_path: Path) -> None:
    media = tmp_path / "logos"
    media.mkdir()
    (media / "shop.png").write_bytes(_png_bytes())
    settings = Settings(local_media_dir=str(tmp_path))

    data = _generated_icon(settings, "logos/shop.png", 192, maskable=False)
    assert data is not None

    from PIL import Image

    image = Image.open(io.BytesIO(data))
    assert image.size == (192, 192)

    maskable = _generated_icon(settings, "logos/shop.png", 512, maskable=True)
    assert maskable is not None
    assert Image.open(io.BytesIO(maskable)).size == (512, 512)


def test_generated_icon_missing_logo_returns_none(tmp_path: Path) -> None:
    settings = Settings(local_media_dir=str(tmp_path))
    assert _generated_icon(settings, "logos/absent.png", 192, maskable=False) is None
