# Specification: External Black-Box Python API Test Suite (Local, Dev/Test & Safe Production Sanity)

## 1. Architectural Context & Testing Philosophy
Design and implement a standalone, black-box HTTP API test suite in **Python 3.14** using **`pytest`** and **`httpx`** that validates the entire multi-tenant micro-business SaaS from the outside over real HTTP/HTTPS requests—requiring zero internal application imports, zero direct database access, and zero server-side test hooks.

The suite must operate safely across four target environments controlled via environment variables (`TEST_ENV=local|dev|test|prod`):
- **`local` / `dev` / `test`:** Executes the full end-to-end functional, security, RBAC/RLS isolation, concurrency, idempotency, Open Graph HTML preview, webhook, and billing test suite using isolated synthetic merchants tagged with a unique `run_id` and guaranteed `yield`-fixture cleanup.
- **`prod` (Production Sanity Mode):** Executes **strictly non-destructive, read-only sanity checks** (`@pytest.mark.prod_sanity`) against live production (`https://api.app.in`, `https://app.in`, `https://admin.app.in`) after every deployment—enforced by both pytest marker filtering AND a **hard HTTP transport firewall** that blocks any accidental `POST`, `PUT`, `PATCH`, or `DELETE` call (except an explicitly allowlisted synthetic canary token refresh) so production data, Khata ledgers, and Founder Admin metrics can never be polluted.

---

## 2. Tech Stack, Project Layout & Environment Configuration

### A. Tooling & Dependencies (`api-tests/pyproject.toml`)
- **Python:** `3.14+` managed via `uv`
- **Core Packages:**
  - `pytest>=8.4` (`--strict-markers`, `--strict-config`, `--import-mode=importlib`)
  - `httpx>=0.28` (HTTP/2 enabled, explicit connect/read timeouts, custom event hooks for request/response trace capture on failure and prod write-blocking)
  - `pydantic>=2.11` (strict response schema & RFC 9457 Problem Details contract assertions)
  - `pytest-xdist` (optional parallel worker execution in `dev`/`test` with worker-scoped `run_id` isolation)
  - `pytest-timeout` (hard 15s per-test timeout so hung connections never stall CI/CD)

### B. Directory Structure
```text
api-tests/
├── pyproject.toml                  # pytest markers, timeouts, strict config
├── .env.example                    # Base URLs, canary credentials, webhook test secret
├── src/api_tests/
│   ├── config.py                   # Pydantic Settings (TEST_ENV, API_BASE_URL, WEB_BASE_URL, ADMIN_BASE_URL, canary vars)
│   ├── client.py                   # ApiClient wrapper over httpx.Client (Prod Write Guard, RFC 9457 parser, failure trace dump)
│   ├── contracts.py                # Pydantic v2 response models (ProblemDetails, PageResponse, StorefrontBootstrap, PublicOrder, etc.)
│   └── cleanup.py                  # LIFO cleanup registry (archive items, cancel orders, revoke invites, deactivate staff, logout)
└── tests/
    ├── conftest.py                 # Env gate hook, run_id generator, auth/merchant/role session fixtures
    ├── sanity/
    │   └── test_prod_sanity.py     # @pytest.mark.prod_sanity (safe read-only post-deploy checks)
    ├── auth_team/
    │   ├── test_auth_sessions.py   # Register, login, JWT claim hygiene, refresh rotation + replay revocation
    │   └── test_invites_rbac.py    # WhatsApp invite tokens, email restriction, 5-domain RBAC matrix, last-owner lock
    ├── public_surface/
    │   ├── test_storefront.py      # Bootstrap DTO firewall, slug 301 redirect, OG WhatsApp HTML meta tags, permanent branding
    │   ├── test_slots_orders.py    # Slot availability, concurrent double-booking 409, blocklist & spam cap
    │   └── test_digital_parchi.py  # /o/:token tracking, gated digital delivery unlock, UPI payment claims cap, printable bill
    ├── workspace_ops/
    │   ├── test_catalog_media.py   # 4-axis items, variants, atomic stock, R2 presign WebP/size validation
    │   ├── test_customers_khata.py # E.164 normalization, immutable Khata, 1-tap void reversal, customer merge
    │   ├── test_orders_billing.py  # Confirm -> edit -> GST invoice finalize -> post-invoice immutability lock
    │   └── test_money_tasks.py     # Cashflow vs Est. Profit math (no COGS double-count), soft-void, repeating task rollover
    ├── platform_infra/
    │   ├── test_idempotency.py     # Zero-Redis Idempotency-Key replay, payload mismatch 422, concurrent 409
    │   ├── test_saas_billing.py    # Shagun ladder (₹111/qtr, ₹301/qtr + ₹50 seat), Razorpay HMAC webhook, 1-tap ZIP export
    │   └── test_admin_privacy.py   # /api/v1/admin/* isolation, zero end-customer PII exposure, audited suspend/unsuspend
    └── security/
        └── test_tenant_isolation.py # Cross-tenant Merchant A vs Merchant B matrix across all workspace endpoints