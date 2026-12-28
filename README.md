# MyStore

Your shop, your customers, your page - all in one place.

MyStore is a small-business companion for Indian shop owners: a digital
register (Khata), an item catalog, order taking, a shareable shop page and
simple money tracking. It is built for a ₹8,000 Android phone on patchy 4G,
with one thumb.

- **Shop page** customers can open from a WhatsApp link
- **Order book** for requests, walk-in sales, payments and GST invoices
- **Khata** - the traditional credit ledger, with a running balance per customer
- **Money diary** - expenses, cash in/out and an estimated profit
- **Team** - invite team members with owner / manager / staff roles
- **Installable PWA + offline local counter** - installable; the no-sign-in
  counter keeps working without network on this device, the signed-in
  workspace needs a connection

## Stack

| Piece | Technology |
|---|---|
| Frontend | React 19, TypeScript, Tailwind CSS v4, Vite, PWA service worker |
| Backend | Python 3.14, FastAPI, Pydantic v2, psycopg 3 |
| Database | PostgreSQL 19 with forced Row-Level Security per shop |
| Background work | Small asyncio worker (no Redis/Celery) |
| Deployment | Docker Compose behind Traefik |

## Repository layout

```text
mystore/
├── backend/     FastAPI app, SQL migrations, worker
├── frontend/    React 19 PWA
├── api-tests/   Black-box HTTP tests
├── tests/       Backend unit + integration tests
├── infra/       Dockerfiles and Compose stacks (dev + production)
└── docs/        Documentation
```

## Quick start

```bash
# 1. database
docker compose -f infra/compose.yml up -d db
docker compose -f infra/compose.yml run --rm migrate

# 2. backend (terminal 1)
cd backend && python3.14 -m venv .venv && source .venv/bin/activate
pip install -e ".[dev]"
uvicorn app.main:app --reload --port 8000

# 3. frontend (terminal 2)
cd frontend && npm ci && npm run dev
```

Open <http://localhost:5173>. Full details, demo data and troubleshooting:
[docs/04-local-development.md](docs/04-local-development.md).

## Documentation

| Start here | For |
|---|---|
| [User guide](docs/03-user-guide.md) | Shop owners and their team |
| [How the app works](docs/02-how-the-app-works.md) | Product and architecture |
| [Data model](docs/01-data-model.md) | Entities, ERDs, database invariants |
| [Local development](docs/04-local-development.md) | Setup, seed data, tests |
| [Deployment](docs/05-deployment.md) | Test server and production runbook |

The full index lives in [docs/README.md](docs/README.md).

## License

Proprietary - see `backend/pyproject.toml`.
