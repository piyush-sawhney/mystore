# Specification: Unified Catalog, Variants, Modifiers, Stock & Scheduling Data Model (Generic Merchant SaaS)

## 1. Product & Architectural Context
Design and implement the PostgreSQL database schema, constraints, indexes, triggers, and service logic for the **Catalog & Scheduling** domain of a generic, low-cost, desktop + mobile PWA SaaS (India-first: UPI, WhatsApp `wa.me` workflows, optional GST, request-first ordering).

This domain extends the existing **User & Merchant** schema (`users`, `merchants`, `merchant_storefronts`, `merchant_finance_profiles`, `merchant_subscriptions`). Every table is strictly multi-tenant and scoped by `merchant_id`.

The catalog must work naturally for **any business type**—retail shops, apparel/footwear, home bakers, freelancers, salons, tutors, rentals, repair technicians, and wholesale sellers—without industry-specific tables or ERP bloat.

## 2. Core Design Principles
- **4-Axis Unified Offering:** Do NOT create separate tables for products, services, digital goods, or subscriptions. Every offering lives in `catalog_items` defined by four independent axes: `item_type`, `pricing_mode`, `billing_cycle`, and `scheduling_mode`.
- **Two-Layer Universal Pricing:** Separate mutually exclusive **Variants** (exact price, own stock/photo/overrides, up to 3 axes) from additive **Modifiers / Add-ons** (reusable option groups with `price_delta_paise` stacked on top of any variant).
- **Money in Integer Minor Units:** Store all monetary amounts in `BIGINT` paise (e.g., `₹499.50` = `49950`) and tax rates in integer basis points (`18%` = `1800`).
- **Zero-Cost Media & Text-Only Categories:** Categories are strictly text-only (₹0 storage). Item photos live in a single shared gallery per item (`catalog_item_media`) storing relative WebP `media_key` values; variants point to gallery rows via `media_id` with zero duplicate uploads.
- **Request-First Availability (Never Hard-Block):** Stock counters and manual out-of-stock flags display badges (`Low Stock` / `Out of Stock`) on the storefront but never disable customer requests. To stop requests, merchants flip `visibility` to `'internal'` or `'archived'`.
- **Compute Slots On-The-Fly (No Pre-Generated Slot Tables):** Never materialize empty slot rows. Compute availability dynamically from `custom_hours ?? merchant_storefronts.weekly_hours` minus `merchant_blocked_times` minus active bookings (`requested` + `confirmed` soft-hold).
- **Public/Private Data Firewall:** Strictly strip `cost_price_paise`, `digital_delivery_url`, `digital_file_key`, `digital_instructions`, internal/archived items, and empty/inactive categories from all public storefront DTOs.
- **Cross-Tenant Integrity:** Enforce tenant isolation via `merchant_id` on every table and composite foreign keys `(merchant_id, <parent_id>)` where cross-table links occur within a tenant.
- **IDs & Timestamps:** Use `UUID` primary keys (UUIDv7 preferred) and `TIMESTAMPTZ` (`created_at`, `updated_at`) across all tables.

---

## 3. Core Entities & Schema Requirements

### A. Categories (2-Level Text-Only Hierarchy)

1. **`catalog_categories`**
   - `id` (UUID, PK)
   - `merchant_id` (UUID, FK -> `merchants.id` ON DELETE CASCADE, NOT NULL)
   - `parent_id` (UUID, NULLABLE — self-FK `(merchant_id, parent_id)` -> `catalog_categories(merchant_id, id)` ON DELETE SET NULL)
   - `name` (VARCHAR(80), NOT NULL)
   - `slug` (VARCHAR(100), NOT NULL — lowercase URL-safe slug for deep-linking `?cat=<slug>`)
   - `description` (VARCHAR(160), NULLABLE — optional 1-line subtitle under section header)
   - `sort_order` (INTEGER, NOT NULL, DEFAULT `0`)
   - `is_active` (BOOLEAN, NOT NULL, DEFAULT `true` — setting a root category `false` hides the root, its children, and their items publicly)
   - `created_at`, `updated_at`
   - *Constraints:*
     - `UNIQUE (merchant_id, id)` (for composite tenant-safe FKs).
     - `UNIQUE (merchant_id, slug)` (auto-prefix with parent slug on collision, e.g., `men-shirts`, `women-shirts`).
     - `UNIQUE NULLS NOT DISTINCT (merchant_id, parent_id, lower(name))` (allows duplicate subcategory names under different parents, blocks duplicates under the same parent).
     - `CHECK (parent_id IS DISTINCT FROM id)`.
     - **Max 2-Level Depth Invariant (DB Trigger):** A category with `parent_id IS NOT NULL` must reference a parent whose own `parent_id IS NULL`. A category that already has children cannot be assigned a `parent_id`.
   - *Pure Grouping Rule:* No images, icons, visibility timings, or tax defaults on categories.

---

### B. Unified Catalog Items & Shared Media Pool

2. **`catalog_items`**
   - `id` (UUID, PK)
   - `merchant_id` (UUID, FK -> `merchants.id` ON DELETE CASCADE, NOT NULL)
   - `category_id` (UUID, NULLABLE — composite FK `(merchant_id, category_id)` -> `catalog_categories(merchant_id, id)` ON DELETE SET NULL; may point to either a root category OR a subcategory)
   - `slug` (VARCHAR(120), NOT NULL — auto-generated URL-safe slug for direct sharing at `app.in/<merchant-slug>/i/<item-slug>`, decoupled from category)
   - `name` (VARCHAR(140), NOT NULL)
   - `description` (TEXT, NULLABLE)
   - `highlights` (JSONB, NOT NULL, DEFAULT `'[]'` — up to 8 `{ "label": string, "value": string }` spec/detail pairs)
   - `customer_note_prompt` (VARCHAR(160), NULLABLE — optional per-item intake prompt e.g. `"Cake flavor & message"`)
   - `tags` (TEXT[], NOT NULL, DEFAULT `'{}'` — up to 8 lowercase normalized filter/search tags; GIN-indexed)
   - `visibility` (TEXT, NOT NULL, DEFAULT `'public'` — enum/check: `'public'`, `'internal'`, `'archived'`)
   - `is_featured` (BOOLEAN, NOT NULL, DEFAULT `false` — surfaces item in top "Featured" strip without duplicating category assignment)
   - `sort_order` (INTEGER, NOT NULL, DEFAULT `0`)

   - **4 Core Axes:**
     - `item_type` (TEXT, NOT NULL, DEFAULT `'physical'` — enum/check: `'physical'`, `'service'`, `'digital'`, `'custom'`)
     - `pricing_mode` (TEXT, NOT NULL, DEFAULT `'fixed'` — enum/check: `'fixed'`, `'starting_from'`, `'on_request'`)
     - `billing_cycle` (TEXT, NOT NULL, DEFAULT `'one_time'` — enum/check: `'one_time'`, `'daily'`, `'weekly'`, `'monthly'`, `'quarterly'`, `'yearly'`)
     - `scheduling_mode` (TEXT, NOT NULL, DEFAULT `'none'` — enum/check: `'none'`, `'preferred_time'`, `'exact_slot'`, `'fixed_schedule'`, `'date_range'`)

   - **Pricing, Units & Quantities:**
     - `base_price_paise` (BIGINT, NULLABLE — `CHECK (base_price_paise >= 0)`; must be non-null when `pricing_mode IN ('fixed', 'starting_from')`; acts as default/display price if variants exist)
     - `compare_at_price_paise` (BIGINT, NULLABLE — optional MRP strike-through, `CHECK (compare_at_price_paise >= 0)`)
     - `cost_price_paise` (BIGINT, NULLABLE — **STRICTLY PRIVATE** internal purchase/cost price for margin tracking, `CHECK (cost_price_paise >= 0)`)
     - `unit_label` (VARCHAR(40), NULLABLE — free-text e.g. `"per piece"`, `"per kg"`, `"per hour"`, `"per day"`)
     - `min_order_qty` (NUMERIC(10,2), NOT NULL, DEFAULT `1`, `CHECK (min_order_qty > 0)`)
     - `max_order_qty` (NUMERIC(10,2), NULLABLE, `CHECK (max_order_qty IS NULL OR max_order_qty >= min_order_qty)`)
     - `qty_step` (NUMERIC(10,2), NOT NULL, DEFAULT `1`, `CHECK (qty_step > 0)`)

   - **Availability, Stock & Fulfillment Override:**
     - `track_stock` (BOOLEAN, NOT NULL, DEFAULT `false` — applicable when `item_type = 'physical'`)
     - `stock_qty` (INTEGER, NULLABLE — used when `track_stock = true` AND item has NO variants)
     - `low_stock_threshold` (INTEGER, NULLABLE, `CHECK (low_stock_threshold >= 0)`)
     - `is_out_of_stock` (BOOLEAN, NOT NULL, DEFAULT `false` — manual 1-tap badge switch)
     - `fulfillment_modes` (TEXT[], NULLABLE — when NULL, inherits `merchant_storefronts.fulfillment_modes`; allowed elements: `'at_my_place'`, `'at_your_place'`, `'online_remote'`)

   - **Scheduling, Capacity & Booking Window:**
     - `duration_mins` (INTEGER, NULLABLE — required when `scheduling_mode = 'exact_slot'`, `CHECK (duration_mins > 0)`)
     - `buffer_mins` (INTEGER, NOT NULL, DEFAULT `0`, `CHECK (buffer_mins >= 0)`)
     - `max_bookings_per_slot` (INTEGER, NOT NULL, DEFAULT `1`, `CHECK (max_bookings_per_slot >= 1)`)
     - `schedule_label` (VARCHAR(160), NULLABLE — display string for `fixed_schedule`, e.g., `"Mon, Wed, Fri • 5:00–6:00 PM"`)
     - `max_capacity` (INTEGER, NULLABLE — optional seat/batch cap for `fixed_schedule`, `CHECK (max_capacity >= 1)`)
     - `custom_hours` (JSONB, NULLABLE — optional per-item weekly hours override; inherits `merchant_storefronts.weekly_hours` when NULL)
     - `lead_time_mins` (INTEGER, NULLABLE — minimum advance notice in minutes, `CHECK (lead_time_mins >= 0)`)
     - `max_advance_days` (INTEGER, NULLABLE — maximum days ahead customer can pick, `CHECK (max_advance_days >= 1)`)

   - **Digital Delivery (₹0 External Link in v1, Extensible to Hosted Files):**
     - `digital_delivery_type` (TEXT, NULLABLE — enum/check: `'external_link'`, `'hosted_file'`)
     - `digital_delivery_url` (TEXT, NULLABLE — **STRICTLY PRIVATE** until order payment is confirmed)
     - `digital_file_key` (TEXT, NULLABLE — **STRICTLY PRIVATE** relative object storage key for future paid plans)
     - `digital_instructions` (TEXT, NULLABLE — **STRICTLY PRIVATE** post-payment delivery note)

   - **Optional GST Fields (Hidden in UI unless `merchants.feature_flags.gst = true`):**
     - `tax_rate_bps` (INTEGER, NULLABLE — basis points e.g. `500` = 5%, `1800` = 18%, `CHECK (tax_rate_bps BETWEEN 0 AND 10000)`)
     - `hsn_sac_code` (VARCHAR(16), NULLABLE)
     - `is_tax_inclusive` (BOOLEAN, NOT NULL, DEFAULT `true`)

   - **Variant Axis Definitions:**
     - `variant_options` (JSONB, NOT NULL, DEFAULT `'[]'` — array of 0 to 3 axes: `[{ "name": "Color", "values": ["Red", "Blue"] }, { "name": "Size", "values": ["S", "M", "L"] }]`)

   - `created_at`, `updated_at`
   - *Constraints:*
     - `UNIQUE (merchant_id, id)`
     - `UNIQUE (merchant_id, slug)`
     - `CHECK (scheduling_mode <> 'exact_slot' OR duration_mins IS NOT NULL)`

3. **`catalog_item_media`** (Shared Media Pool — zero duplicate photo storage)
   - `id` (UUID, PK)
   - `merchant_id` (UUID, NOT NULL)
   - `item_id` (UUID, NOT NULL — composite FK `(merchant_id, item_id)` -> `catalog_items(merchant_id, id)` ON DELETE CASCADE)
   - `media_key` (TEXT, NOT NULL — relative object storage key, client-compressed WebP)
   - `alt_text` (VARCHAR(160), NULLABLE)
   - `sort_order` (INTEGER, NOT NULL, DEFAULT `0` — lowest value is the primary item photo)
   - `created_at`
   - *Constraints:* `UNIQUE (merchant_id, item_id, id)` (ensures a variant can ONLY reference a photo belonging to its own parent item).

---

### C. Sellable Variants (Up to 3 Axes + 4 Nullable Overrides)

4. **`catalog_item_variants`**
   - `id` (UUID, PK)
   - `merchant_id` (UUID, NOT NULL)
   - `item_id` (UUID, NOT NULL — composite FK `(merchant_id, item_id)` -> `catalog_items(merchant_id, id)` ON DELETE CASCADE)
   - `option1` (VARCHAR(80), NOT NULL)
   - `option2` (VARCHAR(80), NULLABLE)
   - `option3` (VARCHAR(80), NULLABLE)
   - `label` (VARCHAR(260), NOT NULL — auto-generated display string e.g. `"Red / M"` or `"1 kg"`)
   - `price_paise` (BIGINT, NULLABLE — overrides `catalog_items.base_price_paise` when non-null, `CHECK (price_paise >= 0)`)
   - `compare_at_price_paise` (BIGINT, NULLABLE, `CHECK (compare_at_price_paise >= 0)`)
   - `cost_price_paise` (BIGINT, NULLABLE — **STRICTLY PRIVATE** override, `CHECK (cost_price_paise >= 0)`)
   - `duration_mins` (INTEGER, NULLABLE — overrides parent slot duration when non-null, `CHECK (duration_mins > 0)`)
   - `billing_cycle` (TEXT, NULLABLE — overrides parent billing cycle when non-null; same enum values as `catalog_items.billing_cycle`)
   - `tax_rate_bps` (INTEGER, NULLABLE — India GST slab override per selling price, `CHECK (tax_rate_bps BETWEEN 0 AND 10000)`)
   - `stock_qty` (INTEGER, NULLABLE — used when parent `track_stock = true`)
   - `low_stock_threshold` (INTEGER, NULLABLE, `CHECK (low_stock_threshold >= 0)`)
   - `is_out_of_stock` (BOOLEAN, NOT NULL, DEFAULT `false`)
   - `media_id` (UUID, NULLABLE — composite FK `(merchant_id, item_id, media_id)` -> `catalog_item_media(merchant_id, item_id, id)` ON DELETE SET NULL; falls back to item's primary photo when NULL)
   - `is_active` (BOOLEAN, NOT NULL, DEFAULT `true`)
   - `sort_order` (INTEGER, NOT NULL, DEFAULT `0`)
   - `created_at`, `updated_at`
   - *Constraints:*
     - `UNIQUE (merchant_id, id)`
     - `UNIQUE NULLS NOT DISTINCT (item_id, option1, option2, option3)` (requires PostgreSQL 15+)
     - `CHECK (option3 IS NULL OR option2 IS NOT NULL)` (no gaps in positional options).

---

### D. Reusable Add-ons / Modifiers (Additive Pricing Layer)

5. **`catalog_modifier_groups`**
   - `id` (UUID, PK)
   - `merchant_id` (UUID, FK -> `merchants.id` ON DELETE CASCADE, NOT NULL)
   - `name` (VARCHAR(80), NOT NULL — e.g. `"Cake Add-ons"`, `"Express Options"`)
   - `selection_type` (TEXT, NOT NULL, DEFAULT `'multiple'` — enum/check: `'single'`, `'multiple'`)
   - `is_required` (BOOLEAN, NOT NULL, DEFAULT `false`)
   - `min_select` (INTEGER, NOT NULL, DEFAULT `0`, `CHECK (min_select >= 0)`)
   - `max_select` (INTEGER, NULLABLE, `CHECK (max_select IS NULL OR max_select >= min_select)`)
   - `is_active` (BOOLEAN, NOT NULL, DEFAULT `true`)
   - `created_at`, `updated_at`
   - *Constraints:*
     - `UNIQUE (merchant_id, id)`
     - `CHECK (selection_type <> 'single' OR max_select = 1)`
     - `CHECK (NOT is_required OR min_select >= 1)`

6. **`catalog_modifier_options`**
   - `id` (UUID, PK)
   - `merchant_id` (UUID, NOT NULL)
   - `group_id` (UUID, NOT NULL — composite FK `(merchant_id, group_id)` -> `catalog_modifier_groups(merchant_id, id)` ON DELETE CASCADE)
   - `label` (VARCHAR(80), NOT NULL — e.g. `"Eggless"`, `"Express 24h"`)
   - `price_delta_paise` (BIGINT, NOT NULL, DEFAULT `0`, `CHECK (price_delta_paise >= 0)`)
   - `is_active` (BOOLEAN, NOT NULL, DEFAULT `true`)
   - `sort_order` (INTEGER, NOT NULL, DEFAULT `0`)
   - `created_at`, `updated_at`

7. **`catalog_item_modifier_groups`** (Many-to-Many Join)
   - `merchant_id` (UUID, NOT NULL)
   - `item_id` (UUID, NOT NULL — composite FK `(merchant_id, item_id)` -> `catalog_items(merchant_id, id)` ON DELETE CASCADE)
   - `group_id` (UUID, NOT NULL — composite FK `(merchant_id, group_id)` -> `catalog_modifier_groups(merchant_id, id)` ON DELETE CASCADE)
   - `sort_order` (INTEGER, NOT NULL, DEFAULT `0`)
   - *Primary Key:* `(item_id, group_id)`.

---

### E. Stock Audit Log & Scheduling Exceptions

8. **`catalog_stock_movements`** (Append-Only Inventory Ledger)
   - `id` (UUID, PK)
   - `merchant_id` (UUID, FK -> `merchants.id` ON DELETE CASCADE, NOT NULL)
   - `item_id` (UUID, NOT NULL — composite FK `(merchant_id, item_id)` -> `catalog_items(merchant_id, id)` ON DELETE CASCADE)
   - `variant_id` (UUID, NULLABLE — composite FK `(merchant_id, variant_id)` -> `catalog_item_variants(merchant_id, id)` ON DELETE CASCADE)
   - `delta_qty` (INTEGER, NOT NULL, `CHECK (delta_qty <> 0)`)
   - `balance_after` (INTEGER, NOT NULL)
   - `reason` (TEXT, NOT NULL — enum/check: `'initial_stock'`, `'restock'`, `'order_confirmed'`, `'order_canceled'`, `'manual_adjustment'`)
   - `reference_order_id` (UUID, NULLABLE — links to future `orders.id`)
   - `note` (VARCHAR(200), NULLABLE)
   - `created_by` (UUID, FK -> `users.id` ON DELETE SET NULL, NULLABLE)
   - `created_at` (TIMESTAMPTZ, NOT NULL, DEFAULT `now()`)
   - *Index:* `(merchant_id, item_id, variant_id, created_at DESC)`.

9. **`merchant_blocked_times`** (Holidays, Half-Days & Leave Windows)
   - `id` (UUID, PK)
   - `merchant_id` (UUID, FK -> `merchants.id` ON DELETE CASCADE, NOT NULL)
   - `starts_at` (TIMESTAMPTZ, NOT NULL)
   - `ends_at` (TIMESTAMPTZ, NOT NULL, `CHECK (ends_at > starts_at)`)
   - `reason` (VARCHAR(160), NULLABLE)
   - `created_by` (UUID, FK -> `users.id` ON DELETE SET NULL, NULLABLE)
   - `created_at` (TIMESTAMPTZ, NOT NULL, DEFAULT `now()`)
   - *Index:* `(merchant_id, starts_at, ends_at)`.

---

## 4. Key Workflows, Formulas & Invariants to Enforce

1. **Universal Price Calculation Formula:**
   - `effective_base = COALESCE(variant.price_paise, item.base_price_paise)`
   - `unit_price_paise = effective_base + SUM(selected_modifier_options.price_delta_paise)`
   - `effective_tax_rate_bps = COALESCE(variant.tax_rate_bps, item.tax_rate_bps)`
   - `effective_duration_mins = COALESCE(variant.duration_mins, item.duration_mins)`
   - `effective_billing_cycle = COALESCE(variant.billing_cycle, item.billing_cycle)`
2. **Plan & Complexity Guardrails:**
   - Max **3 option axes** in `variant_options`, max **100 variants** per item, max **8 highlights**, max **8 tags**.
   - Enforce `merchant_subscriptions.plan_limits` (`max_items`, `max_images_per_item`) inside the item/media creation service.
3. **Atomic Stock Adjustment Service:**
   - All stock updates (manual restocks, order confirmations, order cancellations) MUST lock the target `catalog_items` or `catalog_item_variants` row (`SELECT ... FOR UPDATE`), update `stock_qty`, and append a matching `catalog_stock_movements` row inside one DB transaction.
   - Note: `stock_qty` may go negative if a merchant confirms a request-first order before updating inventory (never hard-fail confirmation on zero stock; warn in UI instead).
4. **On-The-Fly `exact_slot` Availability & Soft-Hold:**
   - Given `(merchant_id, item_id, variant_id, date_range)` in `merchants.timezone`:
     1. Resolve working windows from `COALESCE(item.custom_hours, merchant_storefronts.weekly_hours)`.
     2. Clip to `[now() + lead_time_mins, now() + max_advance_days]` and exclude any `merchant_storefronts.away_until` window.
     3. Subtract overlapping `merchant_blocked_times`.
     4. Generate candidate slots using `effective_duration_mins` + `item.buffer_mins`.
     5. Count overlapping bookings with `status IN ('requested', 'confirmed')` (Soft-Hold prevents double-requesting the same slot); hide slots where count >= `item.max_bookings_per_slot`.
5. **Public Storefront Catalog DTO & Auto-Hide Rules:**
   - Return ONLY items where `visibility = 'public'` AND (if categorized) both the item's category and its parent category (if any) have `is_active = true`.
   - Auto-hide categories/subcategories that have zero `'public'` items.
   - Strip ALL private fields: `cost_price_paise` (item + variant), `digital_delivery_url`, `digital_file_key`, `digital_instructions`.
   - Compute a storefront-safe `availability_badge` (`'available' | 'low_stock' | 'out_of_stock'`) from `is_out_of_stock`, `track_stock`, `stock_qty`, and `low_stock_threshold` instead of leaking raw internal stock quantities unless configured.
   - Resolve `effective_fulfillment_modes = COALESCE(item.fulfillment_modes, merchant_storefronts.fulfillment_modes)`.

## 5. Deliverables Requested
Please generate:
1. Complete PostgreSQL DDL migration script (all 9 tables, composite tenant-safe FKs, CHECK constraints, unique indexes including `UNIQUE NULLS NOT DISTINCT`, GIN index on `tags`, `updated_at` triggers, and the 2-level category depth enforcement trigger).
2. Validation schemas (Zod or Pydantic) for `variant_options`, `highlights`, `tags`, `custom_hours`,. modifier selection rules, and item creation/update payloads.
3. Core transactional service functions:
   - `upsertItemWithVariantsAndModifiers` (enforcing plan limits, slug auto-generation, and variant option consistency).
   - `adjustStockAtomic` (row-locked stock update + append-only `catalog_stock_movements` entry).
   - `getAvailableSlots` (pure computation function accepting working hours, blocked times, lead time/advance window, and existing soft-held/confirmed bookings).
   - `getPublicStorefrontCatalog` (grouped 2-level category tree with auto-hidden empty categories, Featured strip, shared media resolution, and strict private-field stripping).
4. Public Storefront Item DTO vs. Private Merchant Workspace Item DTO.