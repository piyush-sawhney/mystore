# Specification: Orders, Bookings, Recurring Plans, Payments & GST Billing Data Model (Generic Merchant SaaS)

## 1. Product & Architectural Context
Design and implement the PostgreSQL database schema, constraints, indexes, triggers, and transactional service logic for the **Orders, Bookings, Recurring Plans, Payments & Billing** domain of a generic, low-cost, desktop + mobile PWA SaaS (India-first: direct UPI, WhatsApp `wa.me` workflows, optional GST, zero-login request-first ordering).

This domain is the operational core that connects the three existing domains:
- **User & Merchant:** `users`, `merchants`, `merchant_storefronts`, `merchant_finance_profiles`
- **Catalog & Scheduling:** `catalog_items`, `catalog_item_variants`, `catalog_modifier_options`, `catalog_stock_movements`, `merchant_blocked_times`
- **Customer & Khata:** `customers`, `customer_ledger_entries`

Every table is strictly multi-tenant and scoped by `merchant_id`.

## 2. Core Design Principles
- **Dual Independent State Machines:** Fulfillment (`order_status`) and Money (`payment_status`) move independently so merchants can collect advances before work or bill after service completion.
- **Request-First Lifecycle Boundaries:**
  - `requested` → Soft-holds `exact_slot` bookings and issues an unguessable tracking link (`app.in/o/<public_token>`). Does **NOT** deduct stock, post to Khata, or consume sequential GST invoice numbers.
  - `confirmed` → Locks prices/ad-hoc edits, deducts tracked stock (`catalog_stock_movements`), posts `order_charge` to Khata (when `customer_id IS NOT NULL`), and creates any `recurring_plans`.
- **Immutable Line Snapshots:** `order_items` snapshots names, variant labels, modifiers, prices, GST rates, HSN/SAC codes, private `cost_price_paise`, and digital delivery details at order time so catalog edits never alter historical bills or margins.
- **Post-Confirm Delta Editing (Until Invoice Lock):** Confirmed orders remain editable while `invoice_number IS NULL`, automatically posting only the **net delta** to stock (`stock_deducted_qty`) and Khata (`billed_to_khata_paise`) without mutating past ledger entries. Once `invoice_number` is issued, tax lines and monetary totals freeze permanently.
- **Direct UPI Claim + Verify (₹0 Storage):** Customers tap "I've Paid" on the public tracking page with an optional UTR number (no screenshot uploads in v1; proofs go via WhatsApp). Merchant approval verifies the payment and atomically posts to Khata. Walk-in cash sales (`customer_id IS NULL`) still log verified `order_payments` for accurate income tracking.
- **Structured Extras & Non-Taxable Deposits:** Supports ad-hoc line items (`catalog_item_id IS NULL`), order-level discounts, taxable delivery/service fees, and strictly non-taxable refundable security deposits.
- **Semi-Automatic Recurring Plans:** Recurring catalog items spawn a lightweight `recurring_plans` record that surfaces a 1-tap **"Generate Bill & Share"** action on `next_due_date`—no complex auto-debit billing engine.
- **Public/Private Firewall:** The public tracking DTO (`GET /o/:public_token`) MUST strictly strip `cost_price_paise`, `internal_note`, `billed_to_khata_paise`, staff user IDs, and mask `digital_delivery_snapshot` until the order is paid.
- **Money & IDs:** All monetary amounts in `BIGINT` paise, tax rates in integer basis points (`bps`), quantities in `NUMERIC(10,2)`, `UUID` primary keys (UUIDv7 preferred), and `TIMESTAMPTZ` timestamps.

---

## 3. Schema Extensions to Existing Tables & New Core Entities

### Prerequisite Minor Extensions (Included in This Migration)
1. **`merchant_finance_profiles`:** Add `next_order_seq INTEGER NOT NULL DEFAULT 1` (for fast per-merchant casual `order_number` generation, separate from GST `next_invoice_seq`).
2. **`customer_ledger_entries`:** Extend the `entry_type` CHECK constraint to include `'order_credit'` (`signed_amount_paise < 0`, non-cash — used for downward edits or cancellation reversals of an order's Khata charge so customer statements stay crystal clear and cashflow reports never double-count).
3. **Wire Existing Reference FKs:** Add composite FKs from `catalog_stock_movements(merchant_id, reference_order_id)` and `customer_ledger_entries(merchant_id, reference_order_id)` referencing `orders(merchant_id, id)` (`ON DELETE RESTRICT`).

---

### A. Orders Header & GST Invoice Lock

1. **`orders`**
   - `id` (UUID, PK)
   - `merchant_id` (UUID, FK -> `merchants.id` ON DELETE CASCADE, NOT NULL)
   - `order_number` (VARCHAR(32), NOT NULL — casual human-readable number e.g. `ORD-1042`, unique per merchant)
   - `public_token` (VARCHAR(48), UNIQUE, NOT NULL — cryptographically random URL-safe token for zero-login `app.in/o/<public_token>`)
   - `source` (TEXT, NOT NULL — enum/check: `'storefront'`, `'workspace'`, `'recurring'`)
   - `customer_id` (UUID, NULLABLE — composite FK `(merchant_id, customer_id)` -> `customers(merchant_id, id)` ON DELETE RESTRICT; NULL allowed for anonymous walk-in cash sales)

   - **Buyer Snapshot (Preserves storefront-submitted info & historical invoice accuracy without overwriting `customers.name`):**
     - `buyer_name` (VARCHAR(120), NULLABLE — required for `storefront` orders)
     - `buyer_phone` (TEXT, NULLABLE — normalized E.164)
     - `buyer_address` (TEXT, NULLABLE)
     - `buyer_company_name` (VARCHAR(160), NULLABLE)
     - `buyer_gstin` (CHAR(15), NULLABLE)
     - `buyer_state_code` (CHAR(2), NULLABLE — drives intra-state CGST+SGST vs. inter-state IGST)

   - **Fulfillment & Dual Statuses:**
     - `fulfillment_mode` (TEXT, NULLABLE — enum/check: `'at_my_place'`, `'at_your_place'`, `'online_remote'`)
     - `order_status` (TEXT, NOT NULL, DEFAULT `'requested'` — enum/check: `'requested'`, `'confirmed'`, `'in_progress'`, `'completed'`, `'declined'`, `'canceled'`)
     - `payment_status` (TEXT, NOT NULL, DEFAULT `'unpaid'` — enum/check: `'unpaid'`, `'partial'`, `'paid'`, `'overpaid'`)
     - `status_reason` (VARCHAR(200), NULLABLE — decline or cancellation note)
     - `confirmed_at` (TIMESTAMPTZ, NULLABLE)
     - `completed_at` (TIMESTAMPTZ, NULLABLE)
     - `canceled_at` (TIMESTAMPTZ, NULLABLE)

   - **Order-Level Discount & Structured Extra Charges:**
     - `discount_type` (TEXT, NOT NULL, DEFAULT `'none'` — enum/check: `'none'`, `'flat'`, `'percent'`)
     - `discount_value` (BIGINT, NOT NULL, DEFAULT `0` — paise if `'flat'`, bps `0..10000` if `'percent'`, `CHECK (discount_value >= 0)`)
     - `discount_label` (VARCHAR(80), NULLABLE)
     - `extra_charges` (JSONB, NOT NULL, DEFAULT `'[]'` — array of `{ "label": string, "charge_type": "delivery" | "packaging" | "service_fee" | "security_deposit" | "other", "amount_paise": integer, "is_taxable": boolean, "tax_rate_bps": integer }`; `security_deposit` MUST have `is_taxable: false`)

   - **Monetary & GST Totals (All `BIGINT` Paise — Relational for Fast SQL Reporting):**
     - `subtotal_paise` (BIGINT, NOT NULL, DEFAULT `0`, `CHECK (subtotal_paise >= 0)`)
     - `discount_paise` (BIGINT, NOT NULL, DEFAULT `0`, `CHECK (discount_paise >= 0)`)
     - `extra_charges_paise` (BIGINT, NOT NULL, DEFAULT `0`, `CHECK (extra_charges_paise >= 0)`)
     - `taxable_paise` (BIGINT, NOT NULL, DEFAULT `0`, `CHECK (taxable_paise >= 0)`)
     - `cgst_paise` (BIGINT, NOT NULL, DEFAULT `0`, `CHECK (cgst_paise >= 0)`)
     - `sgst_paise` (BIGINT, NOT NULL, DEFAULT `0`, `CHECK (sgst_paise >= 0)`)
     - `igst_paise` (BIGINT, NOT NULL, DEFAULT `0`, `CHECK (igst_paise >= 0)`)
     - `total_tax_paise` (BIGINT, NOT NULL, DEFAULT `0`, `CHECK (total_tax_paise = cgst_paise + sgst_paise + igst_paise)`)
     - `round_off_paise` (BIGINT, NOT NULL, DEFAULT `0`, `CHECK (round_off_paise BETWEEN -99 AND 99)`)
     - `grand_total_paise` (BIGINT, NOT NULL, DEFAULT `0`, `CHECK (grand_total_paise >= 0)`)
     - `paid_paise` (BIGINT, NOT NULL, DEFAULT `0` — net verified inflows minus verified refunds)
     - `billed_to_khata_paise` (BIGINT, NOT NULL, DEFAULT `0`, `CHECK (billed_to_khata_paise >= 0)` — **STRICTLY PRIVATE** net charge currently posted to Khata for delta editing)

   - **Official Invoice & Lock (Optional GST or Sequential Bill):**
     - `is_gst_invoice` (BOOLEAN, NOT NULL, DEFAULT `false`)
     - `invoice_number` (VARCHAR(40), NULLABLE — sequential gap-free number e.g. `INV-0001`; once non-null, monetary and tax fields are permanently locked)
     - `invoiced_at` (TIMESTAMPTZ, NULLABLE)
     - `invoice_snapshot` (JSONB, NULLABLE — frozen seller & buyer legal snapshot at invoice issuance: `{ "seller_legal_name", "seller_gstin", "seller_state_code", "seller_billing_address", "buyer_name", "buyer_company_name", "buyer_gstin", "buyer_state_code", "buyer_address", "place_of_supply_state_code", "is_inter_state" }`)

   - **Recurring Link, Notes & Audit:**
     - `recurring_plan_id` (UUID, NULLABLE — composite FK `(merchant_id, recurring_plan_id)` -> `recurring_plans(merchant_id, id)` ON DELETE SET NULL; added via `ALTER TABLE` after `recurring_plans`)
     - `customer_note` (VARCHAR(500), NULLABLE — general note submitted by customer)
     - `internal_note` (TEXT, NULLABLE — **STRICTLY PRIVATE** merchant workspace note)
     - `created_by` (UUID, FK -> `users.id` ON DELETE SET NULL, NULLABLE — NULL for storefront orders)
     - `created_at`, `updated_at`

   - *Constraints & Indexes:*
     - `UNIQUE (merchant_id, id)`
     - `UNIQUE (merchant_id, order_number)`
     - `UNIQUE (merchant_id, invoice_number) WHERE invoice_number IS NOT NULL`
     - `CHECK ((invoice_number IS NULL) = (invoiced_at IS NULL))`
     - `CHECK (invoice_number IS NULL OR invoice_snapshot IS NOT NULL)`
     - `CHECK (order_status <> 'confirmed' OR confirmed_at IS NOT NULL)`
     - **Queue & Workspace Indexes:**
       - `(merchant_id, order_status, created_at DESC)` (Home pending requests & active orders queue).
       - `(merchant_id, customer_id, created_at DESC) WHERE customer_id IS NOT NULL` (Customer order history).
       - `(merchant_id, payment_status) WHERE order_status NOT IN ('declined', 'canceled')` (Unpaid bills filter).

---

### B. Order Line Items (Immutable Snapshots & Stock-Delta Tracker)

2. **`order_items`**
   - `id` (UUID, PK)
   - `merchant_id` (UUID, NOT NULL)
   - `order_id` (UUID, NOT NULL — composite FK `(merchant_id, order_id)` -> `orders(merchant_id, id)` ON DELETE CASCADE)
   - `catalog_item_id` (UUID, NULLABLE — composite FK `(merchant_id, catalog_item_id)` -> `catalog_items(merchant_id, id)` ON DELETE SET NULL; NULL for ad-hoc custom lines)
   - `variant_id` (UUID, NULLABLE — composite FK `(merchant_id, variant_id)` -> `catalog_item_variants(merchant_id, id)` ON DELETE SET NULL)
   - `item_type` (TEXT, NOT NULL, DEFAULT `'physical'` — enum/check: `'physical'`, `'service'`, `'digital'`, `'custom'`)
   - `name` (VARCHAR(160), NOT NULL — snapshotted item name or ad-hoc description)
   - `variant_label` (VARCHAR(260), NULLABLE — e.g. `"Red / M"`)
   - `selected_modifiers` (JSONB, NOT NULL, DEFAULT `'[]'` — snapshotted `[{ "group_name": string, "option_label": string, "price_delta_paise": integer }]`)
   - `unit_label` (VARCHAR(40), NULLABLE)
   - `qty` (NUMERIC(10,2), NOT NULL, `CHECK (qty > 0)`)
   - `unit_price_paise` (BIGINT, NOT NULL, `CHECK (unit_price_paise >= 0)` — effective base + modifiers or custom quoted price)
   - `cost_price_paise` (BIGINT, NULLABLE, `CHECK (cost_price_paise >= 0)` — **STRICTLY PRIVATE** snapshotted cost per unit for historical profit margin reporting)
   - `line_discount_paise` (BIGINT, NOT NULL, DEFAULT `0`, `CHECK (line_discount_paise >= 0)`)
   - `is_tax_inclusive` (BOOLEAN, NOT NULL, DEFAULT `true`)
   - `tax_rate_bps` (INTEGER, NOT NULL, DEFAULT `0`, `CHECK (tax_rate_bps BETWEEN 0 AND 10000)`)
   - `hsn_sac_code` (VARCHAR(16), NULLABLE)
   - `taxable_value_paise` (BIGINT, NOT NULL, DEFAULT `0`, `CHECK (taxable_value_paise >= 0)`)
   - `tax_amount_paise` (BIGINT, NOT NULL, DEFAULT `0`, `CHECK (tax_amount_paise >= 0)`)
   - `line_total_paise` (BIGINT, NOT NULL, DEFAULT `0`, `CHECK (line_total_paise >= 0)`)
   - `billing_cycle` (TEXT, NOT NULL, DEFAULT `'one_time'` — enum/check matching `catalog_items.billing_cycle`)
   - `customer_note` (VARCHAR(300), NULLABLE — buyer's answer to `catalog_items.customer_note_prompt`)
   - `stock_deducted_qty` (INTEGER, NOT NULL, DEFAULT `0`, `CHECK (stock_deducted_qty >= 0)` — tracks cumulative integer units already deducted from `catalog_stock_movements` for post-confirm delta edits and cancellations)
   - `digital_delivery_snapshot` (JSONB, NULLABLE — **STRICTLY PRIVATE** until order is paid: `{ "delivery_type": "external_link" | "hosted_file", "url": string | null, "file_key": string | null, "instructions": string | null }`)
   - `sort_order` (INTEGER, NOT NULL, DEFAULT `0`)
   - `created_at`, `updated_at`
   - *Constraints:*
     - `UNIQUE (merchant_id, id)`
     - Index on `(merchant_id, order_id, sort_order)`.

---

### C. Order Bookings (Exact-Slot Soft-Holds, Preferred Times & Date Ranges)

3. **`order_bookings`**
   - `id` (UUID, PK)
   - `merchant_id` (UUID, NOT NULL)
   - `order_id` (UUID, NOT NULL — composite FK `(merchant_id, order_id)` -> `orders(merchant_id, id)` ON DELETE CASCADE)
   - `order_item_id` (UUID, NULLABLE — composite FK `(merchant_id, order_item_id)` -> `order_items(merchant_id, id)` ON DELETE CASCADE; NULL for order-wide preferred delivery time)
   - `catalog_item_id` (UUID, NULLABLE — composite FK `(merchant_id, catalog_item_id)` -> `catalog_items(merchant_id, id)` ON DELETE SET NULL)
   - `variant_id` (UUID, NULLABLE — composite FK `(merchant_id, variant_id)` -> `catalog_item_variants(merchant_id, id)` ON DELETE SET NULL)
   - `scheduling_mode` (TEXT, NOT NULL — enum/check: `'preferred_time'`, `'exact_slot'`, `'fixed_schedule'`, `'date_range'`)
   - `starts_at` (TIMESTAMPTZ, NULLABLE — required for `'exact_slot'` and `'date_range'`; optional for `'preferred_time'`)
   - `ends_at` (TIMESTAMPTZ, NULLABLE — required for `'exact_slot'` and `'date_range'`; includes `effective_duration_mins + buffer_mins` for slot collision checks)
   - `preferred_label` (VARCHAR(160), NULLABLE — e.g. `"Saturday Afternoon 2–5 PM"`)
   - `schedule_label` (VARCHAR(160), NULLABLE — snapshotted fixed schedule e.g. `"Mon, Wed, Fri • 5:00–6:00 PM"`)
   - `booking_status` (TEXT, NOT NULL, DEFAULT `'soft_held'` — enum/check: `'soft_held'`, `'confirmed'`, `'completed'`, `'released'`)
   - `created_at`, `updated_at`
   - *Constraints & Indexes:*
     - `CHECK (scheduling_mode NOT IN ('exact_slot', 'date_range') OR (starts_at IS NOT NULL AND ends_at IS NOT NULL))`
     - `CHECK (starts_at IS NULL OR ends_at IS NULL OR ends_at > starts_at)`
     - **Hot Slot-Availability Partial Index:** `(merchant_id, catalog_item_id, starts_at, ends_at) WHERE scheduling_mode = 'exact_slot' AND booking_status IN ('soft_held', 'confirmed')`
     - **Merchant Day View Partial Index:** `(merchant_id, starts_at) WHERE booking_status IN ('soft_held', 'confirmed')`

---

### D. Order Payments (Direct UPI Claims, Verified Inflows & Refunds)

4. **`order_payments`**
   - `id` (UUID, PK)
   - `merchant_id` (UUID, FK -> `merchants.id` ON DELETE CASCADE, NOT NULL)
   - `order_id` (UUID, NOT NULL — composite FK `(merchant_id, order_id)` -> `orders(merchant_id, id)` ON DELETE RESTRICT)
   - `direction` (TEXT, NOT NULL, DEFAULT `'inflow'` — enum/check: `'inflow'`, `'refund'`)
   - `status` (TEXT, NOT NULL, DEFAULT `'verified'` — enum/check: `'claimed'`, `'verified'`, `'rejected'`, `'voided'`)
   - `amount_paise` (BIGINT, NOT NULL, `CHECK (amount_paise > 0)`)
   - `payment_mode` (TEXT, NOT NULL — enum/check: `'upi'`, `'cash'`, `'bank_transfer'`, `'card'`, `'other'`)
   - `utr_reference` (VARCHAR(120), NULLABLE — optional UPI UTR / bank reference entered by customer or merchant)
   - `claimed_by_customer` (BOOLEAN, NOT NULL, DEFAULT `false`)
   - `ledger_entry_id` (UUID, NULLABLE — composite FK `(merchant_id, ledger_entry_id)` -> `customer_ledger_entries(merchant_id, id)` ON DELETE RESTRICT; populated when `status = 'verified'` AND `orders.customer_id IS NOT NULL`)
   - `occurred_at` (TIMESTAMPTZ, NOT NULL, DEFAULT `now()`)
   - `verified_by` (UUID, FK -> `users.id` ON DELETE SET NULL, NULLABLE)
   - `verified_at` (TIMESTAMPTZ, NULLABLE)
   - `rejected_reason` (VARCHAR(160), NULLABLE)
   - `voided_by` (UUID, FK -> `users.id` ON DELETE SET NULL, NULLABLE)
   - `voided_at` (TIMESTAMPTZ, NULLABLE)
   - `note` (VARCHAR(240), NULLABLE)
   - `created_by` (UUID, FK -> `users.id` ON DELETE SET NULL, NULLABLE — NULL for customer payment claims)
   - `created_at`, `updated_at`
   - *Constraints & Indexes:*
     - `CHECK (direction <> 'refund' OR claimed_by_customer = false)`
     - `CHECK (status <> 'verified' OR verified_at IS NOT NULL)`
     - `UNIQUE (merchant_id, ledger_entry_id) WHERE ledger_entry_id IS NOT NULL`
     - **Pending Claims Queue Index:** `(merchant_id, created_at DESC) WHERE status = 'claimed'`
     - **Order Payments Index:** `(merchant_id, order_id, created_at DESC)`
     - **Daily Cashflow Index:** `(merchant_id, direction, occurred_at DESC) WHERE status = 'verified'`

---

### E. Semi-Automatic Recurring Plans (Tuitions, Tiffins & Retainers)

5. **`recurring_plans`**
   - `id` (UUID, PK)
   - `merchant_id` (UUID, FK -> `merchants.id` ON DELETE CASCADE, NOT NULL)
   - `customer_id` (UUID, NOT NULL — composite FK `(merchant_id, customer_id)` -> `customers(merchant_id, id)` ON DELETE RESTRICT)
   - `origin_order_id` (UUID, NULLABLE — composite FK `(merchant_id, origin_order_id)` -> `orders(merchant_id, id)` ON DELETE SET NULL)
   - `catalog_item_id` (UUID, NULLABLE — composite FK `(merchant_id, catalog_item_id)` -> `catalog_items(merchant_id, id)` ON DELETE SET NULL)
   - `variant_id` (UUID, NULLABLE — composite FK `(merchant_id, variant_id)` -> `catalog_item_variants(merchant_id, id)` ON DELETE SET NULL)
   - `title` (VARCHAR(160), NOT NULL — e.g. `"MWF Maths Tuition — Grade 10"`)
   - `schedule_label` (VARCHAR(160), NULLABLE — e.g. `"Mon, Wed, Fri • 5:00–6:00 PM"`)
   - `billing_cycle` (TEXT, NOT NULL — enum/check: `'daily'`, `'weekly'`, `'monthly'`, `'quarterly'`, `'yearly'`)
   - `qty` (NUMERIC(10,2), NOT NULL, DEFAULT `1`, `CHECK (qty > 0)`)
   - `unit_price_paise` (BIGINT, NOT NULL, `CHECK (unit_price_paise >= 0)`)
   - `tax_rate_bps` (INTEGER, NOT NULL, DEFAULT `0`, `CHECK (tax_rate_bps BETWEEN 0 AND 10000)`)
   - `hsn_sac_code` (VARCHAR(16), NULLABLE)
   - `is_tax_inclusive` (BOOLEAN, NOT NULL, DEFAULT `true`)
   - `next_due_date` (DATE, NOT NULL)
   - `status` (TEXT, NOT NULL, DEFAULT `'active'` — enum/check: `'active'`, `'paused'`, `'ended'`)
   - `last_billed_order_id` (UUID, NULLABLE — composite FK `(merchant_id, last_billed_order_id)` -> `orders(merchant_id, id)` ON DELETE SET NULL)
   - `last_billed_at` (TIMESTAMPTZ, NULLABLE)
   - `ended_at` (TIMESTAMPTZ, NULLABLE)
   - `note` (VARCHAR(240), NULLABLE)
   - `created_by` (UUID, FK -> `users.id` ON DELETE SET NULL, NULLABLE)
   - `created_at`, `updated_at`
   - *Constraints & Indexes:*
     - `UNIQUE (merchant_id, id)`
     - **Due Billing Queue Partial Index:** `(merchant_id, next_due_date ASC) WHERE status = 'active'`
     - `(merchant_id, customer_id, status)`.

---

## 4. Key Workflows, Formulas & Invariants to Enforce

1. **Storefront Request Submission & Slot-Collision Safety (`submitStorefrontOrderRequest`):**
   - Verify merchant is live (`merchant_storefronts.is_live = true` and `accepting_orders = true`).
   - Resolve/create customer via `resolveOrCreateStorefrontCustomer` (aborts silently if `customers.is_blocked = true`). Enforce anti-spam cap (e.g., max 3 open `requested` orders per phone per merchant).
   - For any line with `scheduling_mode = 'exact_slot'`: acquire a transaction-scoped PostgreSQL advisory lock keyed on `(merchant_id, booking_date_in_merchant_tz)` via `pg_advisory_xact_lock(...)`, re-verify active overlap count (`booking_status IN ('soft_held', 'confirmed')`) < `catalog_items.max_bookings_per_slot`, and insert `order_bookings` with `booking_status = 'soft_held'`.
   - Snapshot catalog item, variant, selected modifiers, private `cost_price_paise`, and private `digital_delivery_snapshot` onto `order_items`.
   - Increment `merchant_finance_profiles.next_order_seq` (`FOR UPDATE`) to format `order_number`, generate a 256-bit URL-safe `public_token`, and create the order in `order_status = 'requested'`.
   - **Never** touch stock, Khata, or `next_invoice_seq` during submission.

2. **Indian GST & Order Totals Calculation Engine (Pure Deterministic Function):**
   - When `is_gst_invoice = false`: set all tax fields (`cgst`, `sgst`, `igst`, `total_tax`) to `0`, `taxable_value_paise = line_total_paise`.
   - When `is_gst_invoice = true` (valid ONLY when `merchant_finance_profiles.gst_enabled = true`):
     - Compute each line's net amount after `line_discount_paise`, and proportionally allocate any order-level `discount_paise` across lines before calculating GST.
     - If `is_tax_inclusive = true`: `taxable = ROUND(net_line * 10000 / (10000 + tax_rate_bps))`, `tax = net_line - taxable`.
     - If `is_tax_inclusive = false`: `taxable = net_line`, `tax = ROUND(net_line * tax_rate_bps / 10000)`, `line_total = taxable + tax`.
     - For `extra_charges`: compute tax only where `is_taxable = true` (strictly `0` for `charge_type = 'security_deposit'`).
     - Place of Supply: `is_inter_state = (buyer_state_code IS NOT NULL AND buyer_state_code <> merchant_finance_profiles.state_code)`.
     - If inter-state: `igst_paise = total_tax_paise`, `cgst_paise = 0`, `sgst_paise = 0`.
     - If intra-state: `cgst_paise = FLOOR(total_tax_paise / 2)`, `sgst_paise = total_tax_paise - cgst_paise` (exact-paisa invariant).

3. **Order Confirmation (`confirmOrder`):**
   - Lock the `orders` row (`FOR UPDATE`). Allow transition from `'requested'` (or direct creation from `'workspace'` as `'confirmed'`).
   - Flip any child `order_bookings` from `'soft_held'` → `'confirmed'`.
   - For each `order_items` row whose catalog item has `track_stock = true`: compute integer units to deduct (`ROUND(qty)::INTEGER`), call `adjustStockAtomic` (`reason = 'order_confirmed'`, `reference_order_id = order.id`), and set `stock_deducted_qty`.
   - If `orders.customer_id IS NOT NULL` and `grand_total_paise > 0`: post `order_charge` (`+grand_total_paise`) via `postLedgerEntry` (`reference_order_id = order.id`) and set `billed_to_khata_paise = grand_total_paise`.
   - If `orders.customer_id IS NOT NULL` and any line has `billing_cycle <> 'one_time'` (and `orders.recurring_plan_id IS NULL`): auto-create an `'active'` `recurring_plans` row with `next_due_date` computed from `billing_cycle`.
   - Optional auto-invoice: if caller requests immediate invoice finalization (e.g., GST merchant auto-invoice setting), invoke `finalizeOrderInvoice` in the same transaction.

4. **Post-Confirm Delta Editing (`updateConfirmedOrder`):**
   - Lock `orders` (`FOR UPDATE`). **Reject if `invoice_number IS NOT NULL`** or `order_status IN ('declined', 'canceled')`.
   - Apply item additions/removals/qty/price changes, discount/extra-charge edits, and recompute totals.
   - **Stock Net Delta:** For each modified/removed/added tracked item, compute `delta = target_qty - previous_stock_deducted_qty`. If `delta <> 0`, call `adjustStockAtomic` (`delta_qty = -delta`) and update `stock_deducted_qty`.
   - **Khata Net Delta:** If `customer_id IS NOT NULL`, compute `khata_delta = new_grand_total_paise - billed_to_khata_paise`:
     - If `khata_delta > 0`: post `order_charge` (`+khata_delta`, `reference_order_id = order.id`).
     - If `khata_delta < 0`: post `order_credit` (`khata_delta`, `reference_order_id = order.id`).
     - Update `orders.billed_to_khata_paise = new_grand_total_paise`.
   - Recalculate `payment_status` from `paid_paise` vs. `new_grand_total_paise`.

5. **Invoice Finalization & Permanent Lock (`finalizeOrderInvoice`):**
   - Lock `orders` (`FOR UPDATE`). Require `order_status IN ('confirmed', 'in_progress', 'completed')` and `invoice_number IS NULL`.
   - If `is_gst_invoice = true`, verify `merchant_finance_profiles.gst_enabled = true` and `gstin`, `legal_name`, `state_code` are populated.
   - Lock `merchant_finance_profiles` (`FOR UPDATE`), read & increment `next_invoice_seq`, format `invoice_number = invoice_prefix || '-' || LPAD(seq, 4, '0')`.
   - Freeze `invoice_snapshot` JSONB, set `invoiced_at = now()`, and enforce via DB trigger that once `invoice_number IS NOT NULL`, monetary totals, tax fields, `order_items`, and `extra_charges` cannot be mutated (only `order_status`, `payment_status`, `paid_paise`, and `internal_note` may update).

6. **Decline & Cancellation Reversals (`declineOrCancelOrder`):**
   - **Decline (`requested` → `declined`):** Release all `order_bookings` (`'released'`). No stock or Khata impact.
   - **Cancel (`confirmed`/`in_progress` → `canceled`):**
     - Release all `order_bookings` (`'released'`).
     - Restore all `stock_deducted_qty > 0` via `adjustStockAtomic` (`reason = 'order_canceled'`) and reset `stock_deducted_qty = 0`.
     - If `customer_id IS NOT NULL` and `billed_to_khata_paise > 0`: post `order_credit` (`-billed_to_khata_paise`, `reference_order_id = order.id`) and set `billed_to_khata_paise = 0` (if the customer had already paid, this cleanly turns their payment into a negative advance credit on Khata until refunded).
     - Note: If `invoice_number IS NOT NULL`, require explicit confirmation/credit-note note before canceling.

7. **Direct UPI Payment Claims, Verification & Digital Delivery Unlock:**
   - **Customer Claim (`submitCustomerPaymentClaim`):** Public endpoint by `public_token`. Reject if order is `declined`/`canceled` or already has >= 3 `'claimed'` rows. Inserts `order_payments` with `status = 'claimed'`, `claimed_by_customer = true`, optional `utr_reference`.
   - **Merchant Verify / Direct Log (`recordOrVerifyOrderPayment`):** Locks `orders` (`FOR UPDATE`). Transitions a `'claimed'` row to `'verified'` (or inserts a direct `'verified'` inflow/refund row).
     - If `orders.customer_id IS NOT NULL`: atomically calls `postLedgerEntry` (`'payment_received'` with `-amount_paise` for inflow, or `'refund_given'` with `+amount_paise` for refund) and stores `ledger_entry_id`.
     - Recomputes `orders.paid_paise = SUM(verified inflows) - SUM(verified refunds)` and updates `payment_status`:
       - `paid_paise <= 0` → `'unpaid'`
       - `0 < paid_paise < grand_total_paise` → `'partial'`
       - `paid_paise = grand_total_paise` → `'paid'`
       - `paid_paise > grand_total_paise` → `'overpaid'`
   - **Digital Unlock Rule:** On `GET /o/:public_token`, expose `order_items.digital_delivery_snapshot` ONLY when `order_status NOT IN ('declined', 'canceled')` AND (`payment_status IN ('paid', 'overpaid')` OR `grand_total_paise = 0`).

8. **Semi-Automatic Recurring Plan Billing (`generateOrderFromRecurringPlan`):**
   - Lock `recurring_plans` (`FOR UPDATE`). Require `status = 'active'`.
   - Create a confirmed `orders` row (`source = 'recurring'`, `recurring_plan_id = plan.id`, `customer_id = plan.customer_id`) with one snapshotted `order_items` line and post `order_charge` to Khata.
   - Advance `next_due_date` by `billing_cycle` (`+1 day`, `+7 days`, `+1 month`, `+3 months`, `+1 year`), set `last_billed_order_id` and `last_billed_at = now()`.
   - Return the new order + pre-built WhatsApp billing/UPI payment URL.

## 5. Deliverables Requested
Please generate:
1. Complete PostgreSQL DDL migration script (prerequisite extensions to `merchant_finance_profiles` & `customer_ledger_entries`, all 5 new tables, composite tenant-safe FKs, back-wired FKs from `catalog_stock_movements` & `customer_ledger_entries`, CHECK constraints, partial hot-query indexes, `updated_at` triggers, and the post-invoice immutability trigger on `orders` & `order_items`).
2. Validation schemas (Zod or Pydantic) for storefront order submission, workspace order creation/editing, `extra_charges` (enforcing non-taxable `security_deposit`), customer payment claim, payment verification, and recurring plan updates.
3. Pure calculation module `calculateOrderTotals` handling Indian GST (tax-inclusive vs. tax-exclusive, proportional order-level discount allocation, intra-state CGST+SGST exact-paisa split vs. inter-state IGST, non-taxable deposits).
4. Core transactional service functions:
   - `submitStorefrontOrderRequest` (with `pg_advisory_xact_lock` exact-slot soft-hold check and spam rate cap).
   - `confirmOrder` (booking confirm, stock deduction, Khata `order_charge`, recurring plan spawn).
   - `updateConfirmedOrder` (invoice-lock guard + atomic stock & Khata net-delta sync).
   - `finalizeOrderInvoice` (row-locked `next_invoice_seq` + permanent `invoice_snapshot` freeze).
   - `declineOrCancelOrder` (slot release, stock restore, Khata `order_credit` reversal).
   - `submitCustomerPaymentClaim` & `recordOrVerifyOrderPayment` (with Khata sync and `payment_status` recomputation).
   - `generateOrderFromRecurringPlan` (1-tap renewal order + `next_due_date` advancement).
5. Public Order Tracking DTO (`GET /o/:public_token` — showing UPI intent link, payment claim form, and gated digital delivery unlock while strictly stripping private fields) vs. Private Merchant Workspace Order DTO.
6.