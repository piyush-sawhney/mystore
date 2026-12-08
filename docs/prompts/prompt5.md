# Specification: Money (Expenses & Profit Summary), Tasks, Reminders & Web Push Data Model (Generic Merchant SaaS)

## 1. Product & Architectural Context
Design and implement the PostgreSQL database schema, constraints, indexes, triggers, analytical SQL queries, and transactional service logic for the **Money** and **Tasks & Reminders** domains of a generic, low-cost, desktop + mobile PWA SaaS (India-first: direct UPI, WhatsApp `wa.me` workflows, optional GST, zero-login storefront).

These modules sit on top of the four existing domains:
- **User & Merchant:** `users`, `merchants`, `merchant_members`, `merchant_finance_profiles`
- **Catalog & Scheduling:** `catalog_items`
- **Customer & Khata:** `customers`, `customer_ledger_entries`
- **Orders & Billing:** `orders`, `order_items`, `order_bookings`, `order_payments`, `recurring_plans`

Every merchant table is strictly multi-tenant and scoped by `merchant_id`. `push_subscriptions` is scoped by `user_id` because a single human device may belong to multiple merchants via `merchant_members`.

## 2. Core Design Principles
- **Zero Double-Counting Cashflow:** Never copy order payments or Khata collections into `money_entries`. Compute Cash In dynamically by combining verified Khata collections (`customer_ledger_entries`) + verified anonymous walk-in payments (`order_payments WHERE ledger_entry_id IS NULL`) + `money_entries` (`entry_type = 'other_income'`).
- **Separate Cashflow from Estimated Profit:**
  - **Cashflow** answers *"How much actual money moved in and out of my pocket/bank in this period?"*
  - **Estimated Profit** answers *"How much did the business actually earn on confirmed sales after item costs and operating expenses (net of GST)?"*
- **Prevent COGS vs. Stock Purchase Double-Counting:** Classify `money_categories` via `accounting_kind` (`'operating'`, `'inventory_purchase'`, `'non_operating'`) so cash spent restocking inventory (`'inventory_purchase'`) or owner drawings (`'non_operating'`) are counted in Cashflow and reported transparently without being subtracted a second time alongside snapshotted `order_items.cost_price_paise` in Estimated Profit.
- **₹0 Storage & ₹0 Notification Delivery:**
  - Skip receipt photo uploads on `money_entries` in v1 (text party name, bill reference, and optional GST input fields only).
  - Deliver due-task, new-order, and payment-claim alerts via **in-app Today/Overdue queues** and **free browser VAPID PWA Web Push** (`push_subscriptions`)—zero paid SMS or WhatsApp Business API costs.
- **Soft-Void Audit Trail:** Never hard-delete `money_entries`; reverse mistakes via `status = 'voided'` with reason and actor metadata.
- **Live Operational Queue vs. Manual Tasks:** Never mirror pending orders, UPI payment claims, bookings, or due `recurring_plans` as rows in `tasks`. Merge live source-table queries with open `tasks` dynamically in the Workspace Home / Today API.
- **History-Preserving Repeating Tasks:** Never pre-generate future recurring task rows. Completing a repeating task marks the current instance `'completed'` and atomically spawns the next `'open'` instance with `due_date` advanced by `repeat_cycle`.
- **Money & IDs:** All monetary amounts in `BIGINT` paise, PostgreSQL 15+ features supported, `UUID` primary keys (UUIDv7 preferred), and `TIMESTAMPTZ` timestamps.

---

## 3. Prerequisite Minor Extension & Core Entities

### Prerequisite Minor Extension (Included in This Migration)
1. **`merchant_members`:** Add `notification_prefs JSONB NOT NULL DEFAULT '{"new_order": true, "payment_claim": true, "task_reminder": true, "recurring_due": true}'` so each owner/staff member can toggle specific Web Push categories per merchant without a separate preferences table.

---

### A. Money Categories & Non-Order Entries

1. **`money_categories`** (Merchant-Editable Categories — Seeded on Onboarding)
   - `id` (UUID, PK)
   - `merchant_id` (UUID, FK -> `merchants.id` ON DELETE CASCADE, NOT NULL)
   - `entry_type` (TEXT, NOT NULL — enum/check: `'expense'`, `'other_income'`)
   - `name` (VARCHAR(80), NOT NULL — e.g. `"Rent"`, `"Stock / Raw Materials"`, `"Delivery & Courier"`, `"Utilities"`, `"Staff Salary"`, `"Owner Drawings"`, `"Scrap / Misc Income"`, `"Owner Capital Added"`)
   - `accounting_kind` (TEXT, NOT NULL, DEFAULT `'operating'` — enum/check: `'operating'`, `'inventory_purchase'`, `'non_operating'`)
     - `'operating'`: Included in both Cashflow and Estimated Profit.
     - `'inventory_purchase'`: Included in Cashflow (Cash Out); reported separately from Operating Expenses in Estimated Profit to avoid double-counting against item COGS.
     - `'non_operating'`: Included in Cashflow (e.g., Owner Drawings, Capital Added, Loan Repayment); excluded from Estimated Profit.
   - `sort_order` (INTEGER, NOT NULL, DEFAULT `0`)
   - `is_active` (BOOLEAN, NOT NULL, DEFAULT `true`)
   - `created_at`, `updated_at`
   - *Constraints:*
     - `UNIQUE (merchant_id, id)` (for composite tenant-safe FKs).
     - `UNIQUE (merchant_id, entry_type, lower(name))`.
     - `CHECK (entry_type <> 'other_income' OR accounting_kind <> 'inventory_purchase')`.

2. **`money_entries`** (Expenses & Other Income — Soft-Voidable, Optional GST Input Fields)
   - `id` (UUID, PK)
   - `merchant_id` (UUID, FK -> `merchants.id` ON DELETE CASCADE, NOT NULL)
   - `entry_type` (TEXT, NOT NULL — enum/check: `'expense'`, `'other_income'`)
   - `category_id` (UUID, NULLABLE — composite FK `(merchant_id, category_id)` -> `money_categories(merchant_id, id)` ON DELETE SET NULL (category_id))
   - `amount_paise` (BIGINT, NOT NULL, `CHECK (amount_paise > 0)` — total cash paid/received including any GST)
   - `payment_mode` (TEXT, NOT NULL — enum/check: `'upi'`, `'cash'`, `'bank_transfer'`, `'card'`, `'other'`)
   - `party_name` (VARCHAR(120), NULLABLE — free-text vendor, landlord, or payer name)
   - `bill_ref` (VARCHAR(80), NULLABLE — optional supplier bill/invoice/UTR reference)
   - **Optional GST Input / Output Fields (Hidden in UI unless `merchants.feature_flags.gst = true`):**
     - `party_gstin` (CHAR(15), NULLABLE — `CHECK (party_gstin IS NULL OR party_gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$')`)
     - `gst_amount_paise` (BIGINT, NULLABLE — `CHECK (gst_amount_paise IS NULL OR (gst_amount_paise >= 0 AND gst_amount_paise <= amount_paise))`)
   - `occurred_at` (TIMESTAMPTZ, NOT NULL, DEFAULT `now()` — business date/time of expense or income)
   - `note` (VARCHAR(300), NULLABLE)
   - **Soft-Void Audit Columns:**
     - `status` (TEXT, NOT NULL, DEFAULT `'active'` — enum/check: `'active'`, `'voided'`)
     - `voided_at` (TIMESTAMPTZ, NULLABLE)
     - `voided_by` (UUID, FK -> `users.id` ON DELETE SET NULL, NULLABLE)
     - `void_reason` (VARCHAR(160), NULLABLE)
   - `created_by` (UUID, FK -> `users.id` ON DELETE SET NULL, NULLABLE)
   - `created_at`, `updated_at`
   - *Constraints & Indexes:*
     - `CHECK ((status = 'voided') = (voided_at IS NOT NULL))`
     - **DB Trigger:** Enforce that when `category_id IS NOT NULL`, the referenced `money_categories.entry_type` matches `money_entries.entry_type`. Block edits to monetary fields once `status = 'voided'`.
     - **Reporting Indexes:**
       - `(merchant_id, occurred_at DESC) WHERE status = 'active'`
       - `(merchant_id, entry_type, occurred_at DESC) WHERE status = 'active'`
       - `(merchant_id, category_id, occurred_at DESC) WHERE status = 'active'`

---

### B. Follow-Up Tasks & Repeating Reminders

3. **`tasks`**
   - `id` (UUID, PK)
   - `merchant_id` (UUID, FK -> `merchants.id` ON DELETE CASCADE, NOT NULL)
   - `title` (VARCHAR(180), NOT NULL — e.g. `"Call Sharma ji about Diwali bulk order"`, `"Pay shop rent"`)
   - `notes` (TEXT, NULLABLE)
   - `status` (TEXT, NOT NULL, DEFAULT `'open'` — enum/check: `'open'`, `'completed'`, `'canceled'`)
   - `priority` (TEXT, NOT NULL, DEFAULT `'normal'` — enum/check: `'normal'`, `'high'`)
   - `due_date` (DATE, NULLABLE — calendar date in `merchants.timezone`; required when `repeat_cycle <> 'none'`)
   - `remind_at` (TIMESTAMPTZ, NULLABLE — optional exact reminder timestamp for free PWA Web Push)
   - `reminder_sent_at` (TIMESTAMPTZ, NULLABLE — set once push notification is dispatched; cleared to NULL when task is snoozed)
   - **Lightweight Repeat Support:**
     - `repeat_cycle` (TEXT, NOT NULL, DEFAULT `'none'` — enum/check: `'none'`, `'daily'`, `'weekly'`, `'monthly'`, `'quarterly'`, `'yearly'`)
     - `repeat_series_id` (UUID, NULLABLE — shared UUID grouping completed and active occurrences of a repeating task)
   - **Optional Entity Links & Staff Assignment:**
     - `customer_id` (UUID, NULLABLE — composite FK `(merchant_id, customer_id)` -> `customers(merchant_id, id)` ON DELETE SET NULL (customer_id))
     - `order_id` (UUID, NULLABLE — composite FK `(merchant_id, order_id)` -> `orders(merchant_id, id)` ON DELETE SET NULL (order_id))
     - `assigned_to_user_id` (UUID, NULLABLE — FK -> `users.id` ON DELETE SET NULL; NULL = shared merchant-wide task)
   - `completed_at` (TIMESTAMPTZ, NULLABLE)
   - `completed_by` (UUID, FK -> `users.id` ON DELETE SET NULL, NULLABLE)
   - `created_by` (UUID, FK -> `users.id` ON DELETE SET NULL, NULLABLE)
   - `created_at`, `updated_at`
   - *Constraints & Indexes:*
     - `CHECK (repeat_cycle = 'none' OR due_date IS NOT NULL)`
     - `CHECK ((status = 'completed') = (completed_at IS NOT NULL))`
     - **Today / Overdue Queue Partial Index:** `(merchant_id, due_date ASC NULLS LAST, priority DESC) WHERE status = 'open'`
     - **Staff Filter Partial Index:** `(merchant_id, assigned_to_user_id, due_date ASC) WHERE status = 'open' AND assigned_to_user_id IS NOT NULL`
     - **Customer & Order Link Indexes:** `(merchant_id, customer_id) WHERE customer_id IS NOT NULL`, `(merchant_id, order_id) WHERE order_id IS NOT NULL`
     - **Due Push Worker Partial Index:** `(remind_at ASC) WHERE status = 'open' AND remind_at IS NOT NULL AND reminder_sent_at IS NULL`

---

### C. Free PWA Web Push Subscriptions (VAPID)

4. **`push_subscriptions`** (Device Endpoints per Authenticated User)
   - `id` (UUID, PK)
   - `user_id` (UUID, FK -> `users.id` ON DELETE CASCADE, NOT NULL)
   - `endpoint` (TEXT, UNIQUE, NOT NULL — browser push service URL)
   - `p256dh_key` (TEXT, NOT NULL — base64url ECDH public key)
   - `auth_key` (TEXT, NOT NULL — base64url auth secret)
   - `device_label` (VARCHAR(120), NULLABLE — e.g. `"Chrome on Android"`, `"Edge on Windows"`)
   - `is_active` (BOOLEAN, NOT NULL, DEFAULT `true`)
   - `last_success_at` (TIMESTAMPTZ, NULLABLE)
   - `failure_count` (INTEGER, NOT NULL, DEFAULT `0`, `CHECK (failure_count >= 0)`)
   - `created_at`, `updated_at`
   - *Indexes:*
     - `(user_id) WHERE is_active = true`

---

## 4. Key Workflows, Formulas & Invariants to Enforce

1. **Default Money Categories Seed (`seedDefaultMoneyCategories`):**
   - Called inside `createMerchantOnOnboarding` (and idempotently callable for existing merchants).
   - Seeds generic defaults:
     - **Expenses (`operating`):** `Rent`, `Utilities & Internet`, `Delivery & Courier`, `Staff & Salaries`, `Packaging & Supplies`, `Marketing & Ads`, `Repairs & Maintenance`, `Other Expense`
     - **Expenses (`inventory_purchase`):** `Stock / Raw Materials Purchase`
     - **Expenses (`non_operating`):** `Owner Drawings`
     - **Other Income (`operating`):** `Misc Business Income`
     - **Other Income (`non_operating`):** `Owner Capital Added`

2. **Zero-Double-Counting Cashflow Summary (`getMerchantCashflowSummary(merchantId, fromTs, toTs)`):**
   - Computes exact inflows and outflows for `[fromTs, toTs)` broken down by `payment_mode` (`upi`, `cash`, `bank_transfer`, `card`, `other`):
     - **`khata_net_collected_paise`:** From `customer_ledger_entries` where `merchant_id = $1`, `occurred_at >= fromTs AND occurred_at < toTs`, `voided_by_entry_id IS NULL`, and `entry_type IN ('payment_received', 'refund_given')`:
       `COALESCE(SUM(-signed_amount_paise), 0)` *(because `payment_received` is negative and `refund_given` is positive in Khata, negating yields exact net cash collected)*.
     - **`walkin_net_collected_paise`:** From `order_payments` where `merchant_id = $1`, `status = 'verified'`, `ledger_entry_id IS NULL`, `occurred_at >= fromTs AND occurred_at < toTs`:
       `COALESCE(SUM(CASE WHEN direction = 'inflow' THEN amount_paise ELSE -amount_paise END), 0)`.
     - **`other_income_paise`:** From `money_entries` where `merchant_id = $1`, `status = 'active'`, `entry_type = 'other_income'`, `occurred_at >= fromTs AND occurred_at < toTs`:
       `COALESCE(SUM(amount_paise), 0)`.
     - **`total_cash_in_paise`** = `khata_net_collected_paise + walkin_net_collected_paise + other_income_paise`.
     - **`total_cash_out_paise`:** From `money_entries` where `merchant_id = $1`, `status = 'active'`, `entry_type = 'expense'`, `occurred_at >= fromTs AND occurred_at < toTs` (broken down by `operating`, `inventory_purchase`, `non_operating`, and per category).
     - **`net_cashflow_paise`** = `total_cash_in_paise - total_cash_out_paise`.

3. **GST-Accurate Estimated Profit Summary (`getMerchantEstimatedProfitSummary(merchantId, fromTs, toTs)`):**
   - Scopes orders by `confirmed_at >= fromTs AND confirmed_at < toTs` (fallback `created_at` if `confirmed_at IS NULL`) and `order_status IN ('confirmed', 'in_progress', 'completed')`.
   - **`confirmed_sales_net_paise`:** `SUM(grand_total_paise - total_tax_paise - security_deposit_paise)` where `security_deposit_paise` is the sum of `extra_charges` elements with `charge_type = 'security_deposit'` (deposits are refundable liabilities, never revenue).
   - **`cogs_paise`:** `SUM(ROUND(oi.qty * oi.cost_price_paise))` across `order_items` of those orders where `oi.cost_price_paise IS NOT NULL`.
   - **`cogs_coverage_pct`:** Ratio (`0..100`) of confirmed order line total where `cost_price_paise IS NOT NULL` vs. total confirmed order line total (surfaces a clear UI hint if some items lack cost prices).
   - **`operating_other_income_net_paise`:** Active `money_entries` (`entry_type = 'other_income'`, `COALESCE(mc.accounting_kind, 'operating') = 'operating'`) using `amount_paise - COALESCE(gst_amount_paise, 0)` when merchant GST is enabled (else `amount_paise`).
   - **`operating_expenses_net_paise`:** Active `money_entries` (`entry_type = 'expense'`, `COALESCE(mc.accounting_kind, 'operating') = 'operating'`) using `amount_paise - COALESCE(gst_amount_paise, 0)` when merchant GST is enabled (else `amount_paise`).
   - **`gross_profit_paise`** = `confirmed_sales_net_paise - cogs_paise`.
   - **`estimated_net_profit_paise`** = `gross_profit_paise + operating_other_income_net_paise - operating_expenses_net_paise`.
   - **Transparent Context Lines (Excluded from Operating Expenses to Prevent Double-Counting):**
     - `inventory_purchases_paise` (`accounting_kind = 'inventory_purchase'`), `non_operating_outflows_paise`, `non_operating_inflows_paise`.
     - `gst_collected_paise` (`SUM(orders.total_tax_paise)`) and `gst_input_paid_paise` (`SUM(money_entries.gst_amount_paise)` on active expenses) for quick CA/GST return reference.

4. **Task Assignment, Completion & Repeating Rollover (`completeTask` & `snoozeTask`):**
   - On task create/update: if `assigned_to_user_id IS NOT NULL`, verify an active `merchant_members` row exists for `(merchant_id, assigned_to_user_id)`.
   - On `completeTask(merchantId, taskId, actorUserId)`:
     - Lock the task row (`FOR UPDATE`). Reject if `status <> 'open'`.
     - Mark `status = 'completed'`, `completed_at = now()`, `completed_by = actorUserId`.
     - If `repeat_cycle <> 'none'`: compute `next_due_date` by advancing `due_date` (`+1 day`, `+7 days`, `+1 month`, `+3 months`, `+1 year`; clamping month-end dates cleanly, e.g., Jan 31 -> Feb 28/29). Shift `remind_at` by the exact same calendar offset in `merchants.timezone` if present. Insert the next `'open'` row preserving `title`, `notes`, `priority`, `repeat_cycle`, `repeat_series_id` (initializing `repeat_series_id = COALESCE(task.repeat_series_id, task.id)`), `customer_id`, `order_id`, and `assigned_to_user_id`.
   - On `snoozeTask(merchantId, taskId, newDueDate, newRemindAt)`: update `due_date`/`remind_at` and reset `reminder_sent_at = NULL`.
   - **Customer Merge Hook:** Ensure `mergeCustomers` re-parents `tasks.customer_id` from `sourceId` to `targetId`.

5. **Unified Workspace Today Queue (`getMerchantTodayQueue(merchantId, userId, todayDate)`):**
   - Aggregates live actionable items without duplicating rows into `tasks`:
     1. **Pending Storefront Requests:** `orders` where `order_status = 'requested'` (count + top items).
     2. **Unverified UPI Payment Claims:** `order_payments` where `status = 'claimed'` (count + top items).
     3. **Today's Bookings:** `order_bookings` where `booking_status IN ('soft_held', 'confirmed')` overlapping `todayDate` in `merchants.timezone`.
     4. **Due Recurring Plans:** `recurring_plans` where `status = 'active'` and `next_due_date <= todayDate`.
     5. **Open Manual Tasks (Overdue + Today + High Priority):** `tasks` where `status = 'open'` and (`due_date <= todayDate` OR `priority = 'high'`), optionally filterable by `assigned_to_user_id` (`mine` vs. `all`).

6. **Free PWA Web Push Worker & Subscription Lifecycle:**
   - **Subscribe (`upsertPushSubscription`):** Upsert by `endpoint`, reassigning `user_id` if a shared device switches accounts, resetting `is_active = true` and `failure_count = 0`.
   - **Due Task Dispatch (`dispatchDueTaskReminders`):** Poll every 1–5 minutes using `SELECT ... FOR UPDATE SKIP LOCKED` on open tasks where `remind_at <= now() AND reminder_sent_at IS NULL`. Resolve target users: if `assigned_to_user_id IS NOT NULL`, target that user; otherwise target active `merchant_members` of `merchant_id` whose `notification_prefs->>'task_reminder' = 'true'`. Send encrypted VAPID payload to active `push_subscriptions` and set `reminder_sent_at = now()`.
   - **Event-Driven Push Helper (`notifyMerchantMembers`):** Triggered asynchronously on new storefront order (`new_order`) and customer payment claim (`payment_claim`).
   - **Auto-Pruning:** On HTTP `404` or `410` from the browser push service, immediately set `is_active = false`. On transient errors, increment `failure_count` and deactivate at `failure_count >= 5`.

## 5. Deliverables Requested
Please generate:
1. Complete PostgreSQL DDL migration script (`merchant_members.notification_prefs` extension, all 4 new tables, composite tenant-safe FKs using PG 15+ `ON DELETE SET NULL (column)` syntax, CHECK constraints, partial hot-query indexes, `updated_at` triggers, and the `money_entries` category-type + post-void immutability trigger).
2. Validation schemas (Zod or Pydantic) for `money_categories`, `money_entries` (including Indian GSTIN & `gst_amount_paise <= amount_paise`), `tasks` (including `repeat_cycle` + `due_date` invariant), `push_subscriptions`, and `notification_prefs`.
3. Analytical SQL queries / service functions:
   - `getMerchantCashflowSummary` (zero-double-counting cash in/out + payment-mode breakdown + category breakdown).
   - `getMerchantEstimatedProfitSummary` (GST-net confirmed revenue excluding security deposits, snapshotted COGS + `cogs_coverage_pct`, operating expenses/income net of GST, and transparent `inventory_purchase` / `non_operating` / GST context lines).
   - `getMerchantTodayQueue` (unified Home screen payload merging live Orders, Claims, Bookings, Recurring Plans, and open Tasks).
4. Transactional service functions:
   - `seedDefaultMoneyCategories`
   - `createMoneyEntry` & `voidMoneyEntry`
   - `completeTask` (atomic completion + calendar-safe repeating task rollover) & `snoozeTask`
   - `upsertPushSubscription`, `dispatchDueTaskReminders` (`FOR UPDATE SKIP LOCKED`), and `recordPushDeliveryResult` (auto-pruning `404`/`410` endpoints).