"""Runtime branding: one image, per-stage name and legal identity."""

from __future__ import annotations

import json
from pathlib import Path

from app import branding
from app.config import Settings
from app.og_injector import _index_html


def test_runtime_config_reads_public_values_from_settings() -> None:
    settings = Settings(
        app_env="production",
        app_name="Stage Store",
        public_base_url="https://stage.example.com",
        support_email="help@stage.example.com",
        legal_entity_name="Stage Private Limited",
    )
    config = branding.runtime_config(settings)
    assert config["appName"] == "Stage Store"
    assert config["appBaseUrl"] == "https://stage.example.com"
    assert config["supportEmail"] == "help@stage.example.com"
    assert config["legalEntityName"] == "Stage Private Limited"


def test_runtime_config_omits_unset_values() -> None:
    config = branding.runtime_config(Settings())
    assert "supportPhone" not in config
    assert "grievanceEmail" not in config
    # Development keeps the tab origin instead of the app.in default.
    assert "appBaseUrl" not in config


def test_config_script_cannot_close_the_tag_early() -> None:
    script = branding.config_script(
        Settings(app_name="</script><script>alert(1)</script>")
    )
    assert script.count("</script>") == 1
    assert "\\u003c/script>" in script


def test_manifest_overrides_only_the_deployment_fields(tmp_path: Path) -> None:
    icons = [{"src": "/icons/icon-192.png", "sizes": "192x192", "type": "image/png"}]
    built = {
        "name": "MyStore",
        "short_name": "MyStore",
        "start_url": "/app",
        "icons": icons,
    }
    (tmp_path / "manifest.webmanifest").write_text(json.dumps(built), encoding="utf-8")

    data = json.loads(
        branding.manifest_json(Settings(app_name="Stage Store"), tmp_path)
    )

    assert data["name"] == "Stage Store"
    assert data["short_name"] == "Stage Store"
    assert data["start_url"] == "/app"
    assert data["icons"] == icons


def test_manifest_on_admin_host_is_the_console_install(tmp_path: Path) -> None:
    settings = Settings(app_name="Stage Store", admin_host="admin.stage.example.com")

    admin = json.loads(
        branding.manifest_json(settings, tmp_path, host="admin.stage.example.com")
    )
    assert admin["id"] == "/admin"
    assert admin["start_url"] == "/admin"
    assert admin["short_name"] == "Console"
    assert [s["url"] for s in admin["shortcuts"]] == [
        "/admin/merchants",
        "/admin/audit",
    ]

    # The app host keeps the workspace install identity.
    app = json.loads(
        branding.manifest_json(settings, tmp_path, host="stage.example.com")
    )
    assert app["start_url"] == "/app"
    assert app["name"] == "Stage Store"


def test_manifest_falls_back_when_dist_is_missing(tmp_path: Path) -> None:
    data = json.loads(
        branding.manifest_json(Settings(app_name="Stage Store"), tmp_path)
    )
    assert data["name"] == "Stage Store"
    assert data["start_url"] == "/app"
    assert data["icons"]


def test_index_injects_runtime_config_title_and_admin_host(tmp_path: Path) -> None:
    (tmp_path / "index.html").write_text(
        '<!doctype html><html><head><title>MyStore</title>'
        '<script type="module" src="/assets/app.js"></script></head>'
        '<body><div id="root"></div></body></html>',
        encoding="utf-8",
    )
    settings = Settings(
        app_name="Stage Store",
        frontend_dist=str(tmp_path),
        support_email="help@stage.example.com",
        admin_host="admin.stage.example.com",
    )

    page = _index_html(settings)

    assert "<title>Stage Store</title>" in page
    assert 'id="mystore-runtime-config"' in page
    assert 'type="application/json"' in page
    assert '"supportEmail":"help@stage.example.com"' in page
    assert 'name="mystore-admin-host"' in page
    # The config must be readable before the SPA bundle runs.
    assert page.index('id="mystore-runtime-config"') < page.index("/assets/app.js")
