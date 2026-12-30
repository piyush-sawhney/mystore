# Testing

> **In plain words:** we check the software at several levels - tiny pieces in
> isolation, the whole server against a real database, and the running product
> from the outside over HTTP. Each level catches a different kind of mistake.

## The test pyramid

```mermaid
flowchart TB
    subgraph fastest["Fast, run on every change"]
        U["Backend unit tests<br/>tests/unit · 73 passing"]
        F["Frontend typecheck + build<br/>+ public-route JS budget"]
    end
    subgraph realdb["Needs a real PostgreSQL"]
        I["Backend integration tests<br/>tests/integration · 2 tests"]
        V["RLS / PG19 verification SQL<br/>db/verification"]
        B["Black-box API suite<br/>api-tests · 41 passing"]
    end
    subgraph deploy["After a deployment"]
        P["Production sanity<br/>read-only, prod_sanity marker"]
    end
    fastest --> realdb --> deploy
```

| Layer | Location | Tool | Needs a server/DB? | Catches |
|---|---|---|---|---|
| Backend unit | `tests/unit/` | pytest | No | Pure logic: totals, GST, slots, RBAC map, entitlements, security helpers |
| Backend integration | `tests/integration/` | pytest + httpx ASGI | PostgreSQL with migrations | Wiring: routes, auth, RLS context, real SQL |
| RLS verification | `backend/db/verification/` | psql | PostgreSQL | Cross-tenant leaks, privilege mistakes, immutability, PG19 features |
| Black-box API | `api-tests/` | pytest + httpx | Running API | The product as a customer/merchant actually sees it |
| Frontend | `frontend/` | tsc + Vite | No | Broken imports, type drift, PWA build, bundle bloat |
| Production sanity | `api-tests/tests/sanity/` | pytest + httpx | Live production | Deploy health, public pages, admin access - read-only |

## Backend unit tests

```bash
cd backend
pytest
```

Runs everything under `tests/`; integration tests self-skip without a database.
They cover the pure decision-making code:

- order totals and GST splits (`test_totals.py`)
- slot generation from opening hours, blocked times and bookings (`test_slots.py`)
- role → permission map (`test_rbac.py`)
- plan entitlement ladder (`test_entitlements.py`)
- phone/GSTIN/UPI/money helpers (`test_security.py`)

Lint is part of the gate:

```bash
cd backend
ruff check src ../tests
```

## Backend integration tests (real database)

These drive the FastAPI app in-process against a real PostgreSQL, but only when
you opt in:

```bash
cd backend
export MYSTORE_INTEGRATION=1
export DATABASE_URL_RUNTIME='postgresql://app_runtime:app_runtime@localhost:55432/mystore'
export DATABASE_URL_WORKER='postgresql://app_worker:app_worker@localhost:55432/mystore'
export DATABASE_URL_ADMIN='postgresql://app_admin:app_admin@localhost:55432/mystore'
pytest ../tests/integration
```

The database must have all migrations applied (see
[Development](../04-local-development.md#2-quick-start)). The tests use random tenants and are
safe to re-run.

## RLS and PostgreSQL 19 verification

The database is the last line of defence, so its isolation rules have their own
runnable proof:

```bash
# With PostgreSQL running in Docker (no local psql needed):
docker compose -f infra/compose.yml exec -T db \
  psql -v ON_ERROR_STOP=1 -U postgres -d mystore \
  < backend/db/verification/0011_rls_and_pg19_verification.sql
```

It runs one big transaction (rolled back at the end) and asserts, among other
things:

- with no request context, tenant tables return **zero rows** (fail closed);
- shop A cannot see shop B's customers or orders;
- the public storefront cannot see internal items, customers or finance data;
- the public order context sees only its own order;
- Khata entries cannot be updated or deleted;
- the last owner cannot be removed;
- an invoiced order cannot be edited;
- PG 18's `RETURNING old.*, new.*` gives stock before/after in one round trip.

## Black-box API suite

This is the suite the product owner would run against a deployed environment.
It imports nothing from `backend/` and never touches the database - only HTTP.

```bash
cd api-tests
uv sync                      # or use the existing .venv
cp .env.example .env
```

Start the API first (see [Development](../04-local-development.md)), then:

```bash
# local / dev / test: full suite
TEST_ENV=local \
API_BASE_URL=http://127.0.0.1:8000 \
WEB_BASE_URL=http://127.0.0.1:8000 \
pytest -q

# in parallel (each worker gets its own run_id)
pytest -q -n 4
```

Expected locally: **56 passed, 6 skipped** when `WEBHOOK_TEST_SECRET` matches the
server's `RAZORPAY_WEBHOOK_SECRET` (otherwise the signed-webhook tests skip as
well). The other skips are 5 production-sanity tests (they need
`TEST_ENV=prod`) and the admin privacy check (needs `ADMIN_API_TOKEN`).

### What it covers

| Folder | Tests |
|---|---|
| `auth_team/` | Register/login/me, duplicate email, problem-document errors, refresh rotation and replay rejection, logout revocation, invite preview/accept/replay, email-locked invites, staff permission matrix, last-owner protection |
| `public_surface/` | Storefront bootstrap firewall, slug 301 redirects, OG HTML with no PII, public order requests + tracking, blocked customers, concurrent double-booking (exactly one 201), Digital Parchi payment claim → verify → digital delivery unlock, claim cap, printable bill route |
| `workspace_ops/` | Item variants, atomic stock, price updates, archive, presign validation, phone normalization, Khata math and reversal, customer delete guard, block, reminder URL, order stock/Khata/payment/invoice lock, cancel restore, GST CGST+SGST vs IGST, cashflow and profit, repeating-task rollover |
| `platform_infra/` | Idempotency replay + payload mismatch + concurrency, plan ladder, checkout, Razorpay signature/replay + signed capture settlement, ZIP export, admin auth/privacy, prod write guard |
| `security/` | Merchant A vs B across every workspace surface, and resource-id probing |
| `sanity/` | Read-only production checks |

### Production sanity mode

After a deploy you can run the safe subset against production:

```bash
TEST_ENV=prod \
API_BASE_URL=https://api.app.in \
WEB_BASE_URL=https://app.in \
ADMIN_BASE_URL=https://admin.app.in \
pytest -q -m prod_sanity
```

Two independent locks make this safe:

1. **Collection gate:** with `TEST_ENV=prod`, every test without the
   `prod_sanity` marker is skipped; in any other environment the sanity tests
   are skipped.
2. **Transport firewall:** the `ApiClient` refuses `POST`, `PUT`, `PATCH` and
   `DELETE` before they reach the network. The only allowlisted write is the
   synthetic canary refresh-token rotation. A test proves the guard locally.

Optional canary settings (`CANARY_SLUG`, `ADMIN_API_TOKEN`, ...) enable the
storefront and admin checks; without them those two tests skip.

### How the fixtures stay safe

- Each run gets a unique `run_id` (worker-scoped under xdist), so parallel CI
  runs never collide.
- Every test registers its own synthetic merchant and users.
- A LIFO `CleanupRegistry` reverses what it can through the public API
  (archive items, cancel orders, revoke invites, deactivate staff, log out)
  even when a test fails.
- There is deliberately no "delete merchant" endpoint, so the isolated
  merchant row remains - harmless, tagged, and never visible to other tenants.

## Frontend checks

```bash
cd frontend
npm run typecheck   # strict TypeScript, no emit
npm run build       # typecheck + Vite + PWA service worker
node scripts/check-bundle-budget.mjs
```

The budget script reads Vite's manifest and enforces **90 KB gzip** for each
public route's own JS graph (storefront, tracking, printable bill), keeping the
public pages fast on a budget phone. The always-loaded app shell is reported
separately.

## Continuous integration

`.github/workflows/ci.yml` runs four jobs on every push/PR:

| Job | What it does |
|---|---|
| **Backend lint & unit tests** | ruff + pytest |
| **Frontend typecheck, build & bundle budget** | tsc, Vite build, budget script, `npm audit` |
| **OpenAPI & generated client drift** | regenerates `openapi.json` and `schema.d.ts`, fails if they differ from git |
| **PostgreSQL 19 RLS & API integration** | boots postgres:19, applies migrations, sets role passwords, runs the RLS verification SQL, backend integration tests, then starts uvicorn and runs the whole black-box suite |
| **Dependency security audit** | `pip-audit` and `npm audit --omit=dev` |

## Writing a new test

Pick the lowest level that can catch the bug:

1. **Pure rule** (price math, slot logic) → `tests/unit/` with pytest.
2. **SQL, RLS or transaction behaviour** → `tests/integration/` or the
   verification SQL.
3. **A user-visible flow** → `api-tests/tests/<area>/`, using the fixtures:
   ```python
   def test_owner_can_see_their_new_item(owner, create_item):
       item = create_item(name="Filter Coffee", base_price_paise=4000)
       listed = owner.client.get(
           f"/api/v1/m/{owner.merchant_id}/catalog/items", expected=200
       ).json()
       assert item["id"] in {row["id"] for row in listed["items"]}
   ```
4. **Every fix for a real bug** should add the test that would have caught it.

## Troubleshooting

| Symptom | Fix |
|---|---|
| `httpx.ConnectError: Connection refused` | Nothing is listening at `API_BASE_URL`. Start uvicorn or point the variable at a running server. |
| Integration tests show as `s` (skipped) | Set `MYSTORE_INTEGRATION=1` and all three `DATABASE_URL_*`. |
| `Database does not match the schema` errors | Apply all migrations to that database. |
| Black-box tests fail right after a write | Rare read-after-write timing: the client already polls with `wait_for_status`/`eventually`; rerun to confirm, and report if it persists. |
| `WEBHOOK_TEST_SECRET not set` skip | Start the API with `RAZORPAY_WEBHOOK_SECRET=...` and export the same value as `WEBHOOK_TEST_SECRET`. |
| `ADMIN_API_TOKEN not configured` skip | Expected unless you provide a platform admin token. |
