# Deployment

This page is the runbook for running MyStore on a real server with Docker
Compose: a test server today, production tomorrow. Nothing here needs Swarm or
Kubernetes.

The stack lives in [`infra/compose.prod.yml`](../infra/compose.prod.yml).
The local development setup is a different, lighter file -
see [Local development](04-local-development.md).

> **In plain words:** Postgres, the API, the background worker and the web
> frontend each run in their own container. Only the web frontend is reachable
> from outside, and only through the Traefik reverse proxy that already runs on
> your server. Passwords are files (Docker secrets), not text in a compose file.

## Contents

1. [What runs where](#1-what-runs-where)
2. [Server prerequisites](#2-server-prerequisites)
3. [The deployment files](#3-the-deployment-files)
4. [Step 1 - get the code on the server](#4-step-1---get-the-code-on-the-server)
5. [Step 2 - generate secrets](#5-step-2---generate-secrets)
6. [Step 3 - configure .env](#6-step-3---configure-env)
7. [Step 4 - build the SPA](#7-step-4---build-the-spa)
8. [Step 5 - start the stack](#8-step-5---start-the-stack)
9. [Step 6 - verify](#9-step-6---verify)
10. [Step 7 - seed demo data (optional)](#10-step-7---seed-demo-data-optional)
11. [How Traefik routes to the stack](#11-how-traefik-routes-to-the-stack)
12. [Day-2 operations](#12-day-2-operations)
13. [Backups and restore](#13-backups-and-restore)
14. [Rotating secrets](#14-rotating-secrets)
15. [Moving from test to production](#15-moving-from-test-to-production)
16. [Troubleshooting](#16-troubleshooting)
17. [Security notes](#17-security-notes)

---

## 1. What runs where

```mermaid
flowchart LR
    U["Browser / PWA"] -->|HTTPS| T["Traefik<br/>(already on the server)"]
    T -->|"Host(...)"| F["frontend<br/>nginx :80"]
    F -->|"static assets"| F
    F -->|"everything else"| B["backend<br/>FastAPI :8000"]
    B --> D[("db<br/>postgres:18")]
    W["worker"] --> D
    M["migrate<br/>(one-shot)"] --> D

    B -.->|"internet"| X["Razorpay / R2 /<br/>WhatsApp links"]
    W -.->|"web push"| U
```

| Service | Image | Exposed? | Job |
|---|---|---|---|
| `db` | `postgres:18` | no | The database, on an internal network only |
| `migrate` | `postgres:18` | no | Applies migrations, syncs role passwords, exits |
| `backend` | built | no | FastAPI API + SPA/OG pages |
| `worker` | built | no | Reminders, billing lifecycle, sweeps |
| `frontend` | `nginx:1.27-alpine` | via Traefik | Static assets + proxy to backend |
| `seed` (profile) | built | no | One-shot demo data |
| `backup` (profile) | `postgres:18` | no | One-shot `pg_dump` |

Only `frontend` joins the Traefik network. `db`, `backend`, `worker` and the
one-shot jobs stay on a private compose network.

## 2. Server prerequisites

| Requirement | Check |
|---|---|
| Linux server with Docker Engine + Compose v2 | `docker --version && docker compose version` |
| Traefik already running (it is on the test server) | `docker ps --format '{{.Names}} {{.Image}}' \| grep -i traefik` |
| A DNS record for your domain pointing at the server | `dig +short test.example.com` |
| Ports 80 and 443 open to Traefik only | `sudo ss -ltnp \| grep -E ':80\|:443'` |
| git, and Node 24 *or* Docker for the SPA build | `git --version; node --version` |
| ~2 GB RAM, a few GB of disk for images and data | `free -h; df -h` |

PostgreSQL inside Docker needs no host PostgreSQL, and the stack publishes no
ports itself - Traefik owns 80/443.

## 3. The deployment files

```text
infra/
├── compose.yml            # local / small single-box stack (dev)
├── compose.prod.yml       # full split stack - this page
├── Dockerfile.backend     # FastAPI + worker image
├── Dockerfile.tools       # seed image (backend + dev extras)
├── nginx.conf             # frontend container config
├── entrypoint.sh          # exports Docker secrets as env vars
├── init-secrets.sh        # generates infra/secrets/ once
├── .env.example           # non-secret configuration template
├── secrets.example/       # documentation for the secrets layout
└── secrets/               # REAL secrets - generated, gitignored
```

Everything is relative to the repository root.

## 4. Step 1 - get the code on the server

```bash
git clone <your-repo-url> /srv/mystore
cd /srv/mystore
```

(Any directory works; this page uses `/srv/mystore`.)

## 5. Step 2 - generate secrets

Docker Compose mounts secrets as files at `/run/secrets/<NAME>` - no Swarm
needed - and `infra/entrypoint.sh` exports them as environment variables at
startup. They never appear in `docker inspect` output or in the compose file.

```bash
./infra/init-secrets.sh
```

This writes 15 files into `infra/secrets/` (directory `700`, files `644` so the
non-root API user can read them inside the container):

- superuser and app role passwords (`POSTGRES_PASSWORD`, `APP_*_PASSWORD`),
- the three complete DSNs used by the app (`DATABASE_URL_RUNTIME`, `_WORKER`,
  `_ADMIN`) plus `SEED_SUPERUSER_DSN`,
- `JWT_SECRET`,
- empty placeholders for the optional integrations (`RAZORPAY_KEY_SECRET`,
  `RAZORPAY_WEBHOOK_SECRET`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`,
  `VAPID_PRIVATE_KEY`).

Fill in the optional ones only when you enable that integration, for example:

```bash
printf '%s' 'rzp_test_xxxxxxxx' > infra/secrets/RAZORPAY_KEY_SECRET
printf '%s' 'whsec_xxxxxxxx'    > infra/secrets/RAZORPAY_WEBHOOK_SECRET
chmod 600 infra/secrets/*
```

> The script refuses to overwrite an existing `infra/secrets/`. If you change
> `POSTGRES_DB`, generate the secrets first: `POSTGRES_DB=mystore ./infra/init-secrets.sh`.

## 6. Step 3 - configure .env

`.env` holds configuration that is *not* secret.

```bash
cp infra/.env.example infra/.env
$EDITOR infra/.env
```

The values you must change:

| Variable | Example | Meaning |
|---|---|---|
| `PUBLIC_BASE_URL` | `https://test.example.com` | Public origin used in links and OG tags |
| `INVITE_BASE_URL` | `https://test.example.com/join` | Staff invite prefix |
| `CORS_ORIGINS` | `https://test.example.com` | Browser origins allowed to call the API |
| `TRAEFIK_HOST` | `test.example.com` | Host routed to this stack |
| `TRAEFIK_NETWORK` | `traefik` | Docker network Traefik watches |
| `TRAEFIK_ENTRYPOINT` | `websecure` | Traefik entry point for HTTPS |
| `TRAEFIK_CERTRESOLVER` | `letsencrypt` | Certificate resolver name |

Discover the Traefik values on the server:

```bash
# network(s) the Traefik container is attached to
docker inspect <traefik-container> \
  --format '{{range $k,$v := .NetworkSettings.Networks}}{{$k}}{{"\n"}}{{end}}'

# certificate resolver + entrypoints (adjust to your Traefik setup)
docker inspect <traefik-container> | grep -iE 'certresolver|entrypoint'
```

Keep `.env` at mode `600` too: it contains your domain and integration
identifiers, not passwords.

## 7. Step 4 - build the SPA

Two containers read `frontend/dist`: nginx serves it, and the backend injects
Open Graph tags into `index.html` for WhatsApp previews. Build it once per
release:

```bash
cd frontend
npm ci
npm run build          # typecheck + Vite build + PWA service worker
cd ..
```

No Node on the server? Use Docker:

```bash
docker run --rm -u "$(id -u):$(id -g)" -e HOME=/tmp \
  -v "$PWD/frontend:/app" -w /app node:24-alpine \
  sh -c "npm ci && npm run build"
```

`VITE_*` values (app name, legal entity, support contacts) are baked in at
build time - copy `frontend/.env.example` to `frontend/.env` before building if
you want to override them.

## 8. Step 5 - start the stack

```bash
docker compose --env-file infra/.env -f infra/compose.prod.yml up -d --build
```

What happens, in order:

1. `db` starts and becomes healthy.
2. `migrate` applies every SQL migration not yet in `schema_migrations` and
   sets the four app role passwords from the secrets.
3. `backend` and `worker` start.
4. `frontend` starts once the backend is healthy.

The first start takes a few minutes (backend image build). Migrations are
idempotent: running this command again only applies new files.

## 9. Step 6 - verify

```bash
docker compose --env-file infra/.env -f infra/compose.prod.yml ps
docker compose --env-file infra/.env -f infra/compose.prod.yml logs migrate

curl -fsS https://test.example.com/healthz   # {"status":"ok"}
curl -fsS https://test.example.com/readyz    # {"status":"ready","database":"up"}
```

Then open `https://test.example.com` in a browser: the landing page, the app at
`/app`, and `/api/v1/docs` (hidden in production) are the quick checks.

## 10. Step 7 - seed demo data (optional)

The full-feature demo shop (`demo-superstore`) exercises the whole product:
add-ons, digital delivery, stock, a finalized invoice, recurring plans, a
verified UPI claim and a staff helper.

```bash
docker compose --env-file infra/.env -f infra/compose.prod.yml run --rm seed
```

Sign in at `/login` as `superstore@demo.mystore.dev` with password
`DemoPass123!`. The helper is `helper.demo-superstore@demo.mystore.dev`.

> Do not seed demo shops on a production server that real merchants use.
> `--only` and `--reset` options are documented in
> [Demo accounts](reference/demo-data.md).

## 11. How Traefik routes to the stack

The `frontend` service carries these labels (values from `.env`):

| Label | Value |
|---|---|
| `traefik.enable` | `true` |
| `traefik.docker.network` | `${TRAEFIK_NETWORK}` |
| `traefik.http.routers.mystore.rule` | ``Host(`${TRAEFIK_HOST}`)`` |
| `traefik.http.routers.mystore.entrypoints` | `${TRAEFIK_ENTRYPOINT}` |
| `traefik.http.routers.mystore.tls.certresolver` | `${TRAEFIK_CERTRESOLVER}` |
| `traefik.http.services.mystore.loadbalancer.server.port` | `80` |

If you run **two stacks on one server** (test and production), give each its
own compose project name (`-p mystore-test` / `-p mystore-prod`), its own
`infra/.env`, its own host, and rename the Traefik router/service labels in one
of the compose files (Traefik router names must be unique per provider).

## 12. Day-2 operations

```bash
# always the same prefix
alias msc='docker compose --env-file infra/.env -f infra/compose.prod.yml'

msc ps                     # status + health
msc logs -f backend        # follow API logs
msc logs --tail=200 migrate
msc restart backend        # restart one service
msc exec backend sh        # shell inside the API container
msc exec db psql -U postgres -d mystore
msc stop                   # stop, keep data
msc down                   # remove containers, keep volumes
msc down -v                # DELETE containers AND database/media volumes
```

### Deploying a new version

```bash
git pull
(cd frontend && npm ci && npm run build)
docker compose --env-file infra/.env -f infra/compose.prod.yml up -d --build
```

### Rollback

Application code: check out the previous commit/tag, rebuild, `up -d`.
Database migrations are forward-only - if a release ran a destructive
migration, restore the matching backup (next section) instead of rolling the
code back alone.

## 13. Backups and restore

A one-shot compressed dump into `infra/backups/`:

```bash
docker compose --env-file infra/.env -f infra/compose.prod.yml run --rm backup
```

Schedule it (crontab example, 02:00 daily):

```cron
0 2 * * * cd /srv/mystore && docker compose --env-file infra/.env -f infra/compose.prod.yml run --rm backup >> /var/log/mystore-backup.log 2>&1
```

Copy dumps off the server (encrypted) and prune old ones - a backup on the same
disk as the database is not a backup.

**Restore** (stop writers first):

```bash
msc stop backend worker frontend
msc exec -T db pg_restore -U postgres -d mystore --clean --if-exists \
  < infra/backups/mystore-YYYYMMDD-HHMMSS.dump
msc start backend worker frontend
```

Practice the restore on a scratch database before you need it for real.

## 14. Rotating secrets

App role passwords (runtime/worker/admin) are applied by `migrate`:

1. Edit `APP_*_PASSWORD` **and** the matching `DATABASE_URL_*` files together -
   they must agree.
2. `docker compose --env-file infra/.env -f infra/compose.prod.yml run --rm migrate`
   (a plain `up -d` may not re-run the one-shot service).
3. `docker compose ... restart backend worker`.

`POSTGRES_PASSWORD` also lives in the `db` container's environment:

```bash
msc exec db psql -U postgres -c "ALTER ROLE postgres PASSWORD 'new-value'"
# then update POSTGRES_PASSWORD, SEED_SUPERUSER_DSN, and recreate db:
msc up -d --force-recreate db
```

`JWT_SECRET` rotation signs everyone out (all refresh sessions become invalid).

## 15. Moving from test to production

Run through this list before real merchants use the stack:

- [ ] Real domain, DNS pointing at the server, Traefik certificate issued
- [ ] Fresh secrets on the production host - never copy the test `secrets/`
- [ ] `.env`: `PUBLIC_BASE_URL`, `INVITE_BASE_URL`, `CORS_ORIGINS` use the real domain
- [ ] `TRAEFIK_HOST`, entrypoint and certresolver are the production ones
- [ ] Razorpay **live** keys + webhook URL (`https://<domain>/api/v1/webhooks/razorpay`) + webhook secret
- [ ] R2 bucket and public media URL configured; `MEDIA_STORAGE=r2` recommended in production
- [ ] VAPID keys for web push; `VAPID_SUBJECT` is a real contact
- [ ] `GOOGLE_CLIENT_ID` allows the production origin
- [ ] Platform GST details set (`PLATFORM_GST_ENABLED`, `PLATFORM_GSTIN`, `PLATFORM_LEGAL_NAME`, `PLATFORM_STATE_CODE`, `PLATFORM_BILLING_ADDRESS`)
- [ ] Admin surface restricted (`ADMIN_HOST`, `ADMIN_ALLOWED_CIDRS`)
- [ ] No demo shops seeded; database starts empty
- [ ] Backups scheduled, off-site copies, and a restore tested
- [ ] Firewall: only 80/443 public; Docker's internal networks are not routed
- [ ] Uptime monitoring on `/healthz` (external) and `/readyz`
- [ ] Log retention (compose rotates at 10 MB × 3 per container)
- [ ] Legal/branding `VITE_*` values set before the final SPA build
- [ ] `docker compose ps` shows every service healthy

## 16. Troubleshooting

| Symptom | Likely cause / fix |
|---|---|
| Traefik returns 404 for the domain | `TRAEFIK_HOST` mismatch, or `frontend` is not on the same network as Traefik (`docker inspect` it), or labels missing |
| Traefik returns 502/504 | `backend` is not healthy; check `msc logs backend` and `/readyz` |
| Certificate not issued | DNS not pointing at the server, port 80/443 blocked, or `TRAEFIK_CERTRESOLVER` name wrong |
| `frontend` unhealthy | `frontend/dist` missing - run the SPA build |
| `migrate` exits non-zero | Read `msc logs migrate`; a database created before `schema_migrations` existed needs a reset or manual apply |
| `/readyz` returns 503 | API cannot reach the db: check `msc ps` and `DATABASE_URL_*` secrets |
| `permission denied` writing media | Named volume ownership; rebuild the backend image (it creates `/srv/src/media` as the app user) |
| `seed` fails to connect | `SEED_SUPERUSER_DSN` must match `POSTGRES_PASSWORD` and the db name; regenerate secrets after changing the db name |
| Everyone logged out after a deploy | `JWT_SECRET` changed |
| A row is visible in psql but the API says 404 | RLS: the request context (merchant/user) does not match the row |

## 17. Security notes

- No database or API port is published; only Traefik faces the internet.
- Secrets are file-based Docker secrets, not environment values in the compose
  file, and are excluded from git by `infra/secrets/`.
- The app connects as three least-privilege roles (`app_runtime`,
  `app_worker`, `app_admin`) - never as the postgres superuser.
- `APP_ENV=production` hides the interactive API docs.
- Terminate TLS at Traefik; do not run this stack over plain HTTP on a public
  host.
- Backups contain customer data: encrypt them and restrict who can read them.
