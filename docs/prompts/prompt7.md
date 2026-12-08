# Master Specification: PostgreSQL 18 Multi-Tenant Schema Wiring, Row-Level Security (RLS), Audit Fixes & Migration Blueprint (Generic Merchant SaaS)

## 1. Product & Target Database Context
Implement the unified **PostgreSQL 18** database foundation, cross-domain audit patches, Row-Level Security (RLS) policies, audited `SECURITY DEFINER` resolvers, PgBouncer-safe tenant context middleware, 11-step master migration suite, and automated isolation/plan verification tests for a generic, low-cost, multi-tenant Indian micro-business SaaS PWA.

This master blueprint unifies all 6 domain specifications into a single **30-table** PostgreSQL 18 schema:
1. **Identity & Sessions (4):** `users`, `user_identities`, `user_sessions`, `push_subscriptions`
2. **Merchant, Storefront, Finance & Team (7):** `merchants`, `merchant_slug_history`, `merchant_members`, `merchant_invites`, `merchant_storefronts`, `merchant_finance_profiles`, `merchant_subscriptions`
3. **Catalog & Scheduling (9):** `catalog_categories`, `catalog_items`, `catalog_item_media`, `catalog_item_variants`, `catalog_modifier_groups`, `catalog_modifier_options`, `catalog_item_modifier_groups`, `catalog_stock_movements`, `merchant_blocked_times`
4. **Customers & Khata (2):** `customers`, `customer_ledger_entries`
5. **Orders, Bookings, Payments & Recurring Plans (5):** `orders`, `order_items`, `order_bookings`, `order_payments`, `recurring_plans`
6. **Money & Tasks (3):** `money_categories`, `money_entries`, `tasks`

---

## 2. Mandatory Cross-Domain Audit Fixes (Apply Across All Migrations)
Incorporate all 8 fixes directly into the master DDL and service layer:

1. **Column-Scoped Composite `ON DELETE SET NULL`:** Never use bare `ON DELETE SET NULL` on composite `(merchant_id, child_id)` foreign keys (it attempts to null `merchant_id`, failing `NOT NULL`). Use `ON DELETE SET NULL (<child_id_column>)` on all nullable tenant-scoped FKs (`catalog_categories.parent_id`, `catalog_items.category_id`, `catalog_item_variants.media_id`, `orders.recurring_plan_id`, `order_items.catalog_item_id`, `order_items.variant_id`, `order_bookings.catalog_item_id`, `order_bookings.variant_id`, `recurring_plans.origin_order_id`, `recurring_plans.catalog_item_id`, `recurring_plans.variant_id`, `recurring_plans.last_billed_order_id`, `money_entries.category_id`, `tasks.customer_id`, `tasks.order_id`).
2. **Cascade-Safe `prevent_last_owner_loss` Trigger:** On `DELETE` in `merchant_members`, allow pass-through if `NOT EXISTS (SELECT 1 FROM merchants WHERE id = OLD.merchant_id)` so `DELETE FROM merchants` cascading cleanup is never blocked.
3. **Deferred Circular / Forward Foreign Keys:** Create tables in `0002`–`0007` without forward FKs, then wire all circular/forward composite FKs cleanly in `0008_cross_domain_fks.sql`.
4. **Khata `'order_credit'` Entry Type:** Include `'order_credit'` in `customer_ledger_entries.entry_type` (`signed_amount_paise < 0`, non-cash) from initial creation in `0005`, while keeping Cashflow queries strictly filtered to `('payment_received', 'refund_given')`.
5. **Customer Merge Target Tables:** `mergeCustomers` re-parents `orders`, `recurring_plans`, and `tasks` (not `reminders`) from `source_id` to `target_id` while transferring non-zero Khata balances via paired `merge_transfer` rows.
6. **Seat-Cap Serialization Without `merchant_subscriptions` Write Grants:** Serialize invite creation, invite acceptance, and last-owner transitions by locking the parent **`merchants` row (`FOR UPDATE`)** rather than `merchant_subscriptions`, preserving strict read-only privileges on `merchant_subscriptions` for `app_runtime`.
7. **Zero Public Exposure of `merchant_finance_profiles`:** Keep `merchant_finance_profiles` strictly private (workspace-only under RLS). Expose only `{ upi_id, upi_payee_name }` to public storefronts/order tracking via a narrow `SECURITY DEFINER` function.
8. **Simple-to-Variant Stock Migration Invariant:** When an item transitions from no variants to having `variant_options`, clear `catalog_items.stock_qty = NULL` and enforce that stock adjustments target `variant_id` whenever `jsonb_array_length(variant_options) > 0`.

---

## 3. PostgreSQL 18 Native Optimizations (Mandatory)

### A. Primary Keys & Time-Ordered Indexing
- Define every table PK as `id UUID PRIMARY KEY DEFAULT uuidv7()` using PostgreSQL 18's native `uuidv7()` (no `uuid-ossp` or application-side UUIDv7 polyfill).
- Use `id DESC` alongside `created_at DESC` for deterministic cursor pagination aligned with physical B-tree insertion order.
- Note: Keep `orders.public_token` and `merchant_invites` raw tokens generated from cryptographically secure random bytes (`gen_random_bytes(32)` / CSPRNG) — NEVER derive public or security tokens from `uuidv7()` (which leaks timestamps).

### B. `OLD` / `NEW` in `RETURNING` Clauses
Use PostgreSQL 18 `RETURNING old.<col>, new.<col>` in atomic service statements to eliminate extra `SELECT` round-trips and shrink transaction lock windows:
- **`adjustStockAtomic`:** Single `UPDATE ... SET stock_qty = COALESCE(stock_qty, 0) + $delta WHERE ... RETURNING old.stock_qty AS prev_qty, new.stock_qty AS balance_after;` before appending `catalog_stock_movements`.
- **`postLedgerEntry`:** Single `UPDATE customers SET balance_paise = balance_paise + $signed_amt, last_activity_at = GREATEST(last_activity_at, $occurred_at), lifecycle_status = CASE WHEN lifecycle_status = 'lead' THEN 'active' ELSE lifecycle_status END WHERE ... RETURNING old.balance_paise, new.balance_paise;`
- **Sequence Bumps (`next_order_seq` / `next_invoice_seq`):** `UPDATE merchant_finance_profiles SET next_invoice_seq = next_invoice_seq + 1 WHERE merchant_id = $1 RETURNING old.next_invoice_seq AS issued_seq, new.invoice_prefix;`
- **RBAC Role/Deactivation Audits:** `UPDATE merchant_members ... RETURNING old.role, new.role, old.is_active, new.is_active;`

### C. B-tree Skip Scan Index Consolidation
Leverage PostgreSQL 18 B-tree Skip Scan on low-cardinality middle columns to cut redundant indexes and reduce write overhead:
- **`orders`:** A single index `(merchant_id, order_status, created_at DESC, id DESC)` serves both status-filtered queues (`WHERE merchant_id = $1 AND order_status = 'requested'`) AND all-orders chronological feeds (`WHERE merchant_id = $1 ORDER BY created_at DESC`) via skip scan (only 6 distinct `order_status` values).
- **`money_entries`:** Consolidate into `(merchant_id, entry_type, occurred_at DESC) WHERE status = 'active'` (only 2 distinct `entry_type` values; skip scan covers all-entries date-range queries without a separate `(merchant_id, occurred_at DESC)` index).
- **`customer_ledger_entries`:** `(merchant_id, entry_type, occurred_at DESC) WHERE voided_by_entry_id IS NULL` covers both per-type cashflow queries and full-merchant ledger date scans.
- Always lead tenant-scoped B-tree indexes with `merchant_id` so RLS predicates push cleanly into index bounds.

### D. `VIRTUAL` vs. `STORED` Generated Columns
- Use PostgreSQL 18's zero-storage **`VIRTUAL`** generated columns for unindexed derived read values:
  - `orders.balance_due_paise BIGINT GENERATED ALWAYS AS (GREATEST(grand_total_paise - paid_paise, 0)) VIRTUAL`
  - `order_items.line_cogs_paise BIGINT GENERATED ALWAYS AS (CASE WHEN cost_price_paise IS NULL THEN NULL ELSE ROUND(qty * cost_price_paise)::BIGINT END) VIRTUAL`
- Use **`STORED`** generated columns ONLY where direct indexing or constraints require physical materialization (remember: PG 18 `VIRTUAL` columns cannot be directly indexed, cannot carry `NOT NULL`, and cannot participate in FKs):
  - `order_bookings.slot_range TSTZRANGE GENERATED ALWAYS AS (CASE WHEN starts_at IS NOT NULL AND ends_at IS NOT NULL THEN tstzrange(starts_at, ends_at, '[)') ELSE NULL END) STORED`
  - `merchant_blocked_times.blocked_range TSTZRANGE GENERATED ALWAYS AS (tstzrange(starts_at, ends_at, '[)')) STORED`

### E. Range GiST Indexing (Exact-Slot Availability & Blocked Times)
- Enable `btree_gist` in `0001`.
- Index `order_bookings` with a partial GiST index:
  `CREATE INDEX idx_order_bookings_active_slot_gist ON order_bookings USING gist (merchant_id, catalog_item_id, slot_range) WHERE scheduling_mode = 'exact_slot' AND booking_status IN ('soft_held', 'confirmed') AND slot_range IS NOT NULL;`
- Index `merchant_blocked_times` with `USING gist (merchant_id, blocked_range)`.
- **Explicit Anti-Pattern Guard:** Do NOT apply PG 18 `WITHOUT OVERLAPS` unique constraints to `order_bookings`, because `catalog_items.max_bookings_per_slot` supports group capacity `>= 1` and `preferred_time` allows overlaps. Enforce slot capacity transactionally via `pg_advisory_xact_lock` + GiST `slot_range && $candidate_range`.

### F. Case-Insensitive Matching, Parallel GIN & Zero-Downtime Conventions
- Use `casefold()` (PG 18) or normalized `lower(btrim(...))` consistently in unique expression indexes (`users.primary_email`, `catalog_categories.name`, `money_categories.name`).
- Keep `pg_trgm` GIN indexes on `customers` (`name`, `phone`) and GIN array indexes on `catalog_items.tags` and `customers.tags` (benefiting from PG 18 parallel GIN builds).
- Mandate PostgreSQL 18 `ALTER TABLE ... ADD CONSTRAINT ... NOT NULL <col> NOT VALID` followed by `VALIDATE CONSTRAINT` for all post-launch schema evolutions.
- Include recommended PostgreSQL 18 server settings for low-cost Linux containers: `io_method = 'io_uring'` (fallback `'worker'` if container seccomp blocks `io_uring`), default initdb data checksums enabled, and `log_lock_waits = on`.

---

## 4. Database Roles, `STABLE` GUC Helpers & 30-Table RLS Policy Matrix

### A. Least-Privilege Roles
1. **`app_migrator`:** Owns all schemas, tables, and `SECURITY DEFINER` functions. Used strictly by CI/CD migrations (`NOBYPASSRLS`).
2. **`app_runtime` (`NOSUPERUSER NOBYPASSRLS`):** Used by all HTTP API workers (workspace, public storefront, public order tracking). Granted least-privilege DML:
   - `SELECT` ONLY on `merchant_subscriptions`.
   - `SELECT, INSERT` on `customer_ledger_entries` + column-scoped `UPDATE (voided_by_entry_id, merge_counterpart_entry_id)` ONLY (no `DELETE`).
   - `SELECT, INSERT` on `catalog_stock_movements` ONLY (append-only; no `UPDATE`/`DELETE`).
   - `SELECT, INSERT, UPDATE` on `merchant_members` (no `DELETE`; soft-deactivation only).
   - No direct table access to pre-tenant lookups; invokes audited `SECURITY DEFINER` resolvers.
3. **`app_worker` (`NOSUPERUSER NOBYPASSRLS`):** Used by background jobs (VAPID Web Push dispatch, invite expiry sweep) and Razorpay billing webhooks (sole runtime role granted `INSERT, UPDATE` on `merchant_subscriptions`).

### B. `STABLE` GUC Accessors (`app` Schema)
Define `STABLE` SQL functions reading transaction-local GUCs (`current_setting(..., true)`) so the planner evaluates them once per statement and pushes tenant filters into indexes:
- `app.current_merchant_id() RETURNS UUID`
- `app.current_user_id() RETURNS UUID`
- `app.current_order_id() RETURNS UUID`
- `app.access_mode() RETURNS TEXT` — allowed values: `'none'` (default fail-closed), `'workspace'`, `'public_storefront'`, `'public_order'`, `'worker'`.

### C. Complete 30-Table RLS Matrix (`ENABLE` + `FORCE ROW LEVEL SECURITY` on ALL 30 Tables)

- **Tier 1 — User Identity (4 tables):** `users`, `user_identities`, `user_sessions`, `push_subscriptions`
  - `app_runtime`: `id / user_id = app.current_user_id()`.
  - `app_worker`: Scoped `SELECT, UPDATE (is_active, last_success_at, failure_count)` on `push_subscriptions` for due push delivery and `404`/`410` auto-pruning.
- **Tier 2 — Tenant Anchor & Pre-Resolution (3 tables):** `merchants`, `merchant_slug_history`, `merchant_invites`
  - `app_runtime`: `id / merchant_id = app.current_merchant_id() AND app.access_mode() = 'workspace'` (plus `SELECT` on `merchants` where `id = app.current_merchant_id() AND status <> 'suspended'` in `'public_storefront'` / `'public_order'` for display name, currency, timezone).
  - `app_worker`: Scoped `UPDATE (status)` on `merchant_invites` where `status = 'pending' AND expires_at <= now()`.
- **Tier 3 — Public Storefront Read + Workspace Write (9 tables):** `merchant_storefronts`, `catalog_categories`, `catalog_items`, `catalog_item_media`, `catalog_item_variants`, `catalog_modifier_groups`, `catalog_modifier_options`, `catalog_item_modifier_groups`, `merchant_blocked_times`
  - **Workspace (`app.access_mode() = 'workspace'`):** Full tenant CRUD (`merchant_id = app.current_merchant_id()`).
  - **Public Storefront (`app.access_mode() = 'public_storefront'`):** `SELECT` ONLY with defense-in-depth visibility predicates in RLS `USING`:
    - `merchant_storefronts`: `is_live = true`
    - `catalog_categories`, `catalog_item_variants`, `catalog_modifier_groups`, `catalog_modifier_options`: `is_active = true`
    - `catalog_items`: `visibility = 'public'` (plus DTO stripping of `cost_price_paise` and `digital_*` columns; enforce column-level `REVOKE` or view/DTO separation as additional guard).
- **Tier 4 — Public Order Tracking Scoped (4 tables):** `orders`, `order_items`, `order_bookings`, `order_payments`
  - **Workspace (`'workspace'`):** Full tenant CRUD (`merchant_id = app.current_merchant_id()`).
  - **Public Storefront (`'public_storefront'`):**
    - `orders`, `order_items`, `order_bookings`: `INSERT` allowed (`merchant_id = app.current_merchant_id()` AND `source = 'storefront'` AND `order_status = 'requested'` on `orders`; `booking_status = 'soft_held'` on `order_bookings`).
    - `order_bookings`: `SELECT` allowed ONLY where `merchant_id = app.current_merchant_id() AND scheduling_mode = 'exact_slot' AND booking_status IN ('soft_held', 'confirmed')` for slot availability checks.
  - **Public Order Tracking (`'public_order'`):**
    - `SELECT` on all 4 tables strictly scoped to `merchant_id = app.current_merchant_id() AND id / order_id = app.current_order_id()`.
    - `INSERT` on `order_payments` allowed ONLY when `merchant_id = app.current_merchant_id() AND order_id = app.current_order_id() AND status = 'claimed' AND claimed_by_customer = true AND direction = 'inflow'`.
- **Tier 5 — Strictly Private Workspace (10 tables):** `merchant_members`, `merchant_finance_profiles`, `merchant_subscriptions`, `catalog_stock_movements`, `customers`, `customer_ledger_entries`, `recurring_plans`, `money_categories`, `money_entries`, `tasks`
  - `app_runtime`: Accessible ONLY when `app.access_mode() = 'workspace' AND merchant_id = app.current_merchant_id()`. (Exception: `merchant_members` also allows `SELECT` where `user_id = app.current_user_id() AND is_active = true` so a signed-in user can list their own workspaces in the merchant switcher.)
  - `app_worker`: Scoped `SELECT` on `merchant_members` and `SELECT, UPDATE (reminder_sent_at)` on `tasks` for due VAPID push dispatch, plus `SELECT, INSERT, UPDATE` on `merchant_subscriptions` for billing webhooks.

### D. Audited `SECURITY DEFINER` Resolvers (`app` Schema)
All `SECURITY DEFINER` functions MUST be owned by `app_migrator`, declare `SET search_path = pg_catalog, public`, `REVOKE ALL FROM PUBLIC`, and grant `EXECUTE` narrowly to `app_runtime`:
1. `app.resolve_merchant_by_slug(p_slug TEXT)` -> `{ merchant_id, current_slug, is_redirect, is_live, status }`
2. `app.resolve_order_by_public_token(p_token TEXT)` -> `{ merchant_id, order_id }`
3. `app.resolve_invite_by_token_hash(p_hash CHAR(64))` -> `{ merchant_id, invite_id, merchant_display_name, merchant_logo_key, role, expires_at, requires_email_match }` (uniform empty result if invalid/revoked/expired)
4. `app.get_public_upi_payee(p_merchant_id UUID)` -> `{ upi_id, upi_payee_name }` (strictly omits `gstin`, `legal_name`, `billing_address`, `next_invoice_seq`)
5. `app.resolve_or_create_storefront_customer(p_merchant_id UUID, p_name TEXT, p_phone TEXT)` -> `{ customer_id, is_blocked }` (zero leakage of existing customer fields; atomic `ON CONFLICT` race handling)
6. `app.accept_merchant_invite_tx(...)` or auth pre-login helpers (`app.find_user_by_identity`, `app.rotate_user_session`) for unauthenticated login/refresh flows before `app.current_user_id` is established.

---

## 5. PgBouncer-Safe Tenant Context Middleware & Lock Hierarchy

### A. Transaction-Local Context (`SET LOCAL` / `set_config(..., true)`)
- Compatible with PgBouncer `pool_mode = transaction` and pooled Node/Python drivers.
- NEVER use session-level `SET`. Every request runs inside an explicit DB transaction (`BEGIN ... COMMIT/ROLLBACK`) starting with a single round-trip `SELECT set_config(...)` call setting `app.access_mode` plus the applicable IDs (`app.current_user_id`, `app.current_merchant_id`, `app.current_order_id`).
- Fail closed: if `set_config` is omitted on a connection, `app.access_mode()` returns `'none'` and all 30 tables return 0 rows and reject writes.

### B. Canonical `FOR UPDATE` Lock Order (Deadlock Prevention)
Every multi-table write transaction across the backend MUST lock rows in this exact hierarchy:
1. `merchants` (seat-cap checks, last-owner transitions, slug changes)
2. `merchant_finance_profiles` (`next_order_seq`, `next_invoice_seq`)
3. `customers` (ordered by `id ASC` during `mergeCustomers`)
4. `catalog_items` / `catalog_item_variants` (ordered by `id ASC` during order confirmation/edit/cancel)
5. `orders` / `recurring_plans` / `tasks` / `merchant_invites`

---

## 6. Exact 11-Step Master Migration Order
Generate clean, idempotent, sequentially numbered SQL migration files targeting PostgreSQL 18:

1. `0001_extensions_roles_and_helpers.sql` — Extensions (`pgcrypto`, `pg_trgm`, `btree_gist`), `app` schema, `STABLE` GUC accessors, `set_updated_at()` trigger function, `app_runtime` & `app_worker` roles.
2. `0002_identity_and_sessions.sql` — `users`, `user_identities`, `user_sessions`, `push_subscriptions` (`DEFAULT uuidv7()`).
3. `0003_merchants_and_team.sql` — `merchants`, `merchant_slug_history`, `merchant_members` (with `deactivated_*`, `notification_prefs`, and cascade-safe `prevent_last_owner_loss` trigger), `merchant_invites`, `merchant_storefronts`, `merchant_finance_profiles` (with `next_order_seq`), `merchant_subscriptions`.
4. `0004_catalog_and_scheduling.sql` — All 9 catalog & scheduling tables (`ON DELETE SET NULL (<col>)`, `UNIQUE NULLS NOT DISTINCT`, 2-level category depth trigger, `STORED` `blocked_range` + GiST index on `merchant_blocked_times`, deferred order FK on `catalog_stock_movements`).
5. `0005_customers_and_khata.sql` — `customers` (partial unique E.164 phone index, trigram & GIN tag indexes), `customer_ledger_entries` (including `'order_credit'`, skip-scan composite index, immutability trigger, deferred order FK).
6. `0006_orders_bookings_payments_recurring.sql` — `orders` (PG 18 `VIRTUAL` `balance_due_paise`, skip-scan `(merchant_id, order_status, created_at DESC, id DESC)`, deferred `recurring_plan_id` FK), `order_items` (PG 18 `VIRTUAL` `line_cogs_paise`), `order_bookings` (`STORED` `slot_range` + partial GiST index), `order_payments`, `recurring_plans`, post-invoice immutability triggers.
7. `0007_money_and_tasks.sql` — `money_categories`, `money_entries` (skip-scan `(merchant_id, entry_type, occurred_at DESC)`, category-type + post-void immutability trigger), `tasks` (`ON DELETE SET NULL (customer_id)` / `(order_id)`, due push partial index).
8. `0008_cross_domain_fks.sql` — Wire deferred composite FKs: `orders(merchant_id, recurring_plan_id) -> recurring_plans`, `catalog_stock_movements(merchant_id, reference_order_id) -> orders`, `customer_ledger_entries(merchant_id, reference_order_id) -> orders`.
9. `0009_security_definer_resolvers.sql` — Audited `SECURITY DEFINER` pre-tenant & auth helper functions with locked `search_path` and minimal `EXECUTE` grants.
10. `0010_rls_policies_and_grants.sql` — `ENABLE` + `FORCE ROW LEVEL SECURITY` on all 30 tables, Tier 1–5 policies, least-privilege table/column grants for `app_runtime` and `app_worker`.
11. `0011_rls_and_pg18_verification.sql` — Automated SQL verification suite testing fail-closed default (`access_mode = 'none'`), cross-tenant isolation (Merchant A vs. Merchant B), public storefront visibility + `merchant_finance_profiles` firewall, public order token isolation + payment-claim insert guard, cascade tenant delete vs. last-owner block, Khata immutability, invoice lock, `RETURNING old/new`, and `EXPLAIN (ANALYZE)` assertions confirming RLS index pushdown, B-tree skip scans, and GiST slot range scans.

---

## 7. Deliverables Requested
Please generate:
1. Complete PostgreSQL 18 SQL for migrations `0001`, `0008`, `0009`, `0010`, and `0011` (and the exact PG 18 delta patches to apply to domain migrations `0002`–`0007`: `DEFAULT uuidv7()`, `VIRTUAL`/`STORED` generated columns, skip-scan index consolidation, `ON DELETE SET NULL (<col>)`, and all 8 audit fixes).
2. PgBouncer-safe tenant context middleware (`withWorkspaceContext`, `withStorefrontContext`, `withPublicOrderContext`, `withWorkerContext`) demonstrating single-round-trip `set_config(..., true)`, live `merchant_members` RBAC check, and zero-lag revocation.
3. Reference PostgreSQL 18 service query snippets using `RETURNING old.*, new.*` for `adjustStockAtomic`, `postLedgerEntry`, and `finalizeOrderInvoice`.
4. Production PostgreSQL 18 `postgresql.conf` baseline tuned for a low-cost Linux container (`io_method`, shared buffers, WAL, lock logging, and PgBouncer transaction-pooling flags).
5.