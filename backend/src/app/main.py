from __future__ import annotations

from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import (
    FileResponse,
    HTMLResponse,
    JSONResponse,
    PlainTextResponse,
    Response,
)
from fastapi.staticfiles import StaticFiles
from psycopg import errors as pg_errors

from app import branding, og_injector
from app.config import Settings, get_settings
from app.db.pools import DatabasePools, build_pools
from app.domains.admin.router import router as admin_router
from app.domains.auth.router import router as auth_router
from app.domains.billing import webhook as billing_webhook
from app.domains.billing.router import (
    public_router as billing_public_router,
)
from app.domains.billing.router import (
    workspace_router as billing_workspace_router,
)
from app.domains.bookings.router import (
    workspace_router as bookings_workspace_router,
)
from app.domains.catalog.router import (
    public_router as catalog_public_router,
)
from app.domains.catalog.router import (
    workspace_router as catalog_workspace_router,
)
from app.domains.customers.router import router as customers_router
from app.domains.merchants.router import (
    invite_router,
    onboarding_router,
)
from app.domains.merchants.router import (
    public_router as merchants_public_router,
)
from app.domains.merchants.router import (
    workspace_router as merchants_workspace_router,
)
from app.domains.money_tasks.router import router as money_tasks_router
from app.domains.orders.router import (
    public_router as orders_public_router,
)
from app.domains.orders.router import (
    workspace_router as orders_workspace_router,
)
from app.errors import configure_logging, register_exception_handlers
from app.middleware.idempotency import IdempotencyMiddleware
from app.middleware.request_context import RequestContextMiddleware

SPA_PREFIXES = ("app", "admin", "join", "tools")
# First-party client routes outside the prefixed groups. Keep in sync with
# frontend/src/App.tsx and security.RESERVED_SLUGS.
SPA_PAGES = (
    "login",
    "signup",
    "forgot-password",
    "reset-password",
    "verify-email",
    "onboarding",
    "start",
    "pricing",
    "privacy",
    "terms",
    "refund-policy",
    "shipping-policy",
    "contact",
    "faq",
)


@asynccontextmanager
async def lifespan(app: FastAPI):
    settings: Settings = app.state.settings
    configure_logging(settings.log_level)
    pools: DatabasePools | None = getattr(app.state, "pools", None)
    owns_pools = pools is None
    if owns_pools:
        pools = build_pools(settings)
        app.state.pools = pools
    if owns_pools:
        await pools.open()
    try:
        yield
    finally:
        if owns_pools:
            await pools.close()


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or get_settings()
    settings.ensure_production_safe()
    app = FastAPI(
        title=f"{settings.app_name} API",
        version="1.0.0",
        description="Multi-tenant micro-business SaaS backend (India-first).",
        lifespan=lifespan,
        docs_url="/api/v1/docs" if settings.app_env != "production" else None,
        redoc_url=None,
        openapi_url="/api/v1/openapi.json",
    )
    app.state.settings = settings

    # Order matters: last added is outermost. CORS must wrap errors and preflight.
    app.add_middleware(RequestContextMiddleware)
    app.add_middleware(IdempotencyMiddleware)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type", "Idempotency-Key", "X-Request-ID"],
        expose_headers=["X-Request-ID", "Idempotency-Replayed"],
        max_age=600,
    )

    register_exception_handlers(app)

    @app.exception_handler(pg_errors.OperationalError)
    async def _db_unavailable(request: Request, exc: pg_errors.OperationalError) -> JSONResponse:
        return JSONResponse(
            status_code=503,
            media_type="application/problem+json",
            content={
                "type": f"{settings.public_base_url.rstrip('/')}/errors/database_unavailable",
                "title": "Service temporarily unavailable",
                "status": 503,
                "detail": "The database is not reachable. Retry shortly.",
                "code": "DATABASE_UNAVAILABLE",
                "instance": request.url.path,
            },
        )

    @app.get("/healthz", tags=["ops"])
    async def healthz() -> dict[str, str]:
        return {"status": "ok"}

    @app.get("/readyz", tags=["ops"])
    async def readyz(request: Request) -> JSONResponse:
        pools: DatabasePools = request.app.state.pools
        try:
            async with pools.runtime.connection() as conn:
                await conn.execute("SELECT 1")
        except Exception:  # noqa: BLE001 - readiness must report, never raise
            return JSONResponse(
                status_code=503,
                content={"status": "degraded", "database": "down"},
            )
        return JSONResponse(content={"status": "ready", "database": "up"})

    api_prefix = settings.api_prefix
    app.include_router(auth_router, prefix=api_prefix)
    app.include_router(onboarding_router, prefix=api_prefix)
    app.include_router(invite_router, prefix=api_prefix)
    app.include_router(merchants_workspace_router, prefix=api_prefix)
    app.include_router(merchants_public_router, prefix=api_prefix)
    app.include_router(bookings_workspace_router, prefix=api_prefix)
    app.include_router(catalog_workspace_router, prefix=api_prefix)
    app.include_router(catalog_public_router, prefix=api_prefix)
    app.include_router(customers_router, prefix=api_prefix)
    app.include_router(orders_workspace_router, prefix=api_prefix)
    app.include_router(orders_public_router, prefix=api_prefix)
    app.include_router(money_tasks_router, prefix=api_prefix)
    app.include_router(billing_workspace_router, prefix=api_prefix)
    app.include_router(billing_public_router, prefix=api_prefix)
    app.include_router(billing_webhook.router, prefix=api_prefix)
    app.include_router(admin_router, prefix=api_prefix)

    dist = Path(settings.frontend_dist)
    if not dist.is_absolute():
        # FRONTEND_DIST is documented relative to the backend/ directory.
        dist = Path(__file__).resolve().parents[2] / dist

    def _spa() -> HTMLResponse:
        return HTMLResponse(
            og_injector.spa_index(settings),
            headers={"Cache-Control": "no-cache"},
        )

    @app.get("/", include_in_schema=False)
    async def root() -> HTMLResponse:
        return og_injector.landing_index(settings)

    # Indexable public pages. The workspace, parchis (/o/*) and admin are
    # deliberately excluded; per-shop storefront URLs are user-generated and
    # are added here once they can be resolved safely without a tenant context.
    public_pages = (
        "",
        "pricing",
        "faq",
        "tools",
        "tools/upi-bill-maker",
        "tools/shop-qr-poster",
        "privacy",
        "terms",
        "refund-policy",
        "shipping-policy",
        "contact",
    )

    @app.get("/robots.txt", include_in_schema=False)
    async def robots_txt() -> PlainTextResponse:
        base = settings.public_base_url.rstrip("/")
        return PlainTextResponse(
            "User-agent: *\n"
            "Allow: /\n"
            "Disallow: /app\n"
            "Disallow: /admin\n"
            "Disallow: /api\n"
            "Disallow: /join\n"
            "Disallow: /o/\n"
            f"Sitemap: {base}/sitemap.xml\n"
        )

    @app.get("/sitemap.xml", include_in_schema=False)
    async def sitemap_xml() -> PlainTextResponse:
        base = settings.public_base_url.rstrip("/")
        entries = "".join(
            f"  <url><loc>{base}/{page}</loc></url>\n" for page in public_pages
        )
        return PlainTextResponse(
            '<?xml version="1.0" encoding="UTF-8"?>\n'
            '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
            f"{entries}"
            "</urlset>\n",
            media_type="application/xml",
        )

    for page in SPA_PAGES:
        app.add_api_route(
            f"/{page}",
            lambda: _spa(),
            methods=["GET"],
            include_in_schema=False,
        )

    for prefix in SPA_PREFIXES:
        # Exact and nested paths: /app and /app/orders both boot the SPA.
        app.add_api_route(
            f"/{prefix}",
            lambda: _spa(),
            methods=["GET"],
            include_in_schema=False,
        )
        app.add_api_route(
            f"/{prefix}/{{path:path}}",
            lambda: _spa(),
            methods=["GET"],
            include_in_schema=False,
        )
    app.add_api_route(
        "/o/{token}/bill",
        lambda: _spa(),
        methods=["GET"],
        include_in_schema=False,
    )

    @app.get("/manifest.webmanifest", include_in_schema=False)
    async def manifest_webmanifest(request: Request) -> Response:
        # Served from settings, not from dist: one image, many stages. The
        # built manifest supplies icons/shortcuts; the name is per deployment.
        # On the admin host this is the founder-console install identity.
        return Response(
            content=branding.manifest_json(settings, dist, request.url.hostname),
            media_type="application/manifest+json",
            headers={"Cache-Control": "no-cache"},
        )

    assets_dir = dist / "assets"
    if assets_dir.is_dir():
        app.mount("/assets", StaticFiles(directory=assets_dir), name="assets")

    # Static PWA and brand files live at the dist root, not under /assets.
    # Without these routes the service worker and icons 404 in production.
    def _dist_file(name: str):
        async def serve() -> FileResponse:
            path = dist / name
            if not path.is_file():
                raise HTTPException(status_code=404)
            return FileResponse(path)

        return serve

    # manifest.webmanifest is a dynamic route above (runtime branding).
    for name in (
        "sw.js",
        "favicon.svg",
        "favicon.ico",
        "apple-touch-icon.png",
    ):
        app.add_api_route(
            f"/{name}", _dist_file(name), methods=["GET"], include_in_schema=False
        )

    icons_dir = dist / "icons"
    if icons_dir.is_dir():
        app.mount("/icons", StaticFiles(directory=icons_dir), name="icons")

    # Local-first media: the same public URL shape R2 would serve, backed by
    # disk unless MEDIA_STORAGE=r2 is configured.
    if settings.media_storage == "local":
        media_dir = settings.local_media_path
        media_dir.mkdir(parents=True, exist_ok=True)
        app.mount("/media", StaticFiles(directory=media_dir), name="media")

    # The 3 public OG entry routes must be registered last so real API/static
    # paths always win. `/{slug}` is the final catch-all by design.
    app.include_router(og_injector.router)

    return app


app = create_app()
