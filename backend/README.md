# MyStore Backend

FastAPI (latest stable) + Python 3.14 + PostgreSQL 18 + psycopg 3.3.

## Layout

```text
backend/
  db/migrations/            # 0001..0013 PostgreSQL 18 DDL
  db/verification/          # RLS / PG18 isolation suite
  db/postgresql.conf        # low-cost container baseline
  src/app/
    main.py                 # 5 API surfaces + OG injector
    config.py               # typed settings
    db/                     # 3 async pools + PgBouncer-safe context
    middleware/             # auth, RBAC, idempotency
    domains/                # auth, merchants, catalog, customers, orders,
                            # money_tasks, billing, admin
    worker/                 # zero-Redis async cron jobs
frontend/                   # React 19 PWA (scaffold only in backend phase)
tests/                      # pure-logic + HTTP/DB integration tests
```

## Local setup

PostgreSQL 18 must be running. Create the three least-privilege roles once
(the migration creates them if the bootstrap user has `CREATEROLE`):

```sql
ALTER ROLE app_migrator PASSWORD '...';
ALTER ROLE app_runtime  PASSWORD '...';
ALTER ROLE app_worker   PASSWORD '...';
ALTER ROLE app_admin    PASSWORD '...';
```

Then run migrations as `app_migrator`:

```bash
psql "$DATABASE_URL_MIGRATOR" -f backend/db/migrations/0001_extensions_roles_and_helpers.sql
# ... 0002 .. 0013 in order
```

Install and run:

```bash
cd backend
uv sync
cp .env.example .env
uv run fastapi dev
```

The app exposes:

- `/api/v1/auth/*`
- `/api/v1/merchants` (onboarding) and `/api/v1/m/{merchant_id}/*` (workspace)
- `/api/v1/public/*` (storefront, order tracking, invite preview)
- `/api/v1/webhooks/razorpay`
- `/api/v1/admin/*` (guarded by `users.is_platform_admin`)
- `/{slug}`, `/{slug}/i/{item_slug}`, `/o/{token}` (Open Graph injector)
- `/healthz`, `/readyz`

## Security model

- JWT access tokens contain only `{sub, sid, exp}`; roles are resolved live per
  request from `merchant_members`.
- Every request runs in a transaction with `set_config(..., true)` so PgBouncer
  transaction pooling is safe and RLS fails closed when context is missing.
- Three pools: `app_runtime`, `app_worker`, `app_admin`. `app_admin` has zero
  grants on customers, Khata, orders, catalog, storefront or finance tables.
- `cost_price_paise`, digital delivery secrets, `internal_note`,
  `billed_to_khata_paise` and finance/tax data are stripped from public DTOs and
  from staff DTOs when the permission is absent.
