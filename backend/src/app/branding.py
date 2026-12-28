"""Runtime branding for the SPA and the PWA manifest.

The frontend image is built once and deployed to many stages, so anything that
differs per deployment (product name, legal identity, support contacts) cannot
be a Vite build-time variable. The API injects ``window.__APP_CONFIG__`` into
index.html and serves the manifest from these settings instead; Vite's
``VITE_*`` values stay as the build-time fallback for local development.

Everything here is public: it is sent to every browser. Never read a secret
into this module.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from app.config import Settings

DEFAULT_DESCRIPTION = "Your shop, your customers, your page - all in one place."
DEFAULT_THEME_COLOR = "#FAF8F5"

_DEFAULT_ICONS: list[dict[str, Any]] = [
    {"src": "/icons/icon-192.png", "sizes": "192x192", "type": "image/png"},
    {"src": "/icons/icon-512.png", "sizes": "512x512", "type": "image/png"},
    {
        "src": "/icons/icon-maskable-512.png",
        "sizes": "512x512",
        "type": "image/png",
        "purpose": "maskable",
    },
]

_DEFAULT_SHORTCUTS: list[dict[str, Any]] = [
    {
        "name": "New Order",
        "url": "/app/orders?new=1",
        "icons": [{"src": "/icons/icon-192.png", "sizes": "192x192"}],
    },
    {
        "name": "Add Expense",
        "url": "/app/money?new=1",
        "icons": [{"src": "/icons/icon-192.png", "sizes": "192x192"}],
    },
    {
        "name": "Customers",
        "url": "/app/customers",
        "icons": [{"src": "/icons/icon-192.png", "sizes": "192x192"}],
    },
]


def runtime_config(settings: Settings) -> dict[str, str]:
    """Public values the SPA reads from ``window.__APP_CONFIG__``.

    Keys are camelCase to match the frontend accessor. Empty values are
    omitted so the SPA falls back to its build-time ``VITE_*`` value.
    """
    values: dict[str, str | None] = {
        "appName": settings.app_name,
        # In development the SPA should keep using the tab's origin, like the
        # Vite fallback does; deployments set PUBLIC_BASE_URL explicitly.
        "appBaseUrl": (
            settings.public_base_url if settings.app_env != "development" else None
        ),
        "legalEntityName": settings.legal_entity_name,
        "legalAddress": settings.legal_address,
        "supportEmail": settings.support_email,
        "supportPhone": settings.support_phone,
        "grievanceOfficer": settings.grievance_officer,
        "grievanceEmail": settings.grievance_email,
        "legalJurisdiction": settings.legal_jurisdiction,
        "apiBase": settings.frontend_api_base,
        "googleClientId": settings.google_client_id,
    }
    return {
        key: value.strip()
        for key, value in values.items()
        if value is not None and value.strip()
    }


def config_script(settings: Settings) -> str:
    """Inline JSON config block read by the SPA before it boots.

    A non-executable ``<script type="application/json">`` data block (not an
    executable inline script) so the app can run under a strict
    ``script-src`` Content-Security-Policy without ``'unsafe-inline'``.
    """
    payload = json.dumps(runtime_config(settings), separators=(",", ":"))
    # A literal "</script>" inside a value would close the tag early. Escaping
    # "<" keeps the JSON meaning identical while making that impossible.
    payload = payload.replace("<", "\\u003c")
    return (
        f'<script id="mystore-runtime-config" type="application/json">{payload}</script>'
    )


_ADMIN_SHORTCUTS: list[dict[str, Any]] = [
    {
        "name": "Shops",
        "url": "/admin/merchants",
        "icons": [{"src": "/icons/icon-192.png", "sizes": "192x192"}],
    },
    {
        "name": "Audit",
        "url": "/admin/audit",
        "icons": [{"src": "/icons/icon-192.png", "sizes": "192x192"}],
    },
]


def manifest(
    settings: Settings, dist: Path, host: str | None = None
) -> dict[str, Any]:
    """PWA manifest with the deployment's product name.

    The built manifest is the source for icons, shortcuts and colors; only the
    per-deployment fields are overridden. Missing dist (local development) or
    malformed JSON falls back to sensible defaults instead of failing the app.

    On the admin host the manifest becomes the founder-console install
    identity (``start_url`` ``/admin``) so the console installs as its own app
    instead of exiting the workspace PWA cross-origin.
    """
    data: dict[str, Any] = {}
    path = dist / "manifest.webmanifest"
    if path.is_file():
        try:
            loaded = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            loaded = None
        if isinstance(loaded, dict):
            data = loaded

    data.setdefault("id", "/")
    data.setdefault("scope", "/")
    data.setdefault("description", DEFAULT_DESCRIPTION)
    data.setdefault("theme_color", DEFAULT_THEME_COLOR)
    data.setdefault("background_color", DEFAULT_THEME_COLOR)
    data.setdefault("display", "standalone")
    data.setdefault("start_url", "/app")
    data.setdefault("icons", _DEFAULT_ICONS)
    data.setdefault("shortcuts", _DEFAULT_SHORTCUTS)
    data["name"] = settings.app_name
    data["short_name"] = settings.app_name
    if settings.admin_host and host == settings.admin_host:
        data["id"] = "/admin"
        data["start_url"] = "/admin"
        data["name"] = f"{settings.app_name} Founder Console"
        data["short_name"] = "Console"
        data["description"] = "Platform founder console."
        data["shortcuts"] = _ADMIN_SHORTCUTS
    return data


def manifest_json(
    settings: Settings, dist: Path, host: str | None = None
) -> str:
    return json.dumps(manifest(settings, dist, host), ensure_ascii=False)
