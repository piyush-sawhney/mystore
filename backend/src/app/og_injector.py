from __future__ import annotations

import html
import re
import uuid
from functools import lru_cache
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Request
from fastapi.responses import HTMLResponse, RedirectResponse, Response

from app import branding
from app.config import Settings
from app.db.context import public_order_transaction
from app.domains.catalog import service as catalog_service
from app.domains.public.service import resolve_order_token, resolve_slug
from app.errors import AppError
from app.security import RESERVED_SLUGS

router = APIRouter(tags=["og"], include_in_schema=False)

_TITLE_RE = re.compile(r"<title>.*?</title>", re.IGNORECASE | re.DOTALL)
# Storefront slugs share one namespace with every first-party page. The
# canonical list lives in security.RESERVED_SLUGS; only server-owned file
# paths are added here.
_RESERVED_PREFIXES = RESERVED_SLUGS | {
    "healthz",
    "readyz",
    "assets",
    "static",
    "favicon.ico",
    "robots.txt",
}


@lru_cache(maxsize=4)
def _read_index(path: str, app_name: str) -> str:
    try:
        return Path(path).read_text(encoding="utf-8")
    except OSError:
        return (
            "<!doctype html><html lang=\"en\"><head>"
            f"<meta charset=\"utf-8\"><title>{html.escape(app_name)}</title></head>"
            "<body><div id=\"root\"></div></body></html>"
        )


def _with_runtime_head(page: str, settings: Settings) -> str:
    """Inject runtime branding before the SPA's head closes.

    The frontend image is built once and deployed to many environments, so the
    product name, legal identity and admin host cannot be Vite build-time
    variables. ``window.__APP_CONFIG__`` carries the public values to the SPA;
    the admin console origin stays a meta tag because navigation needs it early.
    """
    script = branding.config_script(settings)
    if "<head>" in page:
        # First in the head: the SPA bundle must never run before the config.
        page = page.replace("<head>", f"<head>\n  {script}", 1)
    elif "</head>" in page:
        page = page.replace("</head>", f"  {script}\n</head>", 1)
    else:
        return page
    if settings.admin_host:
        meta = (
            '<meta name="mystore-admin-host" '
            f'content="{html.escape(settings.admin_host, quote=True)}">'
        )
        page = page.replace("</head>", f"  {meta}\n</head>", 1)
    return page


def _with_title(page: str, title: str) -> str:
    """Replace the shell's build-time title with this deployment's name."""
    tag = f"<title>{html.escape(title)}</title>"
    if _TITLE_RE.search(page):
        return _TITLE_RE.sub(tag, page, count=1)
    if "</head>" not in page:
        return page
    return page.replace("</head>", f"  {tag}\n</head>", 1)


def _index_html(settings: Settings) -> str:
    # FRONTEND_DIST is the built SPA directory; the shell is its index.html.
    candidates = [Path(settings.frontend_dist) / "index.html"]
    if not Path(settings.frontend_dist).is_absolute():
        # FRONTEND_DIST is documented relative to the backend/ directory.
        candidates.append(
            Path(__file__).resolve().parents[2] / settings.frontend_dist / "index.html"
        )
    for candidate in candidates:
        if candidate.is_file():
            page = _read_index(str(candidate), settings.app_name)
            return _with_title(_with_runtime_head(page, settings), settings.app_name)
    page = _read_index("__missing__", settings.app_name)
    return _with_title(_with_runtime_head(page, settings), settings.app_name)


def spa_index(settings: Settings) -> str:
    """Raw prebuilt SPA shell (no injected meta) for non-OG client routes."""
    return _index_html(settings)


def landing_index(settings: Settings) -> HTMLResponse:
    """Public marketing page at "/": real title/description/canonical tags."""
    return _render(
        settings,
        title=f"{settings.app_name} - Run your whole shop from one page",
        description=(
            "Orders, khata, items and money for small Indian businesses. "
            "Share your own shop link - customers order without installing an app."
        ),
        image_url=None,
        canonical=f"{settings.public_base_url.rstrip('/')}/",
    )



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


def _og_title(settings: Settings, title: str) -> str:
    """Every share preview credits the app: ``{title} | Powered by {app}``.

    Titles that already carry the credit, and the app's own brand-led
    landing title (``{app} - …``, where og:site_name is the credit), are
    left untouched so the credit never appears twice.
    """
    powered_by = f"Powered by {settings.app_name}"
    if powered_by in title or title == settings.app_name:
        return title
    if title.startswith(f"{settings.app_name} -"):
        return title
    return f"{title} | {powered_by}"


def _render(
    settings: Settings,
    *,
    title: str,
    description: str,
    image_url: str | None,
    canonical: str | None = None,
    noindex: bool = False,
) -> HTMLResponse:
    title = _og_title(settings, title)
    tags = [
        '<meta property="og:type" content="website">',
        f'<meta property="og:title" content="{_escape(title)}">',
        f'<meta property="og:description" content="{_escape(description)}">',
        f'<meta property="og:site_name" content="{_escape(settings.app_name)}">',
        f'<meta name="twitter:title" content="{_escape(title)}">',
        f'<meta name="twitter:description" content="{_escape(description)}">',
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


# Fixed label vocabulary - free text from the URL must never reach meta tags.
_HIGHLIGHT_TAGS: dict[str, str] = {
    "special": "Today's Special",
    "new": "Just Added",
    "picked": "Picked for You",
    "offer": "Featured",
}


def highlight_slugs(raw: str | None, limit: int = 3) -> list[str]:
    """At most `limit` clean, de-duplicated item slugs from the `hi` param."""
    if not raw:
        return []
    seen: set[str] = set()
    out: list[str] = []
    for part in raw.split(","):
        slug = part.strip()[:80]
        if not slug or slug in seen:
            continue
        seen.add(slug)
        out.append(slug)
        if len(out) >= limit:
            break
    return out


def highlight_label(raw: str | None) -> str | None:
    """Only the known tag words are accepted; anything else is ignored."""
    if not raw:
        return None
    return _HIGHLIGHT_TAGS.get(raw.strip().lower())


def _price_label(item: dict[str, Any]) -> str:
    """Never interpolate None or a fake ₹0 into a WhatsApp preview."""
    pricing_mode = item.get("pricing_mode") or "fixed"
    variant_prices = [
        int(variant["price_paise"])
        for variant in item.get("variants") or []
        if variant.get("is_active", True) and variant.get("price_paise") is not None
    ]
    base = min(variant_prices) if variant_prices else item.get("base_price_paise")
    if pricing_mode == "ask_price" or base is None:
        return "Ask for Price"
    label = _format_inr(int(base))
    if pricing_mode == "starts_from" or len(variant_prices) > 1:
        return f"Starts from {label}"
    if int(base) == 0:
        return "Free"
    return label


@router.get("/{slug}", include_in_schema=False)
async def storefront_og(request: Request, slug: str) -> Response:
    settings: Settings = request.app.state.settings
    if _is_reserved(slug):
        raise AppError(404, "STOREFRONT_NOT_FOUND", "Page not found", "Check the link.")
    resolved = await resolve_slug(request.app.state.pools.runtime, slug, require_live=False)
    if resolved["is_redirect"]:
        return RedirectResponse(
            url=f"/{resolved['current_slug']}", status_code=301
        )
    catalog = await catalog_service.public_catalog(
        request.app.state.pools.runtime, resolved["merchant_id"], settings
    )
    merchant = catalog["merchant"]
    storefront = catalog["storefront"]

    # Highlighted share: /shop?hi=item-a,item-b&tag=special&v=abcd
    wanted = highlight_slugs(request.query_params.get("hi"))
    picked: list[dict[str, Any]] = []
    if wanted:
        by_slug = {item["slug"]: item for item in catalog.get("items", [])}
        picked = [by_slug[item_slug] for item_slug in wanted if item_slug in by_slug]
    label = highlight_label(request.query_params.get("tag"))

    if picked:
        prefix = label or "Highlighted"
        title = (
            f"{prefix}: {picked[0]['name']} ({_price_label(picked[0])})"
            f" · {merchant['display_name']}"
            if len(picked) == 1
            else f"{prefix} at {merchant['display_name']}"
        )
        description = (
            ", ".join(f"{row['name']} ({_price_label(row)})" for row in picked)
            + f" · Browse the full catalog of {merchant['display_name']} on {settings.app_name}."
        )
        first_media = next(iter(picked[0].get("media") or []), None)
        image_url = _absolute_media(
            settings,
            (first_media.get("og_thumb_url") or first_media.get("url"))
            if first_media
            else storefront.get("logo_url"),
        ) or _absolute_media(settings, storefront.get("logo_url"))
    else:
        title = merchant["display_name"]
        description = (
            (storefront.get("tagline") or "").strip()
            or f"Shop {merchant['display_name']} online — pay by UPI, get instant order updates."
        )
        image_url = _absolute_media(settings, storefront.get("logo_url"))

    return _render(
        settings,
        title=title,
        description=description[:200],
        image_url=image_url,
        canonical=f"{settings.public_base_url.rstrip('/')}/{merchant['slug']}",
    )


@router.get("/{slug}/i/{item_slug}", include_in_schema=False)
async def item_og(
    request: Request, slug: str, item_slug: str
) -> Response:
    settings: Settings = request.app.state.settings
    if _is_reserved(slug):
        raise AppError(404, "STOREFRONT_NOT_FOUND", "Page not found", "Check the link.")
    resolved = await resolve_slug(request.app.state.pools.runtime, slug, require_live=False)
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
    price_label = _price_label(item)
    description = (
        (item.get("description") or "").strip()
        or f"{item['name']} at {merchant['display_name']}"
    )
    primary = next(iter(item.get("media") or []), None)
    image_url = (
        _absolute_media(settings, primary.get("og_thumb_url") or primary.get("url"))
        if primary
        else None
    )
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
