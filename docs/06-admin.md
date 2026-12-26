# Admin console (founder)

The founder console is the platform-operator surface of MyStore: it sees every
shop, subscription and usage number, and can override plans or record manual
payments. It is **not** a shop-owner tool - shop owners use the workspace at
`/app`.

It has two halves:

- **UI** at `/admin` (`frontend/src/features/admin/`)
- **API** at `/api/v1/admin/*` (`backend/src/app/domains/admin/`)

Everything a founder can do is in this document: setup, the screens, the
two-factor requirement, the security model, the API, and how to recover from a
lost phone.

## 1. What the console shows

| Screen | Route | Purpose |
|---|---|---|
| Overview | `/admin` | Platform KPIs (shops, plan mix, subscription health, money), a "Needs attention" list that links into filtered shop lists, 30-day trends, activation metrics and MFA status. |
| Shops | `/admin/merchants` | Every shop on the platform: search, status/plan filters, attention presets from the dashboard (`?attention=trial_ending`), sortable columns, pagination. |
| Shop detail | `/admin/merchants/:id` | One shop: subscription, usage snapshot, recent admin actions (with a link to its full audit), plan actions (extend, seats, suspend), guided plan overrides, manual payment. |
| Audit | `/admin/audit` | Every admin write, newest first, readable summaries, filterable by shop (typeahead) and action. |

A subscription is three knobs - the base plan, extra staff seats and extra
storage packs - so the shop detail has one audited action for each, plus
extending the period and suspending the shop.

Every product feature (GST invoicing, cost price, message templates, recurring
bills, money & tasks) is included on every plan - `entitlements.py` forces them
on after any override, so the API rejects attempts to set them. `plan_limits`
only carries real caps: seats, storage, accepted orders per quarter, images per
item, Khata debits per month and the history window.

The Overview KPIs are defined in the product:*activated* = 10 accepted orders within 30 days of signup; *weekly habit* =
activated shops with 3+ orders/bookings in the last 7 days. GMV/orders come
from `merchant_usage_snapshots`, refreshed by the worker every 15 minutes
(`usage_rollups`); `seed_demo.py` refreshes them when it finishes, so demo data
and the dashboard agree.

## 2. Setup

### 2.1 Local development

1. Sign up normally in the app (`http://localhost:5173`).
2. Flip the flag in PostgreSQL as the database superuser (the app can never
   grant it itself, and the `app_*` roles don't have this column):
   ```bash
   psql "postgresql://postgres:postgres@localhost:55432/mystore" \
     -c "UPDATE users SET is_platform_admin = true WHERE primary_email = 'you@example.com';"
   ```
3. Sign out and back in so `/auth/me` returns the flag.
4. Open `http://localhost:5173/admin` (or the "Founder console" entry in the
   workspace nav) and enroll Google Authenticator (§ 3.1).

`ADMIN_HOST` and `ADMIN_ALLOWED_CIDRS` are unset locally, so the host and
network gates are skipped. The admin flag and two-factor are still enforced,
exactly as in production.

### 2.2 Production

1. **DNS**: point `admin.example.com` at the server. Traefik issues the
   certificate and routes it (`mystore-admin` router in
   `infra/compose.prod.yml`).
2. **`infra/.env`**: `ADMIN_HOST=admin.example.com`. Optionally
   `ADMIN_ALLOWED_CIDRS=<your ip>/32` (or a VPN range) if you have a stable
   address.
3. **`infra/secrets/`**: set `MFA_SECRET_KEY` (see `infra/secrets.example/`).
   It encrypts authenticator secrets at rest. If unset, `JWT_SECRET` is used -
   set it explicitly before you ever rotate the JWT secret.
4. **Deploy and migrate**:
   ```bash
   msc pull && msc run --rm migrate && msc up -d
   ```
5. **Grant the flag once** on the server and sign in on the admin subdomain to
   enroll the authenticator:
   ```bash
   msc exec db psql -U postgres -d mystore \
     -c "UPDATE users SET is_platform_admin = true WHERE primary_email = 'you@example.com';"
   ```
6. **In-app link**: nothing to configure. The backend injects `ADMIN_HOST`
   into the SPA at request time, so the "Founder console" entry in the
   workspace links to the admin subdomain without a rebuild. Locally the tag
   is absent and the entry points at `/admin` on the same origin. Opening
   `/admin` on the app host shows a handoff screen instead of the console
   (the host gate would refuse every admin API call there anyway).

7. **Installable founder app**: `/manifest.webmanifest` on the admin host
   is a separate install identity (`start_url: /admin`, name
   "{app} Founder Console", Shops/Audit shortcuts). Install from the admin
   subdomain to keep the console as its own home-screen app; the workspace
   PWA install is unchanged.

## 3. Two-factor authentication (Google Authenticator)

Platform admins **must** have an authenticator enrolled, and the current
session must have passed it, or the admin API answers
`403 ADMIN_MFA_REQUIRED`. Any RFC 6238 app works (Google Authenticator,
Authy, 1Password...).

### 3.1 Enrolling

On the first `/admin` visit:

1. Tap **Get the QR code** (`POST /auth/mfa/setup`).
2. Scan the QR with the authenticator app - or type the shown base32 key.
3. Enter the 6-digit code and your password (not asked for Google-only
   accounts), then **Turn on two-factor** (`POST /auth/mfa/enable`).
4. **Save the eight recovery codes** - they are shown once.

### 3.2 Signing in afterwards

Login is two steps:

1. `POST /auth/login` (or `/auth/google`) with your credentials. When an
   authenticator is enrolled, the response is
   `{"mfa_required": true, "challenge_token": "...", "expires_in": 300}`
   instead of tokens.
2. `POST /auth/mfa/verify` with the challenge token and the 6-digit code -
   or a recovery code - returns the normal access/refresh tokens.

Details that matter:

- Codes are accepted for one 30-second step of clock skew, and each code can
  complete **one** login: `users.totp_last_used_step` rejects replays, and the
  SQL update is conditional so two concurrent requests cannot both succeed.
- The challenge token is a 5-minute JWT with `scope: "mfa"` - useless alone.
- Recovery codes are one-time, stored only as SHA-256 hashes, and removed
  when used.
- Google sign-in is challenged too - no login path skips the second factor.
- Refresh-token rotation keeps the session's `mfa_verified` flag; it is never
  upgraded without passing the code.

### 3.3 Turning it off

`POST /auth/mfa/disable` (or the Security card on the Overview page) needs a
code or recovery code **and** your password. The console then requires
re-enrollment before it can be used again.

### 3.4 Locked out (lost phone)

Use a recovery code at login. If those are gone too, reset the columns in the
database as the superuser and enroll again:

```bash
psql "postgresql://postgres:postgres@localhost:55432/mystore" -c \
  "UPDATE users SET totp_secret = NULL, totp_enabled_at = NULL, totp_last_used_step = NULL, totp_recovery_hashes = '{}' WHERE primary_email = 'you@example.com';"
```

## 4. Security model

Six independent gates - the UI is never one of them:

1. **Platform-admin flag** (`users.is_platform_admin`), re-read from the
   database on every request; never trusted from the token.
2. **Two-factor**: enrolled on the account *and* passed by this session
   (`user_sessions.mfa_verified`). A session stolen before enrollment stays
   out.
3. **Host gate**: when `ADMIN_HOST` is set, admin API calls are refused unless
   the request arrived on that host.
4. **Optional network gate**: `ADMIN_ALLOWED_CIDRS` restricts source
   addresses.
5. **Database role**: the admin pool connects as `app_admin`, which has grants
   only on platform metadata and billing (shop name/status, subscription
   overrides, usage snapshots, audit log) - **no** customer, Khata, order or
   catalog tables. RLS stays on and requires `app.current_user_is_admin()`.
6. **Audit**: every admin write lands in `admin_audit_log`.

Further hardening:

- Admin API traffic is rate-limited per admin user
  (`ADMIN_RATE_LIMIT_PER_MINUTE`, default 120/min). Authenticator attempts are
  limited per IP (10/min) and per user (5/min).
- Authenticator secrets are encrypted at rest (AES via Fernet, key derived
  from `MFA_SECRET_KEY`/`JWT_SECRET`); the database alone never exposes them.
- The admin subdomain is a separate origin with its own sign-in - session
  isolation is intentional.
- Tokens live in `localStorage`, so any XSS is a session compromise. Keep the
  admin bundle dependency-light and consider a strict CSP.
- Grant the flag only through a controlled database change, never from the
  app.

## 5. API reference

All admin endpoints require a bearer access token from an admin account that
passed two-factor.

| Method | Path | Notes |
|---|---|---|
| `GET` | `/api/v1/admin/platform-stats` | Platform KPIs: shops, plan mix, grace period, revenue, GMV, orders |
| `GET` | `/api/v1/admin/daily-series` | 30 days of new shops / collected revenue / accepted orders per day |
| `GET` | `/api/v1/admin/merchants` | `q` (name/slug), `status` (`active`/`paused`/`suspended`), `plan_code`, `attention` (`trial_ending`/`grace`/`paying`/`suspended`/`renewing`/`near_cap`/`dormant`), `sort` (`newest`/`oldest`/`gmv`/`revenue`/`name`), `limit` (1-200), `offset` |
| `GET` | `/api/v1/admin/merchants/{merchant_id}` | Shop + subscription + usage + last 50 audit rows |
| `POST` | `/api/v1/admin/merchants/{merchant_id}/extend` | Body: `days` (1-3650); extends the trial or the paid period |
| `POST` | `/api/v1/admin/merchants/{merchant_id}/seats` | Body: `seats` (0-22); allocates extra staff seats |
| `POST` | `/api/v1/admin/merchants/{merchant_id}/storage` | Body: `packs` (0-100); allocates extra storage packs |
| `POST` | `/api/v1/admin/merchants/{merchant_id}/status` | Body: `status` (`active`/`suspended`), `reason?` |
| `PATCH` | `/api/v1/admin/merchants/{merchant_id}/entitlements` | Body: `comp_until`, `comp_plan_code` (`base_qtr_v1`/`base_yr_v1`), `plan_limits`, `override_notes` |
| `POST` | `/api/v1/admin/merchants/{merchant_id}/manual-payment` | Body: `amount_paise` (must equal the active catalog price), `plan_code`, `billing_interval` (`quarterly`/`yearly`), `utr` (4-40 chars), `note`. Retrying the same UTR with the same merchant/plan/amount returns the existing paid invoice; mismatched reuse is rejected. |
| `GET` | `/api/v1/admin/growth-metrics` | Activation KPIs |
| `GET` | `/api/v1/admin/audit` | `merchant_id`, `action`, `limit`, `offset` |

Allowed `plan_limits` keys: `max_staff`, `max_items`, `max_images_per_item`,
`max_manual_orders_mo`, `max_quarterly_accepted_orders`, `max_khata_debits_mo`,
`history_window_days`, `r2_storage_mb`, `gst_invoicing`, `cost_price`,
`message_templates_edit`, `recurring_bills`, `money_tasks`.

MFA endpoints (normal signed-in user, required for admins):

| Method | Path | Notes |
|---|---|---|
| `POST` | `/api/v1/auth/mfa/setup` | Returns `secret` + `otpauth_uri` (QR content) |
| `POST` | `/api/v1/auth/mfa/enable` | Body: `code`, `password?`; returns `recovery_codes` once |
| `POST` | `/api/v1/auth/mfa/disable` | Body: `code` (TOTP or recovery), `password?` |
| `POST` | `/api/v1/auth/mfa/verify` | Body: `challenge_token`, `code`; returns tokens |

Example with curl:

```bash
# step 1: password -> challenge (when MFA is on)
curl -s http://localhost:8000/api/v1/auth/login \
  -H "content-type: application/json" \
  -d '{"email":"you@example.com","password":"your-password"}'

# step 2: exchange the challenge + code for tokens
curl -s http://localhost:8000/api/v1/auth/mfa/verify \
  -H "content-type: application/json" \
  -d '{"challenge_token":"<from step 1>","code":"123456"}'

# then
curl -s http://localhost:8000/api/v1/admin/merchants \
  -H "authorization: Bearer $TOKEN"
```

## 6. Audit log

`admin_audit_log` records `actor_user_id`, `action`, `target_merchant_id`,
`details` (JSON) and `created_at`. Current actions: `update_entitlements`,
`manual_payment`, `extend_subscription`, `set_extra_seats`,
`set_storage_packs`, `set_merchant_status`. The shop detail shows that shop's
rows; `/admin/audit` shows everything. Rows are append-only from the admin
role (select + insert only).

## 7. Testing

- `tests/unit/test_mfa.py` - TOTP vectors, replay, recovery codes, encryption,
  challenge tokens.
- `tests/unit/test_rate_limit.py` - admin API throttle.
- `api-tests/tests/platform_infra/test_admin_privacy.py` - admin requires auth,
  regular merchants get 403, and admin reads expose no end-customer PII
  (needs `ADMIN_API_TOKEN` to run the happy path).

Run locally:

```bash
backend/.venv/bin/python -m pytest tests/unit -q
# integration needs the dev database:
MYSTORE_INTEGRATION=1 DATABASE_URL_RUNTIME=... backend/.venv/bin/python -m pytest tests/integration -q
```

## 8. Troubleshooting

| Symptom | Cause / fix |
|---|---|
| `403 ADMIN_FORBIDDEN` | Flag not set (or stale): update `users.is_platform_admin`, sign out and in. |
| `403 ADMIN_MFA_REQUIRED` "Set up Google Authenticator" | No authenticator enrolled: open `/admin` and enroll. |
| `403 ADMIN_MFA_REQUIRED` "Sign in again" | Session predates enrollment: sign out and in with a code. |
| `403 ADMIN_HOST_MISMATCH` | Opened the console on the main domain: use the admin subdomain (or unset `ADMIN_HOST` in dev). |
| `403 ADMIN_NETWORK_DENIED` | Source IP is outside `ADMIN_ALLOWED_CIDRS`. |
| `401 MFA_CODE_INVALID` | Wrong/expired code, or a code already used: wait for the next 30s code or use a recovery code. |
| `401 MFA_CHALLENGE_INVALID` | Challenge older than 5 minutes: log in again. |
| `500 MFA_SECRET_UNREADABLE` | `MFA_SECRET_KEY`/`JWT_SECRET` changed: reset the `users.totp_*` columns and enroll again. |
| `permission denied for table ...` from an admin call | A new table was added to an admin query without a grant/RLS policy for `app_admin` - see migrations 0046-0048 for the pattern (policy fix, definer resolvers). |
