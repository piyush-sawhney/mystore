from __future__ import annotations

import html
import re
import uuid
from functools import lru_cache
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Request
from fastapi.responses import HTMLResponse, RedirectResponse, Response

from app.config import Settings
from app.db.context import public_order_transaction
from app.domains.catalog import service as catalog_service
from app.domains.public.service import resolve_order_token, resolve_slug
from app.errors import AppError

router = APIRouter(tags=["og"], include_in_schema=False)

_TITLE_RE = re.compile(r"<title>.*?</title>", re.IGNORECASE | re.DOTALL)
_RESERVED_PREFIXES = (
    "api",
    "admin",
    "app",
    "join",
    "healthz",
    "readyz",
    "assets",
    "static",
    "favicon.ico",
    "robots.txt",
)


@lru_cache(maxsize=4)
def _read_index(path: str) -> str:
    try:
        return Path(path).read_text(encoding="utf-8")
    except OSError:
        return (
            "<!doctype html><html lang=\"en\"><head>"
            "<meta charset=\"utf-8\"><title>MyStore</title></head>"
            "<body><div id=\"root\"></div></body></html>"
        )


def _index_html(settings: Settings) -> str:
    candidates = [Path(settings.frontend_dist)]
    if not Path(settings.frontend_dist).is_absolute():
        candidates.append(Path(__file__).resolve().parents[3] / settings.frontend_dist)
    for candidate in candidates:
        if candidate.is_file():
            return _read_index(str(candidate))
    return _read_index("__missing__")


def spa_index(settings: Settings) -> str:
    """Raw prebuilt SPA shell (no injected meta) for non-OG client routes."""
    return _index_html(settings)


def _escape(value: Any) -> str:
    return html.escape(str(value), quote=True)


def _absolute_media(settings: Settings, url: str | None) -> str | None:
    if not url:
        return None
    if url.startswith(("http://", "https://")):
        return url
    return f"{settings.media_base_url}/{url.lstrip('/')}"


def _format_inr(paise: int) -> str:
    rupees = paise / 100
    whole, _, paise_part = f"{rupees:.2f}".partition(".")
    negative = whole.startswith("-")
    digits = whole.lstrip("-")
    if len(digits) > 3:
        head, tail = digits[:-3], digits[-3:]
        groups = []
        while len(head) > 2:
            groups.insert(0, head[-2:])
            head = head[:-2]
        if head:
            groups.insert(0, head)
        digits = ",".join([*groups, tail])
    prefix = "-₹" if negative else "₹"
    return f"{prefix}{digits}" if paise_part == "00" else f"{prefix}{digits}.{paise_part}"


def _render(
    settings: Settings,
    *,
    title: str,
    description: str,
    image_url: str | None,
    canonical: str | None = None,
    noindex: bool = False,
) -> HTMLResponse:
    tags = [
        '<meta property="og:type" content="website">',
        f'<meta property="og:title" content="{_escape(title)}">',
        f'<meta property="og:description" content="{_escape(description)}">',
        '<meta property="og:site_name" content="MyStore">',
    ]
    if image_url:
        tags.append(f'<meta property="og:image" content="{_escape(image_url)}">')
        tags.append('<meta name="twitter:card" content="summary_large_image">')
    else:
        tags.append('<meta name="twitter:card" content="summary">')
    if canonical:
        tags.append(f'<link rel="canonical" href="{_escape(canonical)}">')
        tags.append(f'<meta property="og:url" content="{_escape(canonical)}">')
    if noindex:
        tags.append('<meta name="robots" content="noindex, nofollow">')

    page = _index_html(settings)
    head_block = "\n".join(tags)
    if "<!--OG-->" in page:
        page = page.replace("<!--OG-->", head_block)
    else:
        page = page.replace("</head>", f"{head_block}\n</head>", 1)
    if _TITLE_RE.search(page):
        page = _TITLE_RE.sub(f"<title>{_escape(title)}</title>", page, count=1)
    else:
        page = page.replace("</head>", f"<title>{_escape(title)}</title>\n</head>", 1)

    headers = {"Cache-Control": "public, max-age=60, stale-while-revalidate=300"}
    if noindex:
        headers = {"Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow"}
    return HTMLResponse(content=page, headers=headers)


def _is_reserved(slug: str) -> bool:
    if not slug or "/" in slug or "." in slug or slug.startswith("."):
        return True
    return slug.lower() in _RESERVED_PREFIXES


@router.get("/{slug}", include_in_schema=False)
async def storefront_og(request: Request, slug: str) -> Response:
    settings: Settings = request.app.state.settings
    if _is_reserved(slug):
        raise AppError(404, "STOREFRONT_NOT_FOUND", "Page not found", "Check the link.")
    resolved = await resolve_slug(request.app.state.pools.runtime, slug)
    if resolved["is_redirect"]:
        return RedirectResponse(
            url=f"/{resolved['current_slug']}", status_code=301
        )
    catalog = await catalog_service.public_catalog(
        request.app.state.pools.runtime, resolved["merchant_id"], settings
    )
    merchant = catalog["merchant"]
    storefront = catalog["storefront"]
    description = (
        (storefront.get("tagline") or "").strip()
        or f"Shop {merchant['display_name']} online — pay by UPI, get instant order updates."
    )
    return _render(
        settings,
        title=merchant["display_name"],
        description=description[:200],
        image_url=_absolute_media(settings, storefront.get("logo_url")),
        canonical=f"{settings.public_base_url.rstrip('/')}/{merchant['slug']}",
    )


@router.get("/{slug}/i/{item_slug}", include_in_schema=False)
async def item_og(
    request: Request, slug: str, item_slug: str
) -> Response:
    settings: Settings = request.app.state.settings
    if _is_reserved(slug):
        raise AppError(404, "STOREFRONT_NOT_FOUND", "Page not found", "Check the link.")
    resolved = await resolve_slug(request.app.state.pools.runtime, slug)
    if resolved["is_redirect"]:
        return RedirectResponse(
            url=f"/{resolved['current_slug']}/i/{item_slug}", status_code=301
        )
    page = await catalog_service.public_item(
        request.app.state.pools.runtime,
        resolved["merchant_id"],
        item_slug,
        settings,
    )
    item = page["item"]
    merchant = page["merchant"]
    base_price = item.get("base_price_paise")
    price_label = _format_inr(int(base_price)) if base_price is not None else ""
    if item["pricing_mode"] == "starting_from" and price_label:
        price_label = f"From {price_label}"
    elif item["pricing_mode"] == "on_request" or not price_label:
        price_label = "Price on request"
    description = (
        (item.get("description") or "").strip()
        or f"{item['name']} at {merchant['display_name']}"
    )
    primary = next(iter(item.get("media") or []), None)
    image_url = _absolute_media(settings, primary.get("url")) if primary else None
    return _render(
        settings,
        title=f"{item['name']} · {price_label} · {merchant['display_name']}",
        description=description[:200],
        image_url=image_url,
        canonical=(
            f"{settings.public_base_url.rstrip('/')}/{merchant['slug']}"
            f"/i/{item['slug']}"
        ),
    )


@router.get("/o/{token}", include_in_schema=False)
async def order_og(request: Request, token: str) -> HTMLResponse:
    settings: Settings = request.app.state.settings
    resolved = await resolve_order_token(request.app.state.pools.runtime, token)
    async with public_order_transaction(
        request.app.state.pools.runtime,
        merchant_id=resolved["merchant_id"],
        order_id=resolved["order_id"],
    ) as conn:
        row = await (
            await conn.execute(
                """
                SELECT o.order_number, m.display_name
                FROM orders o
                JOIN merchants m ON m.id = o.merchant_id
                WHERE o.id = %s
                """,
                (uuid.UUID(str(resolved["order_id"])),),
            )
        ).fetchone()
    if row is None:
        raise AppError(404, "ORDER_NOT_FOUND", "Order not found", "Check the link.")
    # Strict zero-PII rule: only the order number and shop name reach meta tags.
    return _render(
        settings,
        title=f"Order #{row['order_number']} · {row['display_name']}",
        description="Track this order and pay securely by UPI.",
        image_url=None,
        noindex=True,
    )
