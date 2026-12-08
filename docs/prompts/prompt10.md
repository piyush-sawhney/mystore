# Specification: SaaS Billing, Dynamic Entitlements, Razorpay UPI Checkout & Grandfather-Freeze Engine (PostgreSQL 18 + FastAPI)

## 1. Product & Architectural Context
Design and implement the PostgreSQL 18 database schema, RLS & least-privilege grants, dynamic entitlement resolver, Razorpay 1-tap UPI & optional AutoPay webhook processor, GST-inclusive platform invoicing, 1-tap universal data export, and renewal/referral worker jobs for a mass-volume Indian micro-business SaaS PWA.

This module sits on top of the existing 34-table PostgreSQL 18 foundation (`app_runtime`, `app_admin`, and `app_worker` pools; zero Redis; zero paid SMS/email servers; free VAPID Web Push).

**Locked Commercial & Product Rules (MVP 1):**
- **Permanent Platform Branding:** `app.in` branding on public storefronts, Digital Parchis (`/o/:token`), printable bills, and WhatsApp footers is **unconditional across all tiers**. No white-label tier and no custom domains in MVP 1.
- **1-Tap Data Export for Everyone:** Full merchant data export (Customers, Khata, Items, Orders, Payments, Money, Tasks as clean UTF-8 CSVs in a ZIP archive) is **free and unrestricted forever** on every plan (`trial_90d`, `free_basic`, `solo`, `shop_pro`) to eliminate vendor lock-in anxiety.
- **90-Day Full Trial (`trial_90d`) -> 7-Day Grace -> Zero-Exception Grandfather & Freeze (`free_basic`):** Zero payment method or UPI mandate asked during onboarding.
- **Zero-Exception Grandfather & Freeze Law (Day 91+):**
  1. **Zero Forced Reversions:** Never unpublish items, never revert custom `merchants.settings.message_templates`, never revoke `merchant_members.is_active`, and never alter anything already configured for customers.
  2. **Zero Customer-Facing Blocks:** Storefront browsing, item price/stock/`Out of Stock`/`away_until`/`weekly_hours`/UPI/call-toggle edits, incoming storefront requests, confirmations, Digital Parchis, UPI payment claims/verifications, Khata `You Got` (`payment_received`) entries, and inbound `new_order`/`payment_claim` Web Push alerts stay **unlimited forever**.
  3. **Zero Destructive Downgrade Jobs:** Never mutate merchant operational tables when a trial or paid period ends. Compute `EffectiveEntitlements` dynamically at request time from `merchant_subscriptions` so downgrades are non-destructive and upgrades unlock in 0 ms.

---

## 2. Canonical Shagun Pricing Ladder (All-In, 18% GST-Inclusive)

Every checkout total ends in **`1`** and quotes the exact all-in UPI amount (never surprise micro-merchants with `+18% GST` at payment time). All monetary storage uses integer `BIGINT` paise.

| Plan Code | Billing Interval | Gross All-In (Paise / INR) | Taxable Base (Paise) | 18% GST (Paise) | Included Seats | Extra Seat Add-On (All-In) |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| `trial_90d` | `free` (90 days) | `0` (₹0) | `0` | `0` | 3 | N/A |
| `free_basic` | `free` (Forever) | `0` (₹0) | `0` | `0` | 1 (Owner) | N/A |
| `solo` | `quarterly` (90d) | `11100` (**₹111**) | `9407` | `1693` | 1 (Owner) | Upgrade to `shop_pro` |
| `solo` | `yearly` (365d) | `40100` (**₹401**) | `33983` | `6117` | 1 (Owner) | Upgrade to `shop_pro` |
| `shop_pro` | `quarterly` (90d) | `30100` (**₹301**) | `25508` | `4592` | **3** (Owner + 2) | **`+5000` (₹50/qtr)** -> ₹351, ₹401, ₹451... |
| `shop_pro` | `yearly` (365d) | `100100` (**₹1,001**) | `84831` | `15269` | **3** (Owner + 2) | **`+15000` (₹150/yr)** -> ₹1,151, ₹1,301, ₹1,451... |

*Exact GST Back-Calculation Formula (SAC `998314` — IT Design & SaaS Hosting):*
- `taxable_amount_paise = ROUND(gross_amount_paise * 100.0 / 118.0)::BIGINT`
- `total_gst_paise = gross_amount_paise - taxable_amount_paise`
- If buyer's `merchant_finance_profiles.state_code` matches platform's `PLATFORM_STATE_CODE` (or buyer state is NULL): intra-state (`cgst_paise = total_gst_paise / 2`, `sgst_paise = total_gst_paise - cgst_paise`, `igst_paise = 0`).
- Else: inter-state (`cgst_paise = 0`, `sgst_paise = 0`, `igst_paise = total_gst_paise`).
- If platform is pre-GST registration (`PLATFORM_GST_ENABLED = false` in config): `gst_rate_bps = 0`, `taxable_amount_paise = gross_amount_paise`, all tax columns `0` (issues a simple Payment Receipt until threshold is crossed).

### Zero-Proration Extra Staff Seat Rules (`shop_pro`)
- **Concurrent Active Seats Only:** Deactivating one helper and inviting another reuses the same paid seat at ₹0 extra cost.
- **Adding a Seat Mid-Cycle (No Micro-Proration):**
  - If `remaining_days > 14`: Owner pays a single flat UPI top-up (`5000` paise for quarterly plan; `15000` paise for yearly plan) per added seat. Payment immediately increments `extra_staff_seats` and rolls into subsequent renewals (`base_paise + extra_staff_seats * extra_seat_paise`).
  - If `remaining_days <= 14`: Increment `extra_staff_seats` immediately at **₹0** for the remaining days; the new seat count bills cleanly on the upcoming renewal.
- **Reducing Extra Seats:** Owner sets `scheduled_extra_staff_seats < extra_staff_seats` anytime (provided active `merchant_members` count `<= 3 + scheduled_extra_staff_seats`). Applies automatically on the next renewal with zero refund complexity.
- **Hard Abuse Ceiling:** Cap `extra_staff_seats <= 22` (max 25 total seats on self-serve; higher via Founder Admin override).

---

## 3. PostgreSQL 18 Schema & Migration (`0013_saas_billing_and_entitlements.sql`)

### A. Static Plan Catalog & Sequence Infrastructure
1. **`billing_plans`** (Seeded Reference Catalog — Public/Runtime Read-Only)
   - `plan_code` (`TEXT NOT NULL` — check: `'trial_90d'`, `'free_basic'`, `'solo'`, `'shop_pro'`)
   - `billing_interval` (`TEXT NOT NULL` — check: `'free'`, `'quarterly'`, `'yearly'`)
   - `display_name` (`VARCHAR(60) NOT NULL`)
   - `base_price_paise` (`BIGINT NOT NULL CHECK (base_price_paise >= 0)`)
   - `included_seats` (`INTEGER NOT NULL CHECK (included_seats >= 1)`)
   - `extra_seat_price_paise` (`BIGINT NULLABLE CHECK (extra_seat_price_paise IS NULL OR extra_seat_price_paise > 0)`)
   - `period_days` (`INTEGER NOT NULL CHECK (period_days >= 0)` — `90` for trial/quarterly, `365` for yearly, `0` for free_basic)
   - `default_limits` (`JSONB NOT NULL` — canonical limit defaults per plan)
   - `is_active` (`BOOLEAN NOT NULL DEFAULT true`)
   - `PRIMARY KEY (plan_code, billing_interval)`

2. **`platform_invoice_sequences`** (Gap-Free Fiscal-Year Platform GST Invoice Counter)
   - `financial_year` (`CHAR(7) PRIMARY KEY` — e.g. `'2026-27'`, computed in `Asia/Kolkata` Apr–Mar)
   - `next_seq` (`INTEGER NOT NULL DEFAULT 1 CHECK (next_seq >= 1)`)
   - Used via PostgreSQL 18 `UPDATE platform_invoice_sequences SET next_seq = next_seq + 1 WHERE financial_year = $1 RETURNING old.next_seq` inside `app_worker` payment settlement.

### B. `merchant_subscriptions` Extensions (1:1 per `merchant_id`)
Ensure `merchant_subscriptions` contains these exact columns and constraints (updating earlier `0003` definition cleanly):
- `merchant_id` (`UUID PRIMARY KEY REFERENCES merchants(id) ON DELETE CASCADE`)
- `plan_code` (`TEXT NOT NULL DEFAULT 'trial_90d'` — check: `'trial_90d'`, `'free_basic'`, `'solo'`, `'shop_pro'`)
- `billing_interval` (`TEXT NOT NULL DEFAULT 'free'` — check: `'free'`, `'quarterly'`, `'yearly'`)
- `status` (`TEXT NOT NULL DEFAULT 'trialing'` — check: `'trialing'`, `'active'`, `'grace_period'`, `'downgraded'`, `'canceled'`)
- `plan_price_paise` (`BIGINT NOT NULL DEFAULT 0 CHECK (plan_price_paise >= 0)` — snapshot of current cycle gross price including seats for accurate Admin MRR)
- `extra_staff_seats` (`INTEGER NOT NULL DEFAULT 0 CHECK (extra_staff_seats BETWEEN 0 AND 22)`)
- `scheduled_extra_staff_seats` (`INTEGER NULLABLE CHECK (scheduled_extra_staff_seats IS NULL OR scheduled_extra_staff_seats BETWEEN 0 AND 22)`)
- `trial_starts_at` (`TIMESTAMPTZ NOT NULL DEFAULT now()`)
- `trial_ends_at` (`TIMESTAMPTZ NOT NULL DEFAULT now() + interval '90 days'`)
- `current_period_start` (`TIMESTAMPTZ NULLABLE`)
- `current_period_end` (`TIMESTAMPTZ NULLABLE`)
- `grace_until` (`TIMESTAMPTZ NULLABLE` — set to `COALESCE(current_period_end, trial_ends_at) + interval '7 days'`)
- `comp_until` (`TIMESTAMPTZ NULLABLE` — founder goodwill extension OR earned referral free months; extends active access without corrupting paid cycle dates)
- `comp_plan_code` (`TEXT NULLABLE CHECK (comp_plan_code IS NULL OR comp_plan_code IN ('solo', 'shop_pro'))`)
- `autopay_enabled` (`BOOLEAN NOT NULL DEFAULT false`)
- `razorpay_customer_id` (`VARCHAR(64) NULLABLE`)
- `razorpay_subscription_id` (`VARCHAR(64) UNIQUE NULLABLE`)
- `plan_limits` (`JSONB NOT NULL DEFAULT '{}'` — sparse Founder Admin overrides only; merged over `billing_plans.default_limits` at runtime)
- `override_notes` (`VARCHAR(240) NULLABLE`)
- `last_renewal_nudge_at` (`TIMESTAMPTZ NULLABLE`)
- `created_at`, `updated_at`
- *Constraints & Indexes:*
  - `CHECK (plan_code = 'shop_pro' OR extra_staff_seats = 0)`
  - Partial worker index for renewal/grace nudges: `(COALESCE(current_period_end, trial_ends_at) ASC) WHERE status IN ('trialing', 'active', 'grace_period')`

### C. Platform Billing Payments, Webhooks & Referral Rewards
3. **`billing_payments`** (Every 1-Tap UPI Renewal, Upgrade, AutoPay Charge & Seat Top-Up)
   - `id` (`UUID PRIMARY KEY DEFAULT uuidv7()`)
   - `merchant_id` (`UUID NOT NULL REFERENCES merchants(id) ON DELETE CASCADE`)
   - `payment_purpose` (`TEXT NOT NULL` — check: `'plan_upgrade'`, `'plan_renewal'`, `'autopay_charge'`, `'extra_seat_topup'`)
   - `target_plan_code` (`TEXT NOT NULL` — check: `'solo'`, `'shop_pro'`)
   - `target_interval` (`TEXT NOT NULL` — check: `'quarterly'`, `'yearly'`)
   - `extra_seats_delta` (`INTEGER NOT NULL DEFAULT 0 CHECK (extra_seats_delta >= 0)`)
   - `total_extra_seats_snapshot` (`INTEGER NOT NULL DEFAULT 0 CHECK (total_extra_seats_snapshot >= 0)`)
   - `status` (`TEXT NOT NULL DEFAULT 'created'` — check: `'created'`, `'captured'`, `'failed'`, `'refunded'`)
   - **All-In GST Invoice Breakdown (Paise):**
     - `gross_amount_paise` (`BIGINT NOT NULL CHECK (gross_amount_paise > 0)`)
     - `taxable_amount_paise` (`BIGINT NOT NULL CHECK (taxable_amount_paise >= 0)`)
     - `gst_rate_bps` (`INTEGER NOT NULL DEFAULT 1800 CHECK (gst_rate_bps IN (0, 1800))`)
     - `cgst_paise` (`BIGINT NOT NULL DEFAULT 0`)
     - `sgst_paise` (`BIGINT NOT NULL DEFAULT 0`)
     - `igst_paise` (`BIGINT NOT NULL DEFAULT 0`)
     - `sac_code` (`VARCHAR(10) NOT NULL DEFAULT '998314'`)
     - `platform_invoice_number` (`VARCHAR(40) UNIQUE NULLABLE` — assigned ONLY on `'captured'`, e.g. `'INV/2026-27/000042'`)
     - `buyer_legal_name_snapshot` (`VARCHAR(160) NULLABLE`)
     - `buyer_gstin_snapshot` (`CHAR(15) NULLABLE`)
     - `buyer_state_code_snapshot` (`CHAR(2) NULLABLE`)
   - **Razorpay Identifiers:**
     - `razorpay_order_id` (`VARCHAR(64) UNIQUE NULLABLE`)
     - `razorpay_payment_id` (`VARCHAR(64) UNIQUE NULLABLE`)
     - `razorpay_subscription_id` (`VARCHAR(64) NULLABLE`)
     - `payment_method` (`VARCHAR(32) NULLABLE` — `'upi'`, `'card'`, `'netbanking'`)
   - `period_granted_start` (`TIMESTAMPTZ NULLABLE`)
   - `period_granted_end` (`TIMESTAMPTZ NULLABLE`)
   - `captured_at` (`TIMESTAMPTZ NULLABLE`)
   - `created_by` (`UUID NULLABLE REFERENCES users(id) ON DELETE SET NULL`)
   - `created_at`, `updated_at`
   - *Constraints & Indexes:*
     - `CHECK (taxable_amount_paise + cgst_paise + sgst_paise + igst_paise = gross_amount_paise)`
     - `CHECK ((status = 'captured') = (captured_at IS NOT NULL))`
     - `(merchant_id, created_at DESC, id DESC)` (workspace billing history + invoice downloads)

4. **`billing_webhook_events`** (Zero-Redis Idempotent Webhook Audit Log — `app_worker` Only)
   - `id` (`UUID PRIMARY KEY DEFAULT uuidv7()`)
   - `provider` (`TEXT NOT NULL DEFAULT 'razorpay'`)
   - `provider_event_id` (`VARCHAR(120) UNIQUE NOT NULL` — Razorpay `x-razorpay-event-id` header)
   - `event_type` (`VARCHAR(80) NOT NULL` — e.g. `'payment.captured'`, `'order.paid'`, `'subscription.charged'`, `'subscription.halted'`, `'subscription.cancelled'`)
   - `merchant_id` (`UUID NULLABLE REFERENCES merchants(id) ON DELETE SET NULL`)
   - `processing_status` (`TEXT NOT NULL DEFAULT 'received'` — check: `'received'`, `'processed'`, `'ignored'`, `'failed'`)
   - `payload` (`JSONB NOT NULL`)
   - `error_message` (`TEXT NULLABLE`)
   - `processed_at` (`TIMESTAMPTZ NULLABLE`)
   - `created_at` (`TIMESTAMPTZ NOT NULL DEFAULT now()`)

5. **`referral_rewards`** (Zero-Cash Viral Referral Ledger — 1 Credit Per Referred Merchant)
   - `id` (`UUID PRIMARY KEY DEFAULT uuidv7()`)
   - `referrer_merchant_id` (`UUID NOT NULL REFERENCES merchants(id) ON DELETE CASCADE`)
   - `referred_merchant_id` (`UUID UNIQUE NOT NULL REFERENCES merchants(id) ON DELETE CASCADE`)
   - `reward_days` (`INTEGER NOT NULL DEFAULT 30 CHECK (reward_days > 0)`)
   - `qualifying_orders_count` (`INTEGER NOT NULL CHECK (qualifying_orders_count >= 3)`)
   - `granted_at` (`TIMESTAMPTZ NOT NULL DEFAULT now()`)
   - *Constraint:* `CHECK (referrer_merchant_id <> referred_merchant_id)`

### D. RLS & Least-Privilege Role Grants
- **`app_runtime`:**
  - `SELECT` ONLY on `billing_plans`, `merchant_subscriptions`, `billing_payments`, `referral_rewards` (strictly scoped by `merchant_id = app.current_merchant_id() AND app.access_mode() = 'workspace'`).
  - **Zero `INSERT`/`UPDATE`/`DELETE`** on `merchant_subscriptions`, `billing_webhook_events`, `platform_invoice_sequences`, or `referral_rewards`.
  - Checkout creation inserts a `'created'` pending row into `billing_payments` (or calls a narrow `SECURITY DEFINER` function `app.create_pending_billing_payment(...)` verifying `status = 'created'`).
- **`app_worker`:** Sole runtime role with `INSERT`/`UPDATE` on `merchant_subscriptions`, `billing_payments`, `billing_webhook_events`, `platform_invoice_sequences`, and `referral_rewards`.
- **`app_admin`:** Read access on `billing_plans`, `merchant_subscriptions`, `billing_payments` (metadata & totals for MRR/ARR), `referral_rewards`, plus audited `UPDATE` on `merchant_subscriptions` (`comp_until`, `comp_plan_code`, `plan_limits`, `override_notes`) strictly inside audited Founder Admin transactions.

---

## 4. Dynamic Entitlement Resolver & Zero-Exception Enforcement Matrix

### A. Pure Deterministic Resolution (`resolve_effective_entitlements(sub, now)`)
Evaluate inside workspace middleware (never trust cached JWT claims):
1. **Determine Effective Plan Tier (`effective_plan`):**
   - If `sub.comp_until IS NOT NULL AND sub.comp_until > now`: active on `COALESCE(sub.comp_plan_code, CASE WHEN sub.plan_code IN ('solo', 'shop_pro') THEN sub.plan_code ELSE 'solo' END)`.
   - Else if `sub.plan_code IN ('solo', 'shop_pro') AND sub.current_period_end > now`: active on `sub.plan_code`.
   - Else if `sub.plan_code = 'trial_90d' AND sub.trial_ends_at > now`: active on `'trial_90d'` (full Solo + 3 seats + GST/Profit preview).
   - Else if `sub.grace_until IS NOT NULL AND sub.grace_until > now`: **7-Day Grace Period** — keep full prior tier access active while setting `in_grace_period = true` for the gentle amber Home banner.
   - Else: **`effective_plan = 'free_basic'`** (Zero-Exception Grandfather & Freeze).
2. **Compute `max_active_seats`:**
   - Start from `default_limits.max_staff` (`1` for `free_basic`/`solo`, `3` for `trial_90d`, `3 + sub.extra_staff_seats` for `shop_pro`), overridden if `sub.plan_limits->>'max_staff'` is explicitly set by Founder Admin.
3. **Merge Sparse Admin Overrides:** `effective_limits = { ...plan_defaults, ...sub.plan_limits }`.

### B. Exact Enforcement Rules Across All Endpoints

| Feature / Endpoint | `free_basic` (Day 98+) | `solo` (₹111/qtr) | `shop_pro` (₹301/qtr+) | HTTP Error Code on Freeze |
| :--- | :--- | :--- | :--- | :--- |
| **Storefront (`/:slug`), Storefront Orders, Digital Parchi, UPI Claims, Payment Verify, `You Got` Khata, Inbound Order/Claim Push, 1-Tap Full Data Export** | **Unlimited Forever** | **Unlimited** | **Unlimited** | *Never blocked* |
| **Edit existing item price, stock, `Out of Stock`, `away_until`, `weekly_hours`, UPI ID, call toggle** | **Allowed Forever** | **Allowed** | **Allowed** | *Never blocked* |
| **Existing custom `message_templates` rendering** | **Grandfathered (Never Reverted)** | **Allowed** | **Allowed** | *Never reverted* |
| **`PATCH /settings` editing `message_templates`** | **Frozen** | **Allowed** | **Allowed** | `402 PLAN_UPGRADE_REQUIRED` (`solo`) |
| **`POST /items` (New Item)** | Allowed only if active items `< 10` (existing `>10` items stay live!) | Unlimited | Unlimited | `402 PLAN_LIMIT_REACHED` (`max_items`) |
| **New Categories, Variants, Modifiers, New R2 Media Uploads (`:presign-upload`), Slug Change** | **Frozen** (existing variants/photos stay live) | Allowed (up to `250 MB` R2) | Allowed (up to `1024 MB` R2) | `402 PLAN_UPGRADE_REQUIRED` (`solo`) |
| **`POST /orders` (Workspace / Walk-In Manual Bill)** | **15 / calendar month** (in `merchants.timezone`) | Unlimited | Unlimited | `402 PLAN_LIMIT_REACHED` (`max_manual_orders_mo`) |
| **`POST /customers/:id/ledger` (`manual_debit` / `You Gave`)** | **15 / calendar month** | Unlimited | Unlimited | `402 PLAN_LIMIT_REACHED` (`max_khata_debits_mo`) |
| **Recurring Bills (`POST /recurring-plans`, `:bill-now`)** | **Frozen** (existing bills remain payable) | Unlimited | Unlimited | `402 PLAN_UPGRADE_REQUIRED` (`solo`) |
| **Money (`POST /money/entries`, `GET /money/cashflow`) & Tasks (`POST /tasks`, Daily 8:30 PM Push)** | **Frozen** (past records readable/exportable; existing tasks completable) | Unlimited | Unlimited | `402 PLAN_UPGRADE_REQUIRED` (`solo`) |
| **In-App History Window (`GET /orders`, `/ledger`)** | Last **90 days** (full history always in 1-Tap Export) | Unlimited | Unlimited | Clamped with `history_window_days: 90` metadata |
| **Staff Seats (`merchant_members` > 1)** | **Paused** (Owner keeps full access) | **Paused** (Owner keeps full access) | **`3 + extra_staff_seats`** | `403 SEAT_PAUSED_PLAN_REQUIRED` |
| **GST Invoicing (`:finalize-invoice` with GST, CA CSV Export, Customer B2B GSTIN)** | **Frozen** | **Frozen** | **Allowed** | `402 PLAN_UPGRADE_REQUIRED` (`shop_pro`) |
| **Buying Cost (`cost_price_paise`) & Estimated Profit (`GET /money/profit`)** | **Frozen** | **Frozen** | **Allowed** | `402 PLAN_UPGRADE_REQUIRED` (`shop_pro`) |

### C. Non-Destructive Staff Seat Pause Behavior (Downgrading from `shop_pro`)
- Never set `merchant_members.is_active = false` on downgrade.
- In `withWorkspaceContext`, after loading live `member`: if `member.role <> 'owner'` AND `active_seats_count > effective_entitlements.max_active_seats` (or `effective_plan IN ('free_basic', 'solo')`):
  - Return `403 SEAT_PAUSED_PLAN_REQUIRED` with clear non-alarmist message (*"Your shop's team plan needs renewal — ask the owner to reactivate Shop Pro"*).
- In `GET /today` for the **Owner**: whenever any staff seats are plan-paused, automatically merge open tasks and active orders assigned to paused staff into the Owner's queue so **zero customer follow-ups are ever dropped**.

---

## 5. Key FastAPI + `psycopg` 3.3+ Transactional Workflows

1. **1-Tap UPI Checkout & Seat Top-Up (`POST /api/v1/m/:merchantId/billing/checkout` — `Idempotency-Key` Required, Owner Only):**
   - Inputs: `{ purpose: 'plan_upgrade' | 'plan_renewal' | 'extra_seat_topup', plan_code: 'solo' | 'shop_pro', billing_interval: 'quarterly' | 'yearly', extra_staff_seats?: int }`.
   - For `'extra_seat_topup'` on active `'shop_pro'`:
     - Compute `remaining_days = (current_period_end - now()).days`.
     - If `remaining_days <= 14`: **Zero-Proration Free Unlock** — call internal billing worker service to increment `extra_staff_seats` immediately at ₹0 and return `{ zero_cost_unlock: true, effective_seats }`.
     - If `remaining_days > 14`: charge flat `5000 * delta` (quarterly) or `15000 * delta` (yearly).
   - For `'plan_upgrade'` / `'plan_renewal'`: compute exact all-in total (`base_price_paise + extra_staff_seats * extra_seat_price_paise`), back-calculate GST breakdown using merchant's `merchant_finance_profiles` snapshot, create a Razorpay Order (`notes: { merchant_id, billing_payment_id }`), persist `'created'` row in `billing_payments`, and return `{ razorpay_order_id, amount_paise, key_id, checkout_display }`.

2. **Optional Razorpay UPI AutoPay (`POST /api/v1/m/:merchantId/billing/autopay` & `:cancel-autopay`):**
   - Strictly opt-in toggle for merchants who prefer hands-off quarterly/annual renewals on fixed seat counts.
   - If an AutoPay merchant later changes `extra_staff_seats`, cancel/pause the old fixed-amount Razorpay subscription cleanly and surface a 1-tap prompt to switch to 1-tap UPI or re-confirm AutoPay at the new total.

3. **Idempotent Razorpay Webhook Processor (`POST /api/v1/webhooks/razorpay` — `app_worker` Pool):**
   - Verify `X-Razorpay-Signature` via constant-time HMAC-SHA256 against `RAZORPAY_WEBHOOK_SECRET` on raw request bytes. Reject invalid signatures with `401`.
   - Insert `x-razorpay-event-id` into `billing_webhook_events` (`ON CONFLICT (provider_event_id) DO NOTHING`). If conflict, return `200 OK` immediately.
   - Inside one PostgreSQL 18 transaction (acquiring lock on `merchants` first per canonical lock hierarchy):
     - Lock `billing_payments` row (`FOR UPDATE`). If already `'captured'`, mark event `'ignored'` and return `200`.
     - Verify `razorpay_payload.amount == billing_payments.gross_amount_paise` (reject tamper/mismatch).
     - Bump `platform_invoice_sequences` (`RETURNING old.next_seq`) to mint gap-free `platform_invoice_number` (`INV/2026-27/000001`).
     - Update `billing_payments` (`status = 'captured'`, `captured_at = now()`, `platform_invoice_number`, `razorpay_payment_id`, `period_granted_start/end`).
     - Update `merchant_subscriptions` (`RETURNING old.*, new.*`):
       - For `plan_upgrade` / `plan_renewal` / `autopay_charge`: extend from `GREATEST(now(), COALESCE(current_period_end, now())) + interval '90 days'` (or `'365 days'`), set `grace_until = new_end + interval '7 days'`, apply `scheduled_extra_staff_seats` if set, set `status = 'active'`, update `plan_price_paise` (used by Founder Admin MRR: quarterly ÷ 3, yearly ÷ 12).
       - For `extra_seat_topup`: increment `extra_staff_seats += delta` and update `plan_price_paise`.
     - Mark `billing_webhook_events.processing_status = 'processed'`.
   - Post-commit: bust merchant membership/entitlement cache and send a free VAPID confirmation notification to the owner.

4. **1-Tap Universal Data Export (`GET /api/v1/m/:merchantId/export` — Owner Only, Zero Plan Gate):**
   - Streams a ZIP archive directly from FastAPI (`StreamingResponse`, zero temp disk bloat, compatible with `read_only: true` containers) containing 7 clean UTF-8-BOM CSV files (Excel-ready for Indian CAs and owners):
     1. `customers.csv` (name, phone, Khata balance in INR, GSTIN)
     2. `khata_ledger.csv` (chronological statement with void flags)
     3. `catalog_items.csv` (items, variants, stock, buying cost)
     4. `orders.csv` (orders, statuses, GST breakdown, invoice numbers)
     5. `order_payments.csv` (verified inflows, refunds, UTRs)
     6. `money_entries.csv` (expenses, other income, categories, input GST)
     7. `tasks.csv` (open and completed tasks)
   - Enforces a lightweight per-merchant cooldown (e.g. 1 export per 5 minutes via Postgres timestamp or `api_idempotency_keys`) to prevent accidental double-tap spam while remaining 100% free on every plan forever.

5. **Background Billing Workers (`app_worker`):**
   - **`runSubscriptionLifecycleAndNudges` (Daily 10:00 IST):**
     - Transitions expired trials/periods into `'grace_period'` (`7 days`) and post-grace rows into `'downgraded'` (`plan_code = 'free_basic'`) cleanly for accurate Admin reporting (purely status bookkeeping — zero operational data mutation).
     - Dispatches free VAPID Web Push nudges with live value recaps from `merchant_usage_snapshots`:
       - **Day 75 of Trial:** *"In 75 days you handled {orders} orders & ₹{gmv} in sales. Continue unlimited for ₹111/quarter."*
       - **7 Days Before Renewal:** 1-tap UPI renewal link (skipped if AutoPay active).
       - **Day 1 of Grace Period:** Calm 7-day reminder confirming their storefront is still live.
   - **`processReferralRewards` (Daily 03:00 IST):**
     - Finds merchants where `referred_by_merchant_id IS NOT NULL`, not yet in `referral_rewards`, and `merchant_usage_snapshots.orders_confirmed_total >= 3` (verified real usage — prevents fake signup abuse).
     - Atomically inserts into `referral_rewards` and extends `comp_until = GREATEST(now(), COALESCE(comp_until, current_period_end, trial_ends_at)) + interval '30 days'` for **both** referrer and referred merchant.

---

## 6. Workspace Billing & Export API Surface

All workspace routes live under `/api/v1/m/:merchantId` (Owner-only permission `subscription.manage`, except `GET /billing/entitlements` which returns the lightweight UI feature map to all active workspace members):

| Method & Path | Permission | Purpose |
| :--- | :--- | :--- |
| `GET /billing/entitlements` | `workspace.access` | Returns `{ effective_plan, status, in_grace_period, days_remaining, trial_ends_at, current_period_end, max_active_seats, active_seats_count, limits, usage_this_month: { active_items, manual_orders, khata_debits } }`. |
| `GET /billing/plans` | `subscription.manage` | Returns the Shagun ladder (`Solo` ₹111/₹401, `Shop Pro` ₹301/₹1,001, extra seat ₹50/₹150) + exact computed renewal quote for current seats. |
| `POST /billing/checkout` | `subscription.manage` | `Idempotency-Key` required. Creates 1-tap Razorpay UPI Order for upgrade, renewal, or mid-cycle seat top-up (or executes ₹0 unlock if `<= 14 days` remain). |
| `PATCH /billing/seats/schedule` | `subscription.manage` | Lower `scheduled_extra_staff_seats` for the next billing cycle (zero refund math). |
| `POST /billing/autopay` · `DELETE /billing/autopay` | `subscription.manage` | Opt-in or cancel optional Razorpay UPI AutoPay mandate. |
| `GET /billing/invoices` · `GET /billing/invoices/:paymentId/bill` | `subscription.manage` | List past platform payments + render printable GST Tax Invoice (SAC `998314`, CGST/SGST or IGST split) client-side at ₹0 server PDF cost. |
| `GET /export` | `subscription.manage` | **Zero Plan Gate — Free Forever.** Streams 7-CSV ZIP data export (Owner only). |
| `POST /api/v1/webhooks/razorpay` | HMAC-SHA256 (`app_worker`) | Idempotent payment capture, AutoPay charge, and halt webhook processor. |

---

## 7. Deliverables Requested
Please generate:
1. **Complete PostgreSQL 18 Migration (`0013_saas_billing_and_entitlements.sql`):**
   - `billing_plans` (with seeded Shagun rows: `trial_90d`, `free_basic`, `solo` qtr/yr, `shop_pro` qtr/yr), `platform_invoice_sequences`, `merchant_subscriptions` column & constraint updates, `billing_payments`, `billing_webhook_events`, `referral_rewards`, RLS policies, and strict `app_runtime` / `app_worker` / `app_admin` grants.
2. **Dynamic Entitlement Resolver & FastAPI Dependency Guards (`backend/src/app/domains/billing/entitlements.py`):**
   - `resolve_effective_entitlements`, `require_entitlement(...)`, `check_monthly_cap(...)`, non-destructive `seat_paused` enforcement, and Owner Home paused-staff queue merge helper.
3. **Razorpay Checkout, GST Back-Calculator & Webhook Service (`backend/src/app/domains/billing/service.py`):**
   - `calculate_gst_inclusive_split` (integer paise exact math), `create_checkout_order` (including the 14-day zero-proration seat rule), `process_razorpay_webhook` (HMAC verify, `billing_webhook_events` dedup, PG 18 `RETURNING old.*, new.*` invoice minting & period extension).
4. **1-Tap Universal Streaming ZIP Export (`backend/src/app/domains/billing/export.py`):**
   - Memory-safe streaming `zipfile` + UTF-8-BOM CSV generator across all 7 merchant datasets running strictly inside `app_runtime` RLS context with zero plan gate.
5. **Worker Jobs (`backend/src/app/worker/jobs/billing.py`) & Pytest Verification Suite:**
   - `runSubscriptionLifecycleAndNudges`, `processReferralRewards`, and pytest cases verifying Day-91 Grandfather & Freeze (existing >10 items & custom templates untouched, storefront orders unlimited, manual bills capped at 15/mo, extra staff paused without mutating `is_active`, 1-tap export succeeds on `free_basic`, and webhook replay idempotency).