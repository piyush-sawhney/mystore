# MyStore black-box API tests

External HTTP test suite for the MyStore API. It imports nothing from the
application and never touches the database directly - everything goes through
`httpx` against a running server.

## Setup

```bash
cd api-tests
uv sync                        # or: python -m venv .venv && pip install pytest httpx pydantic pydantic-settings pytest-timeout pytest-xdist
cp .env.example .env           # fill in the target environment
```

## Run

```bash
# Local / dev / test: full functional, RBAC, isolation, idempotency, billing suite
TEST_ENV=local \
API_BASE_URL=http://localhost:8000 \
WEB_BASE_URL=http://localhost:8000 \
pytest -q

# Parallel workers (worker-scoped run ids keep merchants isolated)
pytest -q -n 4

# Production sanity after a deploy: read-only checks only.
# Any POST/PUT/PATCH/DELETE is blocked by the transport firewall (the sole
# exception is the allowlisted canary refresh-token rotation).
TEST_ENV=prod \
API_BASE_URL=https://api.app.in \
WEB_BASE_URL=https://app.in \
ADMIN_BASE_URL=https://admin.app.in \
pytest -q -m prod_sanity
```

`TEST_ENV=prod` runs **only** `@pytest.mark.prod_sanity` tests; every other
environment skips them. The `ApiClient` refuses mutating requests in prod
before they reach the network.

## Layout

```
src/api_tests/        config, HTTP client (prod write guard), contracts, cleanup registry
tests/auth_team/      register/login/refresh/logout, invites, RBAC matrix, last-owner
tests/public_surface/ storefront firewall, OG previews, slots, orders, Digital Parchi
tests/workspace_ops/  catalog/stock, Khata, orders/invoices/GST, money & tasks
tests/platform_infra/ idempotency, SaaS billing/webhook/ZIP export, admin privacy
tests/security/       tenant A vs tenant B isolation
tests/sanity/         read-only production checks
```

Fixtures create synthetic merchants tagged with a unique `run_id` and clean up
what the public API allows (items, customers, orders, invites, members,
sessions) in LIFO order.
