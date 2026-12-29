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
| Overview | `/admin` | Platform KPIs (shops, plan mix, subscription health, money, activation, security) with a 7/30/90-day toggle and deltas vs the prior period, a "Needs attention" queue that links into filtered shop lists, trend charts, security summary and usage-snapshot freshness. Auto-refreshes every 60s. |
| Shops | `/admin/merchants` | Every shop on the platform. All filters live in the URL (`q`, `status`, `plan_code`, `attention`, `sort`, `dir`) so views are shareable. Quick-view chips, health badges per row, sortable columns with direction, keyboard-accessible rows, CSV export (audited). |
| Shop detail | `/admin/merchants/:id` | One shop in tabs: **Summary** (identity, subscription, effective limits vs usage), **Plan & overrides** (direct plan change, comp plan, limit overrides, clear overrides, extend / seats / storage / suspend), **Billing** (manual payment, credit adjustments, invoices, credit ledger), **Usage**, **Audit**. |
| Items | `/admin/items` | Search across every shop's listings and block/unblock one item. Blocking hides it from the storefront and rejects new orders/recurring bills for it; the block is stored separately from the item so a merchant edit cannot clear it. Shows policy category, merchant-facing message and admin-only note. |
| Reports | `/admin/reports` | **Shops** and **Items** reports over a date range. Shop rows include orders, GMV, platform revenue, active/blocked items and last order. Item rows include orders, units, sales value, last sold and block state. Both have filters and audited CSV export. |
| Controls | `/admin/controls` | Platform-wide kill switches. Currently **UPI on bills**: when off, every server-generated bill and reminder omits the UPI QR/link and the free UPI bill maker hides its UPI field. Each shop's own UPI setting is preserved. Changes require a reason and are audited. |
| Security | `/admin/security` | Server security posture, platform-admin accounts (with full emails), 24h/7d/30d auth metrics, top failed-sign-in IPs, failed-login burst warning, filterable auth-event log, and the two-factor controls. |
| Audit | `/admin/audit` | Every admin write, newest first, readable summaries, before→after diffs, filterable by shop (typeahead), action, admin and date range, with CSV export. |

A subscription is three knobs - the base plan, extra staff seats and extra
storage packs - so the shop detail has one audited action for each, plus
extending the period and suspending the shop.

### Plan change vs. manual payment

- **Change plan** (`POST /admin/merchants/{id}/plan`) is an explicit override:
  it sets the subscription's plan, interval, status and period (or trial end),
  requires a reason, and never creates an invoice. Use it for corrections and
  comps-like plan switches.
- **Record a manual payment** (`POST /admin/merchants/{id}/manual-payment`) is
  the money path: it creates a paid platform invoice (at the exact catalog
  price, idempotent on the UTR) and grants the plan through the normal
  settlement function.
- Both are audited; the UI states the distinction on the plan-change form.

### Metrics definitions

- **Plan mix** (`trial_shops`, `micro_shops`, `base_qtr_shops`,
  `base_yr_shops`) counts `merchant_subscriptions.plan_code`; **subscription
  health** (`trialing_shops`, `grace_period_shops`, `paying_shops`) counts
  `status`, so a shop whose trial ended but is still on the trial plan shows in
  the plan mix while its health reflects the actual state.
- **MRR** is the catalog price of active paid plans prorated to 30 days; **ARR**
  is MRR × 12; **ARPU** is MRR / active paying shops.
- **Near cap** is `micro_free_order_cap - 2` accepted orders in the current
  quarter (Asia/Kolkata), read from `platform_billing_config`.
- **Active shops (7d/30d)** count usage snapshots with a `last_order_at` inside
  the window; **stale snapshots** count snapshots whose `updated_at` is more
  than an hour old.
- **Activation** stays: activated = 10 accepted orders within 90 days of
  signup; weekly habit = activated shops with 3+ orders/bookings in the last 7
  days.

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
  limited per IP (10/min) and per user (5/min). Blocked attempts are recorded as
  `rate_limited` auth events (deduplicated to one per IP/scope per minute), and
  admin gate rejections as `admin_access_denied` (metadata carries the error
  code only - never an email, password or token).
- Admin audit rows store the actor's IP and user agent
  (`admin_audit_log.actor_ip`, `actor_user_agent`; migration 0071) alongside the
  existing actor, action, target shop and JSON details.
- Platform-admin emails are visible only to the founder console through the
  `app.admin_list_admins()` SECURITY DEFINER resolver. End-customer PII is still
  never exposed to the admin role.
- Authenticator secrets are encrypted at rest (AES via Fernet, key derived
  from `MFA_SECRET_KEY`/`JWT_SECRET`); the database alone never exposes them.
  The Security page's posture checklist shows whether `MFA_SECRET_KEY`,
  `ADMIN_HOST`, `ADMIN_ALLOWED_CIDRS` and rate limiting are actually configured.
- The admin subdomain is a separate origin with its own sign-in - session
  isolation is intentional.
- Tokens live in `localStorage`, so any XSS is a session compromise. Keep the
  admin bundle dependency-light and consider a strict CSP.
- Grant the flag only through a controlled database change, never from the
  app.
- The platform credit ledger (`billing_credit_ledger`, re-created in
  migration 0071 after 0061 removed the old one) is readable by `app_admin` and
  writable only through `app.admin_adjust_credit()`; adjustments are capped at
  ±₹50,000 each.

## 5. API reference

All admin endpoints require a bearer access token from an admin account that
passed two-factor.

The public runtime config endpoint `GET /api/v1/public/runtime-config` exposes
only `{"upi_on_bills": boolean}` for the client-side UPI bill maker; it never
exposes the admin's reason or actor.

| Method | Path | Notes |
|---|---|---|
| `GET` | `/api/v1/admin/platform-stats` | Platform KPIs: shops, plan mix, subscription health, MRR/ARR, revenue mix, activity, storage, snapshot freshness, activation counters, attention counts |
| `GET` | `/api/v1/admin/daily-series` | `days` (1-365, default 60): new shops / collected revenue / accepted orders per day |
| `GET` | `/api/v1/admin/merchants` | `q` (name/slug), `status` (`active`/`paused`/`suspended`), `plan_code`, `attention` (`trial_ending`/`grace`/`paying`/`suspended`/`renewing`/`near_cap`/`dormant`/`comped`/`overridden`/`new_7d`), `sort` (`newest`/`oldest`/`gmv`/`revenue`/`name`/`orders`/`last_order`/`trial_end`/`period_end`), `sort_dir` (`asc`/`desc`), `limit` (1-200), `offset` |
| `GET` | `/api/v1/admin/merchants/export.csv` | Same filters as the list; CSV (max 5,000 rows); audited as `export_merchants` |
| `GET` | `/api/v1/admin/merchants/{merchant_id}` | Shop + subscription + usage + effective `entitlements`, `usage_aggregates`, `invoices`, `credit_ledger`, `credit_balance_paise`, `plan_defaults`, `platform_defaults` and last 50 audit rows |
| `PATCH` | `/api/v1/admin/merchants/{merchant_id}/entitlements` | Body: `comp_until`, `comp_plan_code` (`base_qtr_v1`/`base_yr_v1`), `plan_limits`, `override_notes` |
| `POST` | `/api/v1/admin/merchants/{merchant_id}/plan` | Body: `plan_code` (`trial_90_plus_90`/`micro_free`/`base_qtr_v1`/`base_yr_v1`), `period_end` or `days` (1-3650, paid plans need one), `reason` (3-240 chars). Direct override, no invoice. |
| `POST` | `/api/v1/admin/merchants/{merchant_id}/reset-overrides` | Body: `reason` (3-240 chars). Clears comp plan/date, `plan_limits`, notes, extra seats and extra storage packs. |
| `POST` | `/api/v1/admin/merchants/{merchant_id}/credit` | Body: `delta_paise` (±5,00,000, non-zero), `note` (3-240 chars). Writes `billing_credit_ledger` with `source='admin_adjustment'`. |
| `POST` | `/api/v1/admin/merchants/{merchant_id}/manual-payment` | Body: `amount_paise` (must equal the active catalog price), `plan_code`, `billing_interval` (`quarterly`/`yearly`), `utr` (4-40 chars), `note`. Retrying the same UTR with the same merchant/plan/amount returns the existing paid invoice; mismatched reuse is rejected. |
| `POST` | `/api/v1/admin/merchants/{merchant_id}/extend` | Body: `days` (1-3650); extends the trial or the paid period |
| `POST` | `/api/v1/admin/merchants/{merchant_id}/seats` | Body: `seats` (0-22); allocates extra staff seats |
| `POST` | `/api/v1/admin/merchants/{merchant_id}/storage` | Body: `packs` (0-100); allocates extra storage packs |
| `POST` | `/api/v1/admin/merchants/{merchant_id}/status` | Body: `status` (`active`/`suspended`), `reason` (required when suspending) |
| `GET` | `/api/v1/admin/controls` | Platform kill switches, currently `upi_on_bills` |
| `PUT` | `/api/v1/admin/controls/{control_key}` | Body: `enabled`, `reason` (3-240 chars). Currently supports `upi_on_bills` |
| `GET` | `/api/v1/admin/items` | `q`, `merchant_id`, `block_status` (`all`/`blocked`/`clear`), `limit`, `offset` — narrow moderation view across shops |
| `POST` | `/api/v1/admin/items/{item_id}/block` | Body: `reason_code`, `merchant_message`, `internal_note?`. Hides the item from storefront and order creation |
| `POST` | `/api/v1/admin/items/{item_id}/unblock` | Body: `reason` |
| `GET` | `/api/v1/admin/reports/shops` | `since`, `until`, `q`, `status` (`all`/`active`/`paused`/`suspended`), `limit`, `offset` |
| `GET` | `/api/v1/admin/reports/shops/export.csv` | Same filters; audited as `export_report_shops` |
| `GET` | `/api/v1/admin/reports/items` | `since`, `until`, `q`, `merchant_id`, `block_status` (`all`/`blocked`/`clear`), `limit`, `offset` |
| `GET` | `/api/v1/admin/reports/items/export.csv` | Same filters; audited as `export_report_items` |
| `GET` | `/api/v1/admin/growth-metrics` | Activation KPIs |
| `GET` | `/api/v1/admin/admins` | Platform-admin directory (id, email, status, MFA, created, last admin action) |
| `GET` | `/api/v1/admin/plans` | Active plan catalog + platform billing config defaults |
| `GET` | `/api/v1/admin/security/overview` | Posture, admin accounts, 24h/7d/30d auth metrics, top failed-sign-in IPs, recent auth events, burst warning |
| `GET` | `/api/v1/admin/security/auth-events` | `event`, `since`, `until`, `ip`, `limit`, `offset` - auth event log (email hashes/IPs/metadata only) |
| `GET` | `/api/v1/admin/audit` | `merchant_id`, `action`, `actor_user_id`, `since`, `until`, `limit`, `offset` |
| `GET` | `/api/v1/admin/audit/export.csv` | Same filters as the audit list; CSV (max 10,000 rows); audited as `export_audit` |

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
`details` (JSON), `actor_ip`, `actor_user_agent` and `created_at`. Current
actions: `update_entitlements`, `manual_payment`, `extend_subscription`,
`set_extra_seats`, `set_storage_packs`, `set_merchant_status`, `change_plan`,
`reset_overrides`, `adjust_credit`, `set_platform_control`, `block_item`,
`unblock_item`, `export_merchants`, `export_audit`, `export_report_shops`,
`export_report_items`. The shop detail shows that shop's rows; `/admin/audit`
shows everything with filters for shop, action, admin and date range. Rows are
append-only from the admin role (select + insert only).

`update_entitlements`, `change_plan` and `reset_overrides` store `before` and
`after` snapshots in `details`; the UI renders a readable before→after diff.
Actor labels come from `app.admin_list_admins()` so the log shows the admin's
email instead of a UUID prefix.

## 7. Testing

- `tests/unit/test_mfa.py` - TOTP vectors, replay, recovery codes, encryption,
  challenge tokens.
- `tests/unit/test_rate_limit.py` - admin API throttle.
- `tests/unit/test_admin.py` - override key guards, plan-change and credit
  validation, sort-clause whitelist and CSV formula-injection guard.
- `api-tests/tests/platform_infra/test_admin_privacy.py` - every admin read
  requires auth, regular merchants get `403 ADMIN_FORBIDDEN`, and admin reads
  (including the new security/plans/admins/merchant-detail endpoints) expose
  no end-customer PII (needs `ADMIN_API_TOKEN` to run the happy path).
- `backend/db/verification/0011_rls_and_pg19_verification.sql` - RLS,
  privileges and PG19 invariants (also run in CI against a fresh migrated
  database).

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
| `422 ADMIN_PERIOD_INVALID` | Plan change period end is in the past: choose a future date or a positive number of days. |
| `404 SUBSCRIPTION_NOT_FOUND` | The shop has no `merchant_subscriptions` row: only shops created through the app have one. |
| `permission denied for table ...` from an admin call | A new table was added to an admin query without a grant/RLS policy for `app_admin` - see migrations 0046-0048 and 0071 for the pattern (policy fix, definer resolvers). |

## 9. Database objects added by migration 0071

`backend/db/migrations/0071_admin_console_v2.sql`:

- `admin_audit_log`: adds `actor_ip inet`, `actor_user_agent text`.
- `billing_credit_ledger` (re-created; dropped in 0061): `merchant_id`,
  `delta_paise`, `source = 'admin_adjustment'`, `note`, `created_by`,
  `created_at`; RLS enabled, `app_admin` has SELECT only, writes go through
  `app.admin_adjust_credit()`.
- `auth_events_created_idx` on `(created_at DESC, id DESC)`.
- Functions (all `SECURITY DEFINER`, `REVOKE ALL FROM PUBLIC`, granted to
  `app_admin` only): `app.admin_platform_stats()`,
  `app.admin_daily_series(integer)`, `app.admin_merchant_usage(uuid)`,
  `app.admin_set_subscription_plan(uuid, text, timestamptz)`,
  `app.admin_reset_overrides(uuid)`,
  `app.admin_adjust_credit(uuid, bigint, varchar)`,
  `app.admin_list_admins()`.

## 10. Database objects added by migration 0076

`backend/db/migrations/0076_platform_controls_item_moderation_and_reports.sql`:

- `platform_controls` — key/value runtime switches (seeded with
  `upi_on_bills = true`), admin-readable, written only through
  `app.admin_set_platform_control(text, boolean, text)`.
- `platform_item_blocks` — active and lifted item blocks, separate from
  `catalog_items`; one active block per item via a partial unique index.
- Functions: `app.platform_upi_on_bills_enabled()`,
  `app.catalog_item_is_blocked(uuid)`, `app.admin_list_items(...)`,
  `app.admin_block_item(...)`, `app.admin_unblock_item(...)`,
  `app.admin_shop_report(...)`, `app.admin_item_report(...)`.
- Text policy is enforced in
  `backend/src/app/content_policy.py` before item, category and shop text is
  written. The matched term is never returned to the client.
