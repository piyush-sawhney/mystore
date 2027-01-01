# Local development

> **In plain words:** the backend is a Python web server, the frontend is a
> React web app, and PostgreSQL is the notebook they share. The easiest setup
> is to let Docker run PostgreSQL 19 while Python and Node run directly on
> your machine - that is what this guide walks through.

## Contents

1. [Requirements](#1-requirements)
2. [Quick start](#2-quick-start)
3. [Alternative setups](#3-alternative-setups)
4. [Daily workflow](#4-daily-workflow)
5. [Configuration](#5-configuration)
6. [How a request flows](#6-how-a-request-flows)
7. [Command reference](#7-command-reference)
8. [Conventions](#8-conventions)
9. [Common tasks](#9-common-tasks)
10. [Demo data](#10-demo-data)
11. [Troubleshooting](#11-troubleshooting)

---

## 1. Requirements

| Tool | Version | Why |
|---|---|---|
| Python | 3.14+ | Backend, worker and API tests |
| Node.js | 24 LTS | Frontend build |
| Docker + Compose | recent | Runs PostgreSQL 19 (and optionally everything else) |
| git | any recent | Getting the code |

No local PostgreSQL installation is required - Docker provides it.

---

## 2. Quick start

Run everything from the repository root unless a step says otherwise.

### 2.1 Check the tools

```bash
python3.14 --version    # Python 3.14.x
node --version         # v24.x
docker --version
docker compose version
```

If `python3.14` is missing, install it with your package manager or
`uv python install 3.14`.

### 2.2 Start PostgreSQL 19 in Docker

```bash
docker compose -f infra/compose.yml up -d db
docker compose -f infra/compose.yml ps       # db should become "healthy"
```

This starts the official `postgres:19` image with:

- database `mystore`, superuser `postgres` / password `postgres`
- port `127.0.0.1:55432` (only reachable from your machine). 55432 is used by
  default so it never clashes with a PostgreSQL already running on 5432 - set
  `POSTGRES_PORT` to change it.
- data persisted in the `mystore_pgdata` Docker volume

Check it is really PostgreSQL 19:

```bash
docker compose -f infra/compose.yml exec db psql -U postgres -d mystore -c "select version();"
```

> **Port already in use?** The default host port is 55432. If even that is
> taken, pick another one, e.g.
> `POSTGRES_PORT=55440 docker compose -f infra/compose.yml up -d db`, and use
> `55440` in the connection URLs below.

### 2.3 Create the schema and app roles

The repository ships a one-shot `migrate` service that applies every SQL
migration in order and sets the passwords for the four least-privilege
database roles:

```bash
docker compose -f infra/compose.yml run --rm migrate
```

It records applied files in `schema_migrations`, so running it again is safe -
already-applied migrations are skipped.

Verify:

```bash
docker compose -f infra/compose.yml exec db \
  psql -U postgres -d mystore -c "\dt public.*"
```

You should see 30+ tables (`merchants`, `orders`, `customers`,
`customer_ledger_entries`, `catalog_items`, ...).

<details>
<summary>Prefer to run the migrations yourself with psql?</summary>

If you have a local `psql`, the equivalent is:

```bash
for migration in backend/db/migrations/*.sql; do
  echo "applying $migration"
  psql -v ON_ERROR_STOP=1 -h localhost -U postgres -d mystore -f "$migration"
done

psql -h localhost -U postgres -d mystore <<'SQL'
ALTER ROLE app_migrator PASSWORD 'app_migrator';
ALTER ROLE app_runtime  PASSWORD 'app_runtime';
ALTER ROLE app_worker   PASSWORD 'app_worker';
ALTER ROLE app_admin    PASSWORD 'app_admin';
SQL
```

(When psql asks for a password, use `postgres`.)

</details>

### 2.4 Backend (terminal 1)

```bash
cd backend
python3.14 -m venv .venv
source .venv/bin/activate
pip install -e ".[dev]"
```

Create `backend/.env` once - the app reads it automatically, so you do not have
to export variables in every new terminal:

```bash
cat > .env <<'ENV'
DATABASE_URL_RUNTIME=postgresql://app_runtime:app_runtime@localhost:55432/mystore
DATABASE_URL_WORKER=postgresql://app_worker:app_worker@localhost:55432/mystore
DATABASE_URL_ADMIN=postgresql://app_admin:app_admin@localhost:55432/mystore
APP_ENV=development
ENV
```

Start the API:

```bash
uvicorn app.main:app --reload --port 8000
```

Check it in another terminal:

```bash
curl http://localhost:8000/healthz   # {"status":"ok"}
curl http://localhost:8000/readyz    # {"status":"ready","database":"up"}
```

- API: <http://localhost:8000>
- Interactive docs (non-production only): <http://localhost:8000/api/v1/docs>

Keep this terminal running.

> If you changed `POSTGRES_PORT` in 2.2, use that port in the URLs above.
> The defaults in `config.py` point at 6432 (PgBouncer); for local development
> we use the direct PostgreSQL port 55432.
>
> Using a native PostgreSQL on the standard port instead? See
> [3.2 Existing native PostgreSQL 19](#32-existing-native-postgresql-18).

### 2.5 Frontend (terminal 2)

```bash
cd frontend
npm ci
npm run dev
```

Open <http://localhost:5173>. The Vite dev server proxies `/api` requests to
`http://localhost:8000`, so the UI and API talk to each other with no extra
configuration.

Useful frontend scripts:

```bash
npm run typecheck    # strict TypeScript, no emit
npm run build        # typecheck + production build + PWA service worker
npm run gen:api      # regenerate src/api/schema.d.ts from backend/openapi.json
```

### 2.6 Background worker (optional, terminal 3)

Only needed if you want reminders, billing lifecycle jobs or webhook retries to
run while you develop:

```bash
cd backend
source .venv/bin/activate
python -m app.worker.runner        # loop forever
python -m app.worker.runner --once # one pass, then exit
```

### 2.7 First run in the browser

1. Open <http://localhost:5173>. The app opens in **local mode** - no account
   needed. Add items, customers, Khata entries and bills; everything is saved
   in this browser only.
2. When you want the server-backed workspace (shareable shop page, team accounts,
   billing, sync), tap **Sign in** and sign up with any email/password.
3. Onboarding asks for a **shop name**, **WhatsApp number**, and **what you
   sell** - that is deliberate. Your storefront goes live immediately at
   `/:slug`.
4. After signing in, the app offers to bring your local items, customers and
   orders into the new shop. Nothing is uploaded until you tap the button.
5. In **Items**, add an item with a name and price (variants live under
   **Options & variants**).
6. Open your shop link (`http://localhost:5173/<your-slug>`) in an incognito
   window - that is exactly what a customer sees - and send an order request.
7. Back in the workspace, **Orders** shows the new request. Confirm it, record
   a payment, and open the Digital Parchi link.
8. In **Money**, add an expense and check the cashflow card.

That path exercises local mode, the storefront, orders, Khata, payments and
everything in one go.

---

## 3. Alternative setups

The quick start (Docker database, local Python and Node) is the recommended
path. Use one of these instead when it fits your machine better.

### 3.1 Everything in Docker

If you prefer one command and do not need hot reload for the backend:

```bash
# The API serves the built SPA, so build it first
cd frontend
npm ci
npm run build
cd ..

docker compose -f infra/compose.yml up --build
```

The app is then at <http://localhost:8000/app> and the API at
<http://localhost:8000>. The stack contains PostgreSQL 19, a one-shot migration
runner, the API and the background worker. Put any overrides in a `.env` next
to `infra/compose.yml` (ports, secrets, Razorpay/R2 keys...).

### 3.2 Existing native PostgreSQL 19

If you already run PostgreSQL 19 on your machine, skip Docker, create a
database, then apply migrations as a superuser:

```bash
createdb mystore
for migration in backend/db/migrations/*.sql; do
  psql -v ON_ERROR_STOP=1 -d mystore -f "$migration"
done

psql -d mystore <<'SQL'
ALTER ROLE app_migrator PASSWORD 'app_migrator';
ALTER ROLE app_runtime  PASSWORD 'app_runtime';
ALTER ROLE app_worker   PASSWORD 'app_worker';
ALTER ROLE app_admin    PASSWORD 'app_admin';
SQL
```

Then continue from [2.4 Backend](#24-backend-terminal-1), using `5432` in
`backend/.env`.

---

## 4. Daily workflow

After the first setup, start three things:

Terminal 1 - database:

```bash
docker compose -f infra/compose.yml up -d db
```

Terminal 2 - API:

```bash
cd backend
source .venv/bin/activate
uvicorn app.main:app --reload --port 8000
```

Terminal 3 - web app:

```bash
cd frontend
npm run dev
```

Stopping at the end of the day:

```bash
# Ctrl+C the two dev servers, then:
docker compose -f infra/compose.yml stop db
```

`stop` keeps your data. `docker compose -f infra/compose.yml down -v` removes
the containers **and the database volume** (you will lose all local data).

---

## 5. Configuration

### 5.1 Backend

Defined in `backend/src/app/config.py` and read from the environment or a
`.env` file in the directory you start the server from.

| Variable | Default | Meaning |
|---|---|---|
| `APP_ENV` | `development` | `development`, `test` or `production`. Production hides API docs and requires payment secrets. |
| `APP_NAME` | `MyStore` | Product name used in API docs, OG tags and export text. Rename freely. |
| `API_PREFIX` | `/api/v1` | Base path for the JSON API. |
| `PUBLIC_BASE_URL` | `https://app.in` | Public web origin used in share links, tracking URLs and problem-document types. |
| `INVITE_BASE_URL` | `https://app.in/join` | Prefix for staff invite links. |
| `STOREFRONT_MEDIA_BASE_URL` | `https://media.app.in` | Public media origin when not using R2. |
| `FRONTEND_DIST` | `../frontend/dist` | Where the built SPA lives (served by the API). |
| `DATABASE_URL_RUNTIME` | `...@localhost:6432/mystore` | Pool for normal API requests. |
| `DATABASE_URL_WORKER` | `...@localhost:6432/mystore` | Pool for the background worker and webhooks. |
| `DATABASE_URL_ADMIN` | `...@localhost:6432/mystore` | Pool for the founder admin surface. |
| `JWT_SECRET` | dev placeholder | **Must** be a long random value in production. |
| `ACCESS_TOKEN_TTL_SECONDS` | `900` | Access-token lifetime (15 min). |
| `REFRESH_TOKEN_TTL_SECONDS` | `2592000` | Refresh-token lifetime (30 days). |
| `GOOGLE_CLIENT_ID` | unset | Enables Google sign-in. |
| `RAZORPAY_KEY_ID` / `_SECRET` / `_WEBHOOK_SECRET` | unset | Enables real checkout and signed webhooks. See [Payments](reference/payments.md). |
| `RAZORPAY_AUTOPAY_ENABLED` | `false` | Dormant AutoPay mandate code; the product uses one-time payments. |
| `RAZORPAY_PLAN_IDS` | unset | JSON map of plan:interval to Razorpay Plan IDs for AutoPay. |
| `RAZORPAY_SUBSCRIPTION_TOTAL_COUNT` | `120` | Billing cycles in an AutoPay mandate. |
| `MEDIA_STORAGE` / `LOCAL_MEDIA_DIR` | `local` / `media` | Media is on local disk by default; set `r2` to use R2. |
| `R2_ACCOUNT_ID` / `_ACCESS_KEY_ID` / `_SECRET_ACCESS_KEY` / `R2_BUCKET` | unset | Presigned image uploads when `MEDIA_STORAGE=r2`. |
| `VAPID_PRIVATE_KEY` / `VAPID_PUBLIC_KEY` / `VAPID_SUBJECT` | unset | Web Push notifications. |
| `CORS_ORIGINS` | `http://localhost:5173` | Comma-separated allowed browser origins. |
| `ADMIN_HOST` / `ADMIN_ALLOWED_CIDRS` | unset | Extra network gate in front of `/admin`. |
| `MFA_SECRET_KEY` | falls back to `JWT_SECRET` | Key that encrypts authenticator secrets at rest. Set it explicitly before rotating `JWT_SECRET`. |
| `AUTH_MFA_IP_PER_MINUTE` / `AUTH_MFA_USER_PER_MINUTE` | `10` / `5` | Throttle for authenticator-code attempts. |

### 5.2 Frontend

The SPA reads branding from `window.__APP_CONFIG__`, which the API injects into
index.html at runtime (see `frontend/src/lib/runtime-config.ts`). The values
come from backend env vars: `APP_NAME`, `PUBLIC_BASE_URL`,
`LEGAL_ENTITY_NAME`, `LEGAL_ADDRESS`, `SUPPORT_EMAIL`, `SUPPORT_PHONE`,
`GRIEVANCE_OFFICER`, `GRIEVANCE_EMAIL`, `LEGAL_JURISDICTION`,
`FRONTEND_API_BASE` and `GOOGLE_CLIENT_ID`.

The `VITE_*` variables below are optional **build-time fallbacks** - useful when
running the Vite dev server without the API, or for a one-off static build. A
runtime value always wins.

| Variable | Default | Meaning |
|---|---|---|
| `VITE_APP_NAME` | `MyStore` | Product name in the UI, PWA manifest, messages and receipts. |
| `VITE_APP_BASE_URL` | current origin | Public web origin used in branding links and WhatsApp/SMS footers. |
| `VITE_LEGAL_ENTITY_NAME` | placeholder | Registered business name on the legal pages and footer. |
| `VITE_LEGAL_ADDRESS` | placeholder | Registered office address. |
| `VITE_SUPPORT_EMAIL` / `VITE_SUPPORT_PHONE` | placeholder / empty | Customer support contact. |
| `VITE_GRIEVANCE_OFFICER` / `VITE_GRIEVANCE_EMAIL` | placeholder | Privacy grievance contact (DPDP Act). |
| `VITE_LEGAL_JURISDICTION` | placeholder | Courts with jurisdiction, e.g. `Pune, Maharashtra`. |

Copy `frontend/.env.example` to `frontend/.env` to set the fallbacks.

---

## 6. How a request flows

```mermaid
sequenceDiagram
    participant B as Browser
    participant MW as Middleware
    participant R as Router
    participant D as Workspace dependency
    participant S as Service
    participant PG as PostgreSQL

    B->>MW: HTTP request + Bearer token
    MW->>MW: request id, CORS, idempotency key
    MW->>R: route match
    R->>D: require_user + merchant_id
    D->>PG: BEGIN + set_config(access_mode, user, merchant)
    D->>PG: check live membership + entitlements
    D-->>R: WorkspaceContext (role, permissions, connection)
    R->>S: validate payload (Pydantic)
    S->>S: ctx.require("permission")
    S->>PG: parameterized SQL
    PG-->>S: rows (RLS-filtered)
    S-->>R: response DTO
    R-->>B: JSON
    Note over D,PG: COMMIT happens when the dependency closes
```

---

## 7. Command reference

| Task | Command |
|---|---|
| Start PostgreSQL only | `docker compose -f infra/compose.yml up -d db` |
| Apply pending migrations | `docker compose -f infra/compose.yml run --rm migrate` |
| Open a database shell | `docker compose -f infra/compose.yml exec db psql -U postgres -d mystore` |
| Run the API | `cd backend && uvicorn app.main:app --reload` |
| Run the worker once | `cd backend && python -m app.worker.runner --once` |
| Backend unit tests | `cd backend && pytest` |
| Lint backend | `cd backend && ruff check src ../tests` |
| Type-check frontend | `cd frontend && npm run typecheck` |
| Build frontend | `cd frontend && npm run build` |
| Run web dev server | `cd frontend && npm run dev` |
| Black-box API tests | see [Testing](reference/testing.md) |
| Regenerate API types | `cd frontend && npm run gen:api` |
| Seed demo shops | `cd backend && uv run python scripts/seed_demo.py` |

---

## 8. Conventions

1. **Money is always integer paise.** Convert at the edge with
   `rupeesToPaise` / `formatPaise`; never do rupee math in floats.
2. **Every tenant query runs inside a workspace context.** Never build your own
   raw connection in a router - use `WorkspaceDep`.
3. **Check permissions in the service**, not just the UI:
   `ctx.require("orders.payment.verify")`.
4. **Errors are problem documents.** Raise `AppError(status, CODE, title,
   detail, extra=...)`; the handler produces RFC 9457 JSON.
5. **Types are strict.** TypeScript `strict: true` and Pydantic v2 models at
   every boundary.
6. **User-facing words live in `frontend/src/lib/copy.ts`.** No ERP jargon in
   components.
7. **Branding comes from the environment.** Use `APP_NAME` for visible product
   identity; use `APP_DOMAIN` for host-specific URL construction, validation or
   display. Use `settings.app_name` / `settings.public_base_url` on the backend;
   never hardcode the product name or domain.

---

## 9. Common tasks

### 9.1 Add a database change

1. Create `backend/db/migrations/00NN_short_description.sql` (next number).
2. Write idempotent-ish DDL with CHECK constraints, indexes, RLS policies and
   grants for the new table.
3. Apply it locally: `docker compose -f infra/compose.yml run --rm migrate`.
   (The migrate service tracks applied files, so it picks up the new one.)
4. Update `backend/openapi.json` only if the API shape changes (see below).

### 9.2 Add an API endpoint

1. Add the route in the relevant `backend/src/app/domains/<area>/router.py`.
2. Add request/response models in `schemas.py` (or a response model for a DTO).
3. Implement the logic in `service.py`, using `ctx.conn` and
   `ctx.require(...)`.
4. Regenerate the OpenAPI document and the frontend types:
   ```bash
   cd backend
   python -c "import json; from app.main import app; open('openapi.json','w').write(json.dumps(app.openapi(), indent=2) + '\n')"
   cd ../frontend && npm run gen:api
   ```
5. Add a backend test and (if it is a user-visible flow) an `api-tests` case.

### 9.3 Reset a local database

Development only - this deletes data:

```bash
docker compose -f infra/compose.yml down -v   # removes the pgdata volume
docker compose -f infra/compose.yml up -d db
docker compose -f infra/compose.yml run --rm migrate
```

### 9.4 Use the founder admin console

The console is at `/admin` and talks to `/api/v1/admin/*`. Sign up, mark your
account as a platform admin, and enroll Google Authenticator:

```bash
psql "postgresql://postgres:postgres@localhost:55432/mystore" \
  -c "UPDATE users SET is_platform_admin = true WHERE primary_email = 'you@example.com';"
```

Then open <http://localhost:5173/admin>, scan the QR with Google
Authenticator and save the recovery codes. Two-factor is enforced for the
whole admin surface.

The complete guide - screens, security model, API, recovery from a lost
phone - is [Admin console](06-admin.md).

---

## 10. Demo data

The full per-shop matrix (which shop exercises which feature) is regenerated
into [Demo accounts](reference/demo-data.md).

`backend/scripts/seed_demo.py` creates twenty realistic shops through the real
HTTP API, then backdates their rows and assigns their plans with direct SQL.
Accounts and merchants are created first for every shop, then each new shop is
filled with its history.

Prerequisites: PostgreSQL running, migrations applied, `backend/.env` present.

```bash
cd backend
uv run python scripts/seed_demo.py            # add missing demo shops
uv run python scripts/seed_demo.py --reset    # delete demo shops and re-seed
uv run python scripts/seed_demo.py --only demo-chai   # one shop, fast iteration
```

`--reset` removes every merchant whose slug starts with `demo-` and its demo
users before seeding again. The script also needs the local PostgreSQL
superuser (default `postgresql://postgres:postgres@localhost:55432/mystore`);
override it with `SEED_SUPERUSER_DSN` if your password or port differs.

Each shop gets categories, items (with single- and multi-axis variants, unit
labels, per-variant stock and add-on groups), customers with structured
addresses and internal notes, orders in every state (requested, accepted,
completed, cancelled) with full/partial/no payments, repeat buyers, customer
ledger entries, expenses and tasks - spread over 3 months to 3 years.

### Demo logins

Every demo account uses the password **`DemoPass123!`**:

| Email | Shop | Plan |
|---|---|---|
| `kirana@demo.mystore.dev` | Sharma Kirana Store (Pune) | Base, yearly |
| `bakery@demo.mystore.dev` | Sweet Crumb Bakery (Mumbai) | Base, quarterly |
| `tailor@demo.mystore.dev` | Perfect Fit Tailors (Delhi) | Trial |
| `mobile@demo.mystore.dev` | QuickFix Mobile Repair (Jaipur) | Micro Free |
| `tiffin@demo.mystore.dev` | Ghar Ka Tiffin (Nashik) | Base, quarterly |
| `salon@demo.mystore.dev` | Style Zone Salon (Bengaluru) | Base, yearly |
| `stationery@demo.mystore.dev` | Jain Stationery Mart (Indore) | Micro Free |
| `clinic@demo.mystore.dev` | Arogya Family Clinic (Nagpur) | Trial |
| `astrologer@demo.mystore.dev` | Jyotish Kendra (Udaipur) - sessions + remedies | Base, yearly |
| `promoter@demo.mystore.dev` | Boost Social Studio (Bengaluru) - paid promotions | Base, quarterly |
| `nails@demo.mystore.dev` | Glow by Aarohi (Ahmedabad) - nail art + mehendi | Trial |
| `healer@demo.mystore.dev` | Peace Within Healing (Delhi) - sessions + remedies | Micro Free |
| `superstore@demo.mystore.dev` | Chawla Supermart (Noida) - **full feature tour** | Base, yearly |
| `vegetables@demo.mystore.dev` | Yadav Fruit & Vegetable Cart (Navi Mumbai) | Micro Free |
| `chai@demo.mystore.dev` | Kulhad Chai Corner (Lucknow) - required add-ons | Base, quarterly |
| `pharmacy@demo.mystore.dev` | Shree Medicals (Ahmedabad) | Base, yearly |
| `garments@demo.mystore.dev` | Trend Threads (Hyderabad) - multi-axis variants | Base, yearly |
| `hardware@demo.mystore.dev` | Kumar Hardware & Electricals (Kanpur) | Micro Free |
| `laundry@demo.mystore.dev` | Fresh Fold Laundry (Bengaluru) - weighed service | Trial |
| `tuition@demo.mystore.dev` | Bright Minds Coaching (Pune) - booked classes | Base, yearly |

`demo-superstore` exercises the whole product: add-on modifier groups, a
digital-delivery item, stock adjustments, a finalized invoice, a recurring bill
plan, storefront orders with a verified UPI claim and a pending claim waiting
for review, completed orders, and a staff member who accepted an invite. That
team member signs in as `helper.demo-superstore@demo.mystore.dev` with the same
password.

### Sign in

1. Open `http://localhost:5173/login` (frontend dev server) or
   `http://localhost:8000/login` (API serving the built app).
2. Enter one of the emails above and `DemoPass123!`.
3. Each demo account owns one shop - sign in with a different email to see
   another business.

Or get a token from the command line:

```bash
curl -s http://localhost:8000/api/v1/auth/login \
  -H "content-type: application/json" \
  -d '{"email":"kirana@demo.mystore.dev","password":"DemoPass123!"}'
```

---

## 11. Troubleshooting

| Symptom | Likely cause / fix |
|---|---|
| `Cannot connect to the Docker daemon` | Start Docker Desktop / `sudo systemctl start docker`. |
| `Bind for 127.0.0.1:55432 failed: port is already allocated` | Another process uses 55432. Use `POSTGRES_PORT=55440 ... up -d db` and matching URLs. |
| `/readyz` returns 503 | The API cannot reach the database: check `docker compose ... ps` (db healthy) and the DSNs in `backend/.env`. |
| `Connection refused` from the frontend or api-tests | The API is not running. Start uvicorn (or set `API_BASE_URL` to where it runs). |
| `role "yourname" does not exist` from psql | Connect with `-U postgres` (or a role that exists). |
| `permission denied for table ...` | You connected as the wrong DB role, or RLS has no matching policy for the context. |
| A row exists in psql but the API says 404 | RLS: the request's `merchant_id`/`user_id` context does not match the row. |
| migrate fails with `relation ... already exists` | The database already has tables but no `schema_migrations` (e.g. from before the tracker). Recreate the volume with `down -v`, or run the remaining files manually. |
| `SLUG_CHANGE_RATE_LIMITED` | Slugs can change once per 24 hours. |
| Frontend shows no data | Check the Vite proxy target (`http://localhost:8000`) and the API logs. |
| `npm run gen:api` fails | `backend/openapi.json` is missing; regenerate it from `app.main:app`. |
| PWA icons missing | Add `frontend/public/icons/icon-192.png` and `icon-512.png` (referenced by the manifest). |
