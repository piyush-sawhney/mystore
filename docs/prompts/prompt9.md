This specification prompt locks in the Python 3.14 + FastAPI + PostgreSQL 18 + React 19.3 PWA stack, monorepo structure, zero-Redis infrastructure, and the ₹0 WhatsApp Open Graph preview pipeline.
# Specification: Low-Cost, High-Volume Tech Stack & Monorepo Blueprint (Generic Micro-Business SaaS PWA)

## 1. Product & Infrastructure Context
Architect and scaffold the complete full-stack codebase, local development environment, CI/CD quality gates, and low-cost production deployment baseline for a mass-volume Indian micro-business SaaS PWA (micro-pricing: Free / ₹49/mo / ₹101/yr, zero-login public storefront, direct merchant UPI, stateless `wa.me`/SMS/Call workflows, viral storefront/footer branding, optional GST, and DPDP-ready privacy boundaries).

**Core Unit-Economics Mandate:**
- **Zero Redis** in v1 (PostgreSQL 18 handles `api_idempotency_keys`, rotating `user_sessions`, and `FOR UPDATE SKIP LOCKED` push queues).
- **Zero Node.js SSR Server** (pure static React 19.3 Vite PWA bundle + lightweight FastAPI/Edge Open Graph HTML injector for WhatsApp previews).
- **Zero Paid Messaging/SMS/Email Infrastructure** (native OS `wa.me`/`tel:`/`sms:` deep links + free browser VAPID Web Push + Google OAuth / Email-Password).
- **Zero Server Media Bandwidth** (client-side WebP compression <= 200 KB + direct-to-R2 presigned `PUT` uploads + immutable CDN caching).
- **Single Modest Linux VPS** (running PostgreSQL 18, PgBouncer, FastAPI API workers, and the Python background worker) behind Cloudflare Free DNS/CDN/WAF and Cloudflare R2.

---

## 2. Canonical Technology Stack & Version Targets

### A. Backend & Background Worker
- **Runtime:** Python `3.14+` managed with `uv` (`pyproject.toml` + lockfile). Leverage Python 3.14 native `uuid` (UUIDv7 alignment), `compression.zstd` (exports/backups), and PEP 750 template strings (`t"..."`) where supported.
- **Web Framework:** FastAPI (latest 3.14-compatible) + Pydantic v2 (strictly zero `pydantic.v1` legacy dependencies) + Uvicorn/Granian ASGI server.
- **Database Driver:** `psycopg` `3.3+` (`AsyncConnectionPool` + `psycopg_pool`) executing explicit parameterized SQL (no heavy ORM obscuring PostgreSQL 18 `RETURNING old.*, new.*`, `set_config(..., true)`, or RLS policies).
- **Auth & Crypto:** Argon2id password hashing (`argon2-cffi`), short-lived HS256/EdDSA JWT access tokens (15m, `{ sub, sid, exp }` only — NEVER embed roles or admin flags), `HttpOnly` rotating refresh cookies, and Google OAuth ID token verification.
- **Web Push:** Free VAPID Web Push (`pywebpush` or lightweight async VAPID sender) triggered by `app_worker`.
- **Object Storage Client:** `boto3` / lightweight S3v4 presigner (Cloudflare R2 compatible) strictly for 120-second presigned `PUT` generation, `HEAD` verification, and orphan cleanup.

### B. Database & Connection Pooling
- **Database:** PostgreSQL `18` (`DEFAULT uuidv7()`, `RETURNING old.*, new.*`, B-tree Skip Scan index consolidation, `VIRTUAL` vs. `STORED` generated columns, `btree_gist` `tstzrange` overlap indexing, `pg_trgm`, `pgcrypto`, `io_method = 'io_uring'` with `'worker'` fallback).
- **Pooler:** PgBouncer in `pool_mode = transaction` separating 3 least-privilege DB pools:
  1. `app_runtime` (`NOSUPERUSER NOBYPASSRLS`) -> Surfaces 1–4 (Auth, Storefront, Tracking, Workspace).
  2. `app_admin` (`NOSUPERUSER NOBYPASSRLS`, physically zero grants on end-customer PII/Khata/Orders tables) -> Surface 5 (`/api/v1/admin/*`).
  3. `app_worker` (`NOSUPERUSER NOBYPASSRLS`) -> Cron jobs (VAPID push dispatch, usage rollups, idempotency/orphan sweeps, Razorpay billing webhooks).
- **Migrations:** Raw sequential SQL migrations (`db/migrations/0001_*.sql` through `0012_*.sql`) executed via `dbmate` or Alembic raw-SQL revisions under the `app_migrator` role only.

### C. Frontend PWA (Mobile-First for Budget Android + iOS Safari)
- **Framework:** React `19.3` + TypeScript (`strict: true`) + Vite + React Compiler (`babel-plugin-react-compiler`).
- **PWA Engine:** `vite-plugin-pwa` (Workbox `injectManifest` strategy so custom VAPID `push` and `notificationclick` handlers coexist cleanly with content-hashed App Shell precaching).
- **Styling & Primitives:** Tailwind CSS v4 + headless accessible primitives (Radix UI or Base UI) — strictly avoid bloated UI suites (MUI, Ant Design) to keep the public storefront initial JS bundle under `90 KB` gzipped.
- **Routing & Code-Splitting:** React Router (or TanStack Router) with strict lazy-loaded route chunks isolating 4 separate bundles:
  1. `storefront` (`/:slug`, `/:slug/i/:itemSlug`) — ultra-lightweight, zero workspace/admin JS loaded.
  2. `order-tracking` (`/o/:publicToken`, `/o/:publicToken/bill`) — client-side UPI QR + printable receipt/GST invoice CSS (`@media print`).
  3. `workspace` (`/app/*`) — offline-tolerant merchant workspace.
  4. `admin` (`/admin/*` or dedicated admin subdomain) — isolated Founder Admin dashboard.
- **Client Data & Offline Layer:** TanStack Query v5 + `idb` (~1.5 KB IndexedDB wrapper) powering:
  - Tenant-scoped SWR read cache (`v1:<user_id>:<merchant_id>:<resource>`), wiped immediately on logout, `403`, or role downgrade.
  - Continuous form draft store (`drafts`) for Tier 3 online-required mutations.
  - Sequential FIFO Foreground Outbox (`outbox`) paired with React 19 `useOptimistic` and pre-generated `Idempotency-Key` headers (works identically on iOS Safari and Android).
- **Type-Safe API Client:** Auto-generated from FastAPI's OpenAPI 3.1 schema via `openapi-typescript` + `openapi-fetch` (zero manual DTO duplication between Python and TypeScript).

### D. Edge, Media & Observability
- **Edge & CDN:** Cloudflare Free tier (DNS, TLS, `Cache-Control: public, max-age=30, stale-while-revalidate=300` on `/api/v1/public/s/:slug/bootstrap`, coarse IP rate-limiting WAF rules).
- **Media Storage:** Cloudflare R2 behind `media.app.in` (`Cache-Control: public, max-age=31536000, immutable`, ₹0 egress).
- **Logging & Monitoring:** Structured JSON logs (`structlog`) with `request_id`, `merchant_id` (UUID only — zero PII/phones/names in logs), `access_mode`, and query duration; Prometheus/OpenTelemetry-compatible `/healthz` + `/readyz` endpoints.

---

## 3. Monorepo Directory Structure

```text
app/
├── db/
│   ├── migrations/              # Sequential PostgreSQL 18 SQL (0001..0012)
│   ├── verification/            # 0011 RLS & PG 18 EXPLAIN (ANALYZE) test suite
│   └── postgresql.conf          # Tuned PG 18 container config (io_uring, lock logging)
├── backend/
│   ├── pyproject.toml           # Python 3.14, uv, FastAPI, psycopg 3.3+, Pydantic v2, Ruff, Pytest
│   ├── src/app/
│   │   ├── main.py              # FastAPI app, RFC 9457 error handler, 5-surface router mounts
│   │   ├── config.py            # Typed Pydantic Settings (3 DB DSNs, R2, VAPID, OAuth)
│   │   ├── db/
│   │   │   ├── pools.py         # Separate AsyncConnectionPools: runtime, admin, worker
│   │   │   └── context.py       # PgBouncer-safe set_config(..., true) context managers
│   │   ├── middleware/
│   │   │   ├── auth.py          # Bearer JWT + live merchant_members / is_platform_admin checks
│   │   │   ├── rbac.py          # 32-key static ROLE_PERMISSIONS + redactDtoForRole
│   │   │   └── idempotency.py   # Zero-Redis PostgreSQL 18 Idempotency-Key middleware
│   │   ├── domains/
│   │   │   ├── auth/            # Google OAuth, Argon2id, rotating sessions, push subscriptions
│   │   │   ├── merchants/       # Onboarding, slug history, team invites, settings
│   │   │   ├── catalog/         # 4-axis items, variants, modifiers, stock, slot engine, R2 presign
│   │   │   ├── customers/       # Directory, E.164 normalize, immutable Khata, deadlock-safe merge
│   │   │   ├── orders/          # Storefront submit, GST math, invoice lock, claims, recurring
│   │   │   ├── money_tasks/     # Cashflow/profit SQL, soft-void entries, repeating tasks, today queue
│   │   │   └── admin/           # Surface 5 metadata-only queries + audited founder ops (app_admin pool)
│   │   ├── og_injector.py       # Lightweight HTML meta injector for WhatsApp link previews
│   │   └── worker/
│   │       ├── runner.py        # Lightweight async scheduler (no Celery/Redis)
│   │       └── jobs/            # VAPID push dispatch, usage rollups, idempotency/orphan sweeps
│   └── tests/                   # pytest + httpx black-box API & PostgreSQL 18 RLS integration tests
├── frontend/
│   ├── package.json             # React 19.3, Vite, TypeScript, Tailwind v4, vite-plugin-pwa, idb
│   ├── vite.config.ts           # Manual chunk splitting (storefront vs tracking vs workspace vs admin)
│   ├── src/
│   │   ├── api/                 # Generated openapi-typescript types + fetch client with auto-refresh
│   │   ├── sw.ts                # Workbox precache + Storefront SWR + VAPID push/badge handler
│   │   ├── offline/             # IndexedDB cacheStore, draftStore, FIFO outboxStore + security wipe
│   │   ├── lib/
│   │   │   ├── customerLinks.ts # Stateless wa.me / tel: / sms: / Web Share builders + locked branding
│   │   │   ├── templates.ts     # EN / Hinglish / HI presets + JSONB override interpolation
│   │   │   ├── imageCompress.ts # Client-side Canvas WebP <= 200 KB compressor + EXIF strip
│   │   │   └── money.ts         # Paise formatting (₹1,25,000), IST date/timezone helpers
│   │   └── features/            # storefront/, tracking/, workspace/, admin/, auth/
└── infra/
    ├── compose.yml              # Hardened local/prod stack (PG 18, PgBouncer, API, Worker, Caddy/Traefik)
    ├── Dockerfile.backend       # Multi-stage Python 3.14 slim, non-root, read_only compatible
    └── Dockerfile.frontend      # Static Vite build output served via edge/reverse proxy

4. The ₹0 WhatsApp Open Graph Preview Injector (No Next.js SSR)
Because WhatsApp's crawler does not execute JavaScript, serving an empty SPA index.html breaks viral storefront and item preview cards. Implement og_injector.py (or an equivalent Cloudflare Worker HTMLRewriter) for ONLY the 3 public entry routes:
 * GET /{slug} -> Calls app.resolve_merchant_by_slug(slug) (301 on historical slug), injects <title>, og:title (display_name), og:description (tagline), og:image (logo_key/banner_key via media.app.in), and og:site_name into the prebuilt static index.html. Cache public, max-age=60, stale-while-revalidate=300.
 * GET /{slug}/i/{item_slug} -> Injects item name, formatted price, short description, and primary item WebP photo from catalog_item_media.
 * GET /o/{public_token} -> Injects generic safe preview ("Order #<order_number> • <merchant_display_name>") with noindex, nofollow and Cache-Control: private, no-store — NEVER leak buyer PII, phone numbers, or line-item details into OG meta tags.
All other routes (/app/*, /admin/*, /join/*) serve the static SPA index.html directly from CDN/reverse proxy with zero backend HTML rendering.
5. Security Hardening & CI/CD Baseline
 * Container Hardening: Run backend and worker containers non-root with cap_drop: [ALL], read_only: true (writable /tmp only), and no-new-privileges: true. Never expose PostgreSQL 18 or PgBouncer publicly.
 * Admin Isolation: Mount /api/v1/admin/* exclusively when ADMIN_HOST matches and verify network allowlist (e.g., Tailscale/Cloudflare Access) + live users.is_platform_admin = true + MFA.
 * Automated CI Quality Gates (GitHub Actions):
   * Backend: ruff check, ruff format --check, mypy / pyright, pip-audit, semgrep, pytest against a live PostgreSQL 18 service container running migrations 0001–0012 + 0011 RLS isolation assertions.
   * Contract Sync Check: Export OpenAPI 3.1 JSON from FastAPI and verify generated frontend/src/api/schema.d.ts has zero uncommitted drift.
   * Frontend: tsc --noEmit, ESLint, vitest (testing customerLinks.ts, templates.ts, money.ts, and IndexedDB outbox), production vite build with a bundle-size budget check ensuring the public storefront entry stays under 90 KB gzipped.
6. Deliverables Requested
Please generate:
 * Complete backend/pyproject.toml (Python 3.14, FastAPI, Pydantic v2, psycopg 3.3+, Ruff, Pytest) and frontend/package.json + vite.config.ts (React 19.3, React Compiler, Tailwind v4, vite-plugin-pwa, strict 4-bundle code splitting).
 * Core backend wiring files:
   * db/pools.py & db/context.py (3-pool AsyncConnectionPool setup + PgBouncer-safe set_config(..., true) transaction context managers).
   * og_injector.py (safe HTML escaping, 3 public route handlers, strict zero-PII rule on /o/{token}).
   * worker/runner.py (lightweight async cron loop without Redis/Celery).
 * Frontend OpenAPI client generation script (npm run gen:api) and src/offline/db.ts (idb schema for cache, drafts, and outbox with role/logout security wipe).
 * Hardened infra/compose.yml, infra/Dockerfile.backend, and .github/workflows/ci.yml enforcing linting, security audits, OpenAPI drift checks, PG 18 RLS tests, and storefront bundle-size budgets.

---

<ElicitationsGroup message="With the complete tech stack prompt ready alongside all 7 domain specs, what would you like to do next?">
  <Elicitation label="Design the SaaS Billing & Razorpay UPI AutoPay spec prompt" query="Let's complete the final remaining module: write the specification prompt for SaaS Billing (merchant_subscriptions lifecycle, Razorpay UPI AutoPay webhooks for ₹49/mo and ₹101/yr plans, plan_limits enforcement including show_platform_branding, and gentle grace-period downgrade rules)."/>
  <Elicitation label="Generate runnable PostgreSQL 18 SQL migrations (0001–0012)" query="Start generating the complete, runnable PostgreSQL 18 SQL migrations for this stack—starting with 0001_extensions_roles_and_helpers.sql, 0008_cross_domain_fks.sql, 0009_security_definer_resolvers.sql, 0010_rls_policies_and_grants.sql, and 0012_api_idempotency_and_admin_telemetry.sql."/>
  <Elicitation label="Compile a master implementation roadmap & prompt index" query="Give me a clean, ordered implementation roadmap showing the exact sequence to feed these specification prompts to a coding agent from Day 1 scaffold to production launch."/>
</ElicitationsGroup>
<ElicitationsGroup message="Talk about this with Gemini Live">
<Elicitation label="Try a real-time voice conversation" query="Try a real-time voice conversation" query_intent="OPEN_LIVE_MODE" />
</ElicitationsGroup>