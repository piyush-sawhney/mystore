# Specification: Customer Directory & Khata (Dues) Ledger Data Model (Generic Merchant SaaS)

## 1. Product & Architectural Context
Design and implement the PostgreSQL database schema, constraints, indexes, triggers, and transactional service logic for the **Customer & Khata (Dues)** domain of a generic, low-cost, desktop + mobile PWA SaaS (India-first: UPI, WhatsApp `wa.me` workflows, optional GST, zero-login request-first ordering).

This domain extends the existing **User & Merchant** (`users`, `merchants`, `merchant_storefronts`, `merchant_finance_profiles`) and **Catalog** schemas. Every table is strictly multi-tenant and scoped by `merchant_id`.

The model must seamlessly serve solo freelancers, kirana shops, home bakers, tutors, clinics, and B2B/B2C service providers—supporting both **order-linked billing** and **standalone Khata (udhaar / advances / lump-sum settlements)** without double-entry accounting jargon.

## 2. Core Design Principles
- **Strict Tenant Isolation (No Global Customer Profiles):** Every customer row belongs exclusively to one `merchant_id`. The same phone number buying from two different merchants produces two completely isolated records.
- **Zero-Login Storefront Privacy Firewall:** Public storefront checkout never authenticates buyers via OTP. Therefore, server-side phone matching MUST NEVER leak existing customer data (saved name, address, notes, or Khata balance) back to an unauthenticated storefront browser.
- **Preserve Merchant Nicknames:** Auto-matching a storefront request by phone MUST NEVER overwrite the merchant's saved `customers.name`. Storefront-submitted buyer names are stored as snapshots on the order record instead.
- **Signed Two-Way Running Balance (`BIGINT` paise):**
  - `balance_paise > 0` → Customer owes merchant (**Receivable / Pending Due**).
  - `balance_paise < 0` → Merchant holds customer's advance (**Advance / Credit**).
  - `balance_paise = 0` → Settled.
- **100% Immutable Ledger (1-Tap Void Reversal):** Rows in `customer_ledger_entries` are NEVER hard-deleted and their monetary values are NEVER mutated. Mistakes are corrected via an atomic mirror reversal entry (`void_reversal`) so statements and historical balances remain audit-proof.
- **Clean Cashflow Separation:** Ledger `entry_type` values explicitly distinguish real cash movements (`payment_received`, `refund_given`) from credit charges (`order_charge`, `manual_debit`) and non-cash adjustments (`opening_balance`, `waiver_discount`, `merge_transfer`) so downstream Income/Expense reporting never double-counts.
- **Walk-in Freedom:** Anonymous walk-in cash sales simply leave `orders.customer_id = NULL`—never auto-generate a dummy "Walk-in Customer" record.
- **IDs & Timestamps:** Use `UUID` primary keys (UUIDv7 preferred) and `TIMESTAMPTZ` (`created_at`, `updated_at`) across all tables.

---

## 3. Core Entities & Schema Requirements

### A. Customer Directory & Cached Balance

1. **`customers`**
   - `id` (UUID, PK)
   - `merchant_id` (UUID, FK -> `merchants.id` ON DELETE CASCADE, NOT NULL)
   - `name` (VARCHAR(120), NOT NULL — merchant-owned display name / nickname)
   - `phone` (TEXT, NULLABLE — normalized E.164 format e.g. `+919811122334`; optional for manually created customers, always populated for storefront-originated customers)
   - `email` (TEXT, NULLABLE — lowercase trimmed)
   - `address` (TEXT, NULLABLE — single general address line/block)
   - `notes` (TEXT, NULLABLE — private internal merchant notes)
   - `tags` (TEXT[], NOT NULL, DEFAULT `'{}'` — up to 8 lowercase normalized tags e.g. `['regular', 'wholesale', 'morning-batch']`; GIN-indexed)
   - `lifecycle_status` (TEXT, NOT NULL, DEFAULT `'active'` — enum/check: `'lead'`, `'active'`, `'archived'`)
     - `'lead'` = auto-created from an unconfirmed storefront request; automatically promoted to `'active'` upon first confirmed order, manual workspace edit, or first ledger entry.

   - **Optional B2B / GST Billing Fields (Hidden in UI unless `merchants.feature_flags.gst = true`):**
     - `company_name` (VARCHAR(160), NULLABLE — legal buyer business name printed on B2B GST invoices)
     - `gstin` (CHAR(15), NULLABLE — validated 15-char Indian GSTIN format when non-null)
     - `state_code` (CHAR(2), NULLABLE — 2-digit Indian GST state code for CGST+SGST vs. IGST calculation)

   - **Cached Khata Balance & Activity:**
     - `balance_paise` (BIGINT, NOT NULL, DEFAULT `0` — row-locked running balance; positive = due, negative = advance credit)
     - `last_activity_at` (TIMESTAMPTZ, NOT NULL, DEFAULT `now()` — updated on any order or ledger entry for fast "Recently Active" sorting)

   - **Spam / Storefront Blocklist:**
     - `is_blocked` (BOOLEAN, NOT NULL, DEFAULT `false` — silently blocks this E.164 phone from submitting new storefront requests or soft-holding slots)
     - `blocked_reason` (VARCHAR(160), NULLABLE)
     - `blocked_at` (TIMESTAMPTZ, NULLABLE)

   - **Soft Duplicate Merge Tracking:**
     - `merged_into_customer_id` (UUID, NULLABLE — composite self-FK `(merchant_id, merged_into_customer_id)` -> `customers(merchant_id, id)` ON DELETE RESTRICT)
     - `merged_at` (TIMESTAMPTZ, NULLABLE)

   - `created_by` (UUID, FK -> `users.id` ON DELETE SET NULL, NULLABLE — NULL when auto-created by a storefront request)
   - `created_at`, `updated_at`

   - *Constraints & Indexes:*
     - `UNIQUE (merchant_id, id)` (for composite tenant-safe FKs).
     - **Partial Unique Phone Index:** `UNIQUE (merchant_id, phone) WHERE phone IS NOT NULL AND merged_into_customer_id IS NULL` (guarantees 1 active customer per phone per merchant while allowing phone-less manual entries and clean merges).
     - `CHECK (merged_into_customer_id IS DISTINCT FROM id)`.
     - `CHECK ((merged_into_customer_id IS NULL) = (merged_at IS NULL))`.
     - `CHECK (gstin IS NULL OR gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$')`.
     - `CHECK (state_code IS NULL OR state_code ~ '^[0-9]{2}$')`.
     - **Khata Hot-Query Partial Index:** `(merchant_id, balance_paise DESC) WHERE balance_paise <> 0 AND merged_into_customer_id IS NULL` (powers instant "Pending Dues" and "Advances Held" dashboards while hiding ₹0 leads).
     - **Search & Listing Indexes:** `(merchant_id, last_activity_at DESC) WHERE merged_into_customer_id IS NULL`, GIN index on `tags`, and trigram (`pg_trgm`) index on `name` + `phone` for instant workspace search.

---

### B. Append-Only Khata Ledger

2. **`customer_ledger_entries`** (Immutable Transaction Statement)
   - `id` (UUID, PK)
   - `merchant_id` (UUID, FK -> `merchants.id` ON DELETE CASCADE, NOT NULL)
   - `customer_id` (UUID, NOT NULL — composite FK `(merchant_id, customer_id)` -> `customers(merchant_id, id)` ON DELETE RESTRICT)
   - `entry_type` (TEXT, NOT NULL — enum/check):
     - **Increases Customer Due (`signed_amount_paise > 0`):**
       - `'order_charge'` — Confirmed order total billed to customer's Khata.
       - `'manual_debit'` — Standalone "You Gave" / ad-hoc udhaar charge outside an order.
       - `'refund_given'` — Cash/UPI returned to customer from an advance balance or overpayment.
     - **Reduces Customer Due / Adds Advance (`signed_amount_paise < 0`):**
       - `'payment_received'` — Payment collected (order-linked, partial, advance, or lump-sum Khata settlement).
       - `'manual_credit'` — Standalone "You Got" credit adjustment.
       - `'waiver_discount'` — Non-cash bad-debt write-off, round-off, or goodwill discount.
     - **Two-Way System Entries (`signed_amount_paise <> 0`):**
       - `'opening_balance'` — Migrated balance from paper register (`+` if customer owed merchant, `-` if customer had advance).
       - `'void_reversal'` — Automated mirror entry reversing a mistaken entry.
       - `'merge_transfer'` — Paired balance transfer when merging a duplicate customer into a target customer.
   - `signed_amount_paise` (BIGINT, NOT NULL, `CHECK (signed_amount_paise <> 0)`)
   - `balance_after_paise` (BIGINT, NOT NULL — exact customer running balance immediately after this entry)
   - `payment_mode` (TEXT, NULLABLE — enum/check: `'upi'`, `'cash'`, `'bank_transfer'`, `'card'`, `'other'`; required when `entry_type IN ('payment_received', 'refund_given')`)
   - `payment_reference` (VARCHAR(120), NULLABLE — e.g. UPI UTR number or receipt note)
   - `reference_order_id` (UUID, NULLABLE — links to future `orders.id` when tied to a specific order; NULL for lump-sum settlements and standalone Khata entries)
   - `reversal_of_entry_id` (UUID, NULLABLE — composite self-FK `(merchant_id, reversal_of_entry_id)` -> `customer_ledger_entries(merchant_id, id)`; set ONLY when `entry_type = 'void_reversal'`)
   - `voided_by_entry_id` (UUID, NULLABLE — composite self-FK `(merchant_id, voided_by_entry_id)` -> `customer_ledger_entries(merchant_id, id)`; updated ONCE when this entry is voided)
   - `merge_counterpart_entry_id` (UUID, NULLABLE — links the two paired `merge_transfer` rows across source and target customers for audit traceability)
   - `occurred_at` (TIMESTAMPTZ, NOT NULL, DEFAULT `now()` — business date/time of the transaction, e.g., allowing a merchant to backdate yesterday's cash payment)
   - `note` (VARCHAR(240), NULLABLE)
   - `created_by` (UUID, FK -> `users.id` ON DELETE SET NULL, NULLABLE)
   - `created_at` (TIMESTAMPTZ, NOT NULL, DEFAULT `now()`)

   - *Constraints & Triggers:*
     - `UNIQUE (merchant_id, id)`.
     - `UNIQUE (reversal_of_entry_id) WHERE reversal_of_entry_id IS NOT NULL` (guarantees an entry can NEVER be voided twice).
     - **Sign-Direction CHECK Constraints:**
       - `CHECK (entry_type NOT IN ('order_charge', 'manual_debit', 'refund_given') OR signed_amount_paise > 0)`
       - `CHECK (entry_type NOT IN ('payment_received', 'manual_credit', 'waiver_discount') OR signed_amount_paise < 0)`
       - `CHECK ((entry_type = 'void_reversal') = (reversal_of_entry_id IS NOT NULL))`
       - `CHECK (entry_type NOT IN ('payment_received', 'refund_given') OR payment_mode IS NOT NULL)`
     - **Immutability DB Trigger:** Block all `DELETE` statements on `customer_ledger_entries`. Block all `UPDATE` statements EXCEPT transitioning `voided_by_entry_id` from `NULL` to a non-null UUID (or setting `merge_counterpart_entry_id` from `NULL` inside the merge transaction).
     - **Indexes:**
       - `(merchant_id, customer_id, created_at DESC, id DESC)` (customer statement pagination).
       - `(merchant_id, reference_order_id) WHERE reference_order_id IS NOT NULL` (order payment lookup).
       - `(merchant_id, entry_type, occurred_at DESC)` (cashflow / daily collections summary).

---

## 4. Key Workflows, Rules & Invariants to Enforce

1. **Phone Normalization & Storefront Auto-Match (`resolveOrCreateStorefrontCustomer`):**
   - Strip whitespace/dashes and normalize to E.164 (defaulting to `+91` when `merchants.currency = 'INR'` and a 10-digit Indian mobile number is provided).
   - Inside a transaction, query `customers` by `(merchant_id, phone)` where `merged_into_customer_id IS NULL`.
   - If found and `is_blocked = true`: abort immediately with a generic storefront error/silent rejection (do NOT reveal block status, do NOT create an order or hold a slot).
   - If found and not blocked: return `customer.id` WITHOUT modifying `customers.name`, `address`, or `notes`. Update `last_activity_at = now()`.
   - If not found: insert a new customer with `name = submitted_name`, `phone = normalized_phone`, `lifecycle_status = 'lead'`, `created_by = NULL` (handle concurrent race via `ON CONFLICT` fallback lookup).
   - **Privacy Rule:** The HTTP response to the public storefront must NEVER include fields from the matched `customers` row.

2. **Atomic Ledger Posting (`postLedgerEntry`):**
   - Lock the target `customers` row with `SELECT ... FOR UPDATE`.
   - Reject if `customers.merged_into_customer_id IS NOT NULL`.
   - Compute `new_balance = customer.balance_paise + signed_amount_paise`.
   - Insert into `customer_ledger_entries` with `balance_after_paise = new_balance`.
   - Update `customers` setting `balance_paise = new_balance`, `last_activity_at = GREATEST(last_activity_at, occurred_at)`, and promote `lifecycle_status = 'active'` if it was `'lead'`.

3. **1-Tap Void Reversal (`voidLedgerEntry`):**
   - Lock the target `customers` row (`FOR UPDATE`), then fetch the target `customer_ledger_entries` row.
   - Reject if `entry.voided_by_entry_id IS NOT NULL` or `entry.entry_type IN ('void_reversal', 'merge_transfer')`.
   - Reject if `entry.reference_order_id IS NOT NULL` and caller did not come from the Order workflow (order-linked entries must be voided/adjusted through the Order lifecycle to keep order payment status in sync).
   - Insert a new `void_reversal` entry with `signed_amount_paise = -entry.signed_amount_paise`, `reversal_of_entry_id = entry.id`, and updated `balance_after_paise`.
   - Update `original.voided_by_entry_id = reversal.id` and update `customers.balance_paise`.

4. **Deadlock-Free Customer Merge (`mergeCustomers(merchantId, sourceId, targetId, actorUserId)`):**
   - Reject if `sourceId == targetId`.
   - Lock BOTH `customers` rows in deterministic UUID sort order (`ORDER BY id ASC FOR UPDATE`) to prevent deadlocks.
   - Verify both belong to `merchantId` and neither has `merged_into_customer_id IS NOT NULL`.
   - Fill blank fields on `target` from `source` only where `target` is NULL (`phone`, `email`, `address`, `company_name`, `gstin`, `state_code`), union `tags` (capped at 8), and concatenate non-empty `notes`. If `source.is_blocked` is true, preserve or warn per merchant confirmation.
   - If `source.balance_paise <> 0`:
     - Post `merge_transfer` on `source` with `signed_amount_paise = -source.balance_paise` (bringing `source.balance_paise` to `0`).
     - Post paired `merge_transfer` on `target` with `signed_amount_paise = +source.balance_paise`, linking both via `merge_counterpart_entry_id`.
   - Re-parent related operational tables (`orders`, `recurring_plans`, `reminders`) from `sourceId` to `targetId`.
   - Mark `source.merged_into_customer_id = targetId`, `source.merged_at = now()`, `source.lifecycle_status = 'archived'`.
   - Promote `target.lifecycle_status = 'active'` if it was `'lead'`.

5. **WhatsApp Payment Reminder Helper (₹0 Deep Link):**
   - Provide a pure helper that generates a pre-filled `wa.me/<phone>?text=...` URL when `customer.balance_paise > 0` and `customer.phone IS NOT NULL`, including the merchant's `display_name`, formatted due amount (`₹X,XXX`), and direct UPI deep-link (`upi://pay?pa=...&pn=...&am=...&cu=INR`) if `merchant_finance_profiles.upi_id` is configured.

6. **Merchant Khata Summary Metrics:**
   - Compute in a single aggregate query over non-merged customers:
     - `total_receivable_paise = COALESCE(SUM(balance_paise) FILTER (WHERE balance_paise > 0), 0)`
     - `total_advances_held_paise = COALESCE(SUM(ABS(balance_paise)) FILTER (WHERE balance_paise < 0), 0)`
     - `customers_with_dues_count = COUNT(*) FILTER (WHERE balance_paise > 0)`

## 5. Deliverables Requested
Please generate:
1. Complete PostgreSQL DDL migration script (both tables, composite tenant-safe FKs, CHECK constraints, partial unique indexes, GIN & trigram search indexes, `updated_at` trigger, and the `customer_ledger_entries` immutability trigger).
2. Validation schemas (Zod or Pydantic) for E.164 phone normalization, Indian GSTIN/state code validation, customer creation/update, standalone ledger entry posting, and void requests.
3. Transactional service functions:
   - `resolveOrCreateStorefrontCustomer` (privacy-safe, nickname-preserving, blocklist-enforced).
   - `postLedgerEntry` (row-locked atomic balance update + lead promotion).
   - `voidLedgerEntry` (atomic mirror reversal with double-void protection).
   - `mergeCustomers` (deadlock-safe dual row lock, paired `merge_transfer` entries, profile consolidation).
4. Pure helper `buildWhatsAppDueReminderUrl` and SQL query for `getMerchantKhataSummary` + paginated customer statement DTOs.
5.