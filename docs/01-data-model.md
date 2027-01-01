# Data model and entities

> **In plain words:** the database is a set of linked notebooks. One notebook
> says who the people are, one says which shop they belong to, one lists the
> items, one is the Khata, one is the order book, and one is the money diary.
> Every page in the shop notebooks is stamped with the shop's id, so one shop
> can never read another shop's pages.

## Ground rules

- **PostgreSQL 19**, schema `public`, helper functions in schema `app`.
- Every business row carries a `merchant_id` (the tenant). The API never runs
  as a superuser; Row-Level Security (RLS) decides which rows a request can see.
- **30 tenant tables have RLS forced**, including for their owner. The API's
  three roles (`app_runtime`, `app_worker`, `app_admin`) get only the
  permissions they need.
- Money is **integer paise** (`bigint`), never floating point.
- Ids are **UUIDv7** (`uuidv7()` in PG 18): random-looking but time-ordered, so
  indexes stay fast.
- History is append-only: Khata entries, stock movements and finalized invoices
  are protected by database triggers, not just by application code.

## How to read the diagrams

```mermaid
erDiagram
    PARENT ||--o{ CHILD : "has many"
```

- `||--o{` means **one parent, zero-or-many children**.
- `||--||` means **exactly one each way**.
- `|o--o{` means **optional parent, many children**.
- `PK` = primary key, `FK` = foreign key, `UK` = unique key.

---

## 1. People and sessions

```mermaid
erDiagram
    USERS ||--o{ USER_IDENTITIES : "signs in with"
    USERS ||--o{ USER_SESSIONS : "has devices"
    USERS ||--o{ PUSH_SUBSCRIPTIONS : "gets notifications"

    USERS {
        uuid id PK
        text full_name
        text primary_email UK
        text primary_phone
        timestamptz email_verified_at
        bool is_platform_admin
    }
    USER_IDENTITIES {
        uuid id PK
        uuid user_id FK
        text provider "email_password or google"
        text provider_uid
        text credential_hash "Argon2 hash"
    }
    USER_SESSIONS {
        uuid id PK
        uuid user_id FK
        text refresh_token_hash
        timestamptz expires_at
        timestamptz revoked_at
    }
    PUSH_SUBSCRIPTIONS {
        uuid id PK
        uuid user_id FK
        text endpoint
        int failure_count
    }
```

| Table | Holds |
|---|---|
| `users` | One row per human account (owner, manager, staff, admin). |
| `user_identities` | How that person signs in: email+password or Google. Passwords live here as Argon2 hashes. |
| `user_sessions` | One row per signed-in device; refresh tokens rotate and can be revoked. |
| `push_subscriptions` | Browser push endpoints for reminders. Dead endpoints are auto-pruned. |

---

## 2. Shops, team and plan

```mermaid
erDiagram
    MERCHANTS ||--o{ MERCHANT_MEMBERS : "employs"
    MERCHANTS ||--|| MERCHANT_STOREFRONTS : "has page"
    MERCHANTS ||--|| MERCHANT_FINANCE_PROFILES : "has money settings"
    MERCHANTS ||--|| MERCHANT_SUBSCRIPTIONS : "has plan"
    MERCHANTS ||--o{ MERCHANT_INVITES : "invites"
    MERCHANTS ||--o{ MERCHANT_SLUG_HISTORY : "keeps old links"
    USERS ||--o{ MERCHANT_MEMBERS : "works at"
    BILLING_PLANS |o--o{ MERCHANT_SUBSCRIPTIONS : "chosen plan"

    MERCHANTS {
        uuid id PK
        text slug UK
        text display_name
        text status
        text timezone
        jsonb feature_flags
        uuid referred_by_merchant_id FK
    }
    MERCHANT_MEMBERS {
        uuid id PK
        uuid merchant_id FK
        uuid user_id FK
        text role "owner, manager, staff"
        bool is_active
    }
    MERCHANT_STOREFRONTS {
        uuid merchant_id PK "also FK"
        bool is_live "shop open/closed; closed stops new orders"
        text whatsapp_number
        jsonb weekly_hours
        jsonb order_notes
    }
    MERCHANT_FINANCE_PROFILES {
        uuid merchant_id PK "also FK"
        text upi_id
        bool gst_enabled
        text gstin
        text state_code
        int next_invoice_seq
    }
    MERCHANT_SUBSCRIPTIONS {
        uuid merchant_id PK "also FK"
        text plan_code FK
        text status
        timestamptz trial_ends_at
        timestamptz current_period_end
        jsonb plan_limits
    }
    MERCHANT_INVITES {
        uuid id PK
        uuid merchant_id FK
        text token_hash UK
        text role
        text restricted_email
        text status
    }
    MERCHANT_SLUG_HISTORY {
        text slug PK
        uuid merchant_id FK
    }
```

| Table | Holds |
|---|---|
| `merchants` | The shop itself: name, public link (`slug`), timezone, feature flags. Feature flags (`stock`, `slots`, `khata`, `products`, `services`, `plans`, `customer_address`, `customer_gst`, …) turn optional product surfaces on and off. Onboarding writes them explicitly: `products`/`services`/`customer_address` default on, while the opt-in capabilities (`slots`, `plans`, `customer_gst`) default off. `plans` (subscriptions) is orthogonal to fulfilment — products-only shops (a dairy's weekly milk) can enable it without services; `slots` (appointments) requires `services`. |
| `merchant_members` | Who works here and with which role. A shop always keeps at least one active owner (DB trigger). |
| `merchant_storefronts` | The public page: live/closed, WhatsApp number, address, opening hours, notes, links. |
| `merchant_finance_profiles` | UPI id, GST details and the invoice/order counters. |
| `merchant_subscriptions` | Trial or paid plan, period dates, extra seats, admin overrides. |
| `merchant_invites` | One-time team invites. Only the SHA-256 hash of the token is stored. |
| `merchant_slug_history` | Old shop links, kept forever so old QR codes and WhatsApp messages still redirect. |

> **Why a separate storefront table?** The shop's public face changes often
> (hours, tagline, address) while the merchant row is the stable tenant anchor.
> Keeping them apart keeps RLS policies and updates simple.

---

## 3. Catalog and scheduling

```mermaid
erDiagram
    MERCHANTS ||--o{ CATALOG_CATEGORIES : "groups items"
    MERCHANTS ||--o{ CATALOG_ITEMS : "sells"
    CATALOG_CATEGORIES |o--o{ CATALOG_ITEMS : "classifies"
    CATALOG_ITEMS ||--o{ CATALOG_ITEM_VARIANTS : "has options"
    CATALOG_ITEMS ||--o{ CATALOG_ITEM_MEDIA : "has photos"
    CATALOG_ITEMS ||--o{ CATALOG_ITEM_MODIFIER_GROUPS : "offers add-ons"
    CATALOG_MODIFIER_GROUPS ||--o{ CATALOG_ITEM_MODIFIER_GROUPS : "attached to"
    CATALOG_MODIFIER_GROUPS ||--o{ CATALOG_MODIFIER_OPTIONS : "contains"
    CATALOG_ITEMS ||--o{ CATALOG_STOCK_MOVEMENTS : "stock history"
    MERCHANTS ||--o{ MERCHANT_BLOCKED_TIMES : "closes for a while"

    CATALOG_ITEMS {
        uuid id PK
        uuid merchant_id FK
        uuid category_id FK
        text slug
        text name
        text visibility "public, internal, archived"
        bigint base_price_paise
        bigint cost_price_paise
        bool track_stock
        int stock_qty
        text scheduling_mode
        int duration_mins
        int tax_rate_bps
    }
    CATALOG_ITEM_VARIANTS {
        uuid id PK
        uuid item_id FK
        text option1
        bigint price_paise
        bigint cost_price_paise
        int stock_qty
    }
    CATALOG_ITEM_MEDIA {
        uuid id PK
        uuid item_id FK
        text media_key
        int sort_order
    }
    CATALOG_STOCK_MOVEMENTS {
        uuid id PK
        uuid item_id FK
        uuid variant_id FK
        int delta_qty
        int balance_after
        text reason
    }
```

| Table | Holds |
|---|---|
| `catalog_categories` | Two-level menu ("Bakery" → "Cakes"). Empty categories auto-hide on the public page. |
| `catalog_items` | Everything a shop sells or offers: physical goods, services, digital files, custom work. |
| `catalog_item_variants` | Sizes/weights/flavours with their own price and stock. When any variant is active, an order line must choose one. |
| `catalog_item_media` | Photos stored in R2; the database keeps only the object key. |
| `catalog_modifier_groups` / `catalog_modifier_options` | Reusable add-ons ("Extra cheese +₹30"). Each option can carry its own HSN/GST slab and stock. |
| `catalog_item_modifier_groups` | Which add-on groups belong to which item. |
| `catalog_stock_movements` | An append-only stock diary: every +/− change with the balance afterwards. |
| `merchant_blocked_times` | Holidays, breaks and one-off closures used by the slot generator. |

---

## 4. Customers and Khata

```mermaid
erDiagram
    MERCHANTS ||--o{ CUSTOMERS : "keeps"
    CUSTOMERS ||--o{ CUSTOMER_LEDGER_ENTRIES : "owes or paid"
    ORDERS |o--o{ CUSTOMER_LEDGER_ENTRIES : "bill linked"

    CUSTOMERS {
        uuid id PK
        uuid merchant_id FK
        text name
        text phone
        text address_line1
        text locality
        text city
        text state
        text country "default India"
        text pincode
        bigint balance_paise "positive = due, negative = advance"
        bool is_blocked
        uuid merged_into_customer_id FK
    }
    CUSTOMER_LEDGER_ENTRIES {
        uuid id PK
        uuid merchant_id FK
        uuid customer_id FK
        text entry_type "you_gave, you_got, order_charge..."
        bigint signed_amount_paise
        bigint balance_after_paise
        uuid reference_order_id FK
        uuid reversal_of_entry_id FK
        uuid voided_by_entry_id FK
        uuid merge_counterpart_entry_id FK
    }
```

| Table | Holds |
|---|---|
| `customers` | One person/business per shop. Phone is normalized to E.164 and unique per shop. `balance_paise > 0` = they owe you; `< 0` = advance held. Structured address parts (line 1/2, locality, city, state, country, pincode) live next to the legacy composed `address`. |
| `customer_ledger_entries` | The Khata book. Each row is a signed amount plus the balance right after it. |

**Addresses are optional per business.** Onboarding asks whether the merchant
stores customer addresses. When `merchants.feature_flags.customer_address` is
`false`, address fields are hidden on customer forms and at storefront checkout,
and the customers API drops address values on write. Merchants can flip it in
Settings → Customers.

**Customer GST is optional per business.** Onboarding asks whether the shop
does B2B billing (default off). When `merchants.feature_flags.customer_gst`
is not `true` (the shop does no B2B billing), the GST bundle — GSTIN, state
code, legal name and company name —
is hidden on customer forms and dropped on write by the customers API, and
new orders do not snapshot buyer GST/address fields the shop opted out of.
Values already stored are kept (hidden), never cleared, so turning the flag
back on restores them. The buyer's registered name lives in
`customers.legal_name` (copied to `orders.buyer_legal_name` at placement),
mirroring the seller's `legal_name`: a tax invoice carries the legal name,
not the contact name.

**Appointments cannot be switched off under live slot items.** Turning
services or appointments off in Settings is rejected (naming the items)
while active `exact_slot` items exist; with none, `slots` prunes to false.
Slot items also cannot be created, edited into slots, or unarchived while
appointments are off — each rejection names the Settings fix.

**Why the ledger is special:** entries are immutable. Fixing a mistake
inserts a mirror reversal that points back at the original
(`reversal_of_entry_id`), and the original is marked `voided_by_entry_id`.
Merging two customer profiles writes a paired transfer on each side
(`merge_counterpart_entry_id`). The database triggers reject edits and deletes,
so the running balance can always be rebuilt and audited.

---

## 5. Orders, bookings, payments and recurring bills

```mermaid
erDiagram
    MERCHANTS ||--o{ ORDERS : "receives"
    CUSTOMERS |o--o{ ORDERS : "places"
    ORDERS ||--|{ ORDER_ITEMS : "contains"
    CATALOG_ITEMS |o--o{ ORDER_ITEMS : "snapshot of"
    ORDERS ||--o{ ORDER_BOOKINGS : "scheduled at"
    ORDERS ||--o{ ORDER_PAYMENTS : "paid by"
    CUSTOMERS |o--o{ RECURRING_PLANS : "monthly bill"
    CATALOG_ITEMS |o--o{ RECURRING_PLANS : "for"
    ORDERS |o--o{ RECURRING_PLANS : "renews into"
    ORDER_PAYMENTS |o--o| CUSTOMER_LEDGER_ENTRIES : "posts"

    ORDERS {
        uuid id PK
        uuid merchant_id FK
        text order_number
        text public_token UK
        text source "storefront, workspace, recurring"
        uuid customer_id FK
        text order_status
        text payment_status
        bigint subtotal_paise
        bigint total_tax_paise
        bigint grand_total_paise
        bigint paid_paise
        bigint balance_due_paise
        text invoice_number
        jsonb invoice_snapshot
    }
    ORDER_ITEMS {
        uuid id PK
        uuid order_id FK
        uuid catalog_item_id FK
        text name "frozen at sale time"
        numeric qty
        bigint unit_price_paise
        bigint cost_price_paise
        int tax_rate_bps
        bigint line_total_paise
        jsonb digital_delivery_snapshot
    }
    ORDER_BOOKINGS {
        uuid id PK
        uuid order_id FK
        uuid catalog_item_id FK
        timestamptz starts_at
        timestamptz ends_at
        text booking_status
    }
    ORDER_PAYMENTS {
        uuid id PK
        uuid order_id FK
        bigint amount_paise
        text payment_mode
        text status "claimed, verified, rejected, voided"
        uuid ledger_entry_id FK
    }
    RECURRING_PLANS {
        uuid id PK
        uuid customer_id FK
        uuid catalog_item_id FK
        text billing_cycle
        date next_due_date
        text status
    }
```

| Table | Holds |
|---|---|
| `orders` | The bill header: who bought, status, all totals, payment status, invoice number + frozen snapshot. |
| `order_items` | A **snapshot** of what was sold: the item's name and price copied at sale time, so later catalog edits never rewrite history. Includes the HSN/rate split (`tax_breakdown`) when add-ons use another GST slab. |
| `order_bookings` | Exact time slots (with a `tstzrange` used for overlap checks). |
| `order_payments` | Every payment attempt: customer claims, merchant-recorded cash, verified/rejected/voided. |
| `recurring_plans` | "Give this customer 2 tiffins every month" - a plan that can generate the next order in one tap. |

**Status vocabulary**

```mermaid
stateDiagram-v2
    [*] --> requested: storefront request or counter bill
    requested --> accepted: merchant accepts
    requested --> cancelled: merchant cancels
    accepted --> completed: merchant completes
    accepted --> cancelled: merchant cancels
    completed --> accepted: merchant reopens
    completed --> [*]
    cancelled --> requested: merchant restores
    cancelled --> accepted: merchant restores
    cancelled --> [*]
```

Cancelling an invoiced order can optionally issue its credit note in the same
transaction (`cancel_invoice`, default true for direct API callers). If the
invoice is left uncredited, the cancelled order can still be restored; once a
credit note exists, restore is blocked to preserve the invoice audit trail.

`payment_status` is recomputed from verified payments:
`unpaid → partial → paid → overpaid`.

---

## 6. Money diary and tasks

```mermaid
erDiagram
    MERCHANTS ||--o{ MONEY_CATEGORIES : "defines"
    MONEY_CATEGORIES |o--o{ MONEY_ENTRIES : "classifies"
    ORDERS |o--o{ MONEY_ENTRIES : "expense for"
    CUSTOMERS |o--o{ MONEY_ENTRIES : "expense for"
    MERCHANTS ||--o{ TASKS : "tracks"
    CUSTOMERS |o--o{ TASKS : "about"
    ORDERS |o--o{ TASKS : "about"
    USERS |o--o{ TASKS : "assigned to"

    MONEY_ENTRIES {
        uuid id PK
        uuid merchant_id FK
        uuid category_id FK
        uuid order_id FK "optional, any money entry"
        uuid customer_id FK "optional, any money entry"
        text entry_type "expense or other_income"
        bigint amount_paise
        text payment_mode
        text status "active or voided"
        timestamptz occurred_at
    }
    TASKS {
        uuid id PK
        uuid merchant_id FK
        text title
        text status
        date due_date
        text repeat_cycle
        uuid repeat_series_id
        uuid assigned_to_user_id FK
    }
```

| Table | Holds |
|---|---|
| `money_categories` | Expense/income buckets. Every shop starts with four (Stock, Rent, Staff, Other Expense); owners add, hide or delete more. |
| `money_entries` | Expenses (`expense`) and Payment Received (`other_income`). Both can link to an order and/or a customer (save `order_id` / `customer_id`, shown on the order for reconciliation); links never change cashflow or profit totals. Voiding keeps the row (soft delete) with a reason. |
| `tasks` | Simple reminders. Completing a repeating task creates the next occurrence, keeping the series id. |

---

## 7. Plans, platform billing and operations

```mermaid
erDiagram
    MERCHANTS ||--o{ BILLING_PAYMENTS : "pays"
    MERCHANTS ||--o{ BILLING_WEBHOOK_EVENTS : "payment events"
    MERCHANTS ||--o{ REFERRAL_REWARDS : "refers"
    MERCHANTS ||--|| MERCHANT_USAGE_SNAPSHOTS : "usage rollup"
    USERS ||--o{ ADMIN_AUDIT_LOG : "acted"
    MERCHANTS |o--o{ ADMIN_AUDIT_LOG : "target of"
    BILLING_PLANS |o--o{ MERCHANT_SUBSCRIPTIONS : "offered as"

    BILLING_PLANS {
        text plan_code PK
        text billing_interval PK
        text display_name
        bigint base_price_paise
        int included_seats
        jsonb default_limits
    }
    BILLING_PAYMENTS {
        uuid id PK
        uuid merchant_id FK
        text payment_purpose
        text status
        bigint gross_amount_paise
        bigint taxable_amount_paise
        bigint cgst_paise
        bigint sgst_paise
        bigint igst_paise
        text platform_invoice_number
        text razorpay_order_id
        text razorpay_payment_id
    }
    BILLING_WEBHOOK_EVENTS {
        uuid id PK
        text provider_event_id UK
        text event_type
        uuid merchant_id FK
        text processing_status
        jsonb payload
    }
    ADMIN_AUDIT_LOG {
        uuid id PK
        uuid actor_user_id FK
        text action
        uuid target_merchant_id FK
        jsonb details
    }
```

| Table | Holds |
|---|---|
| `billing_plans` | The plan catalog (trial, Micro Free, Base quarterly/yearly, seat and storage add-ons) by interval. |
| `billing_payments` | One row per MyStore subscription payment, including the GST breakup and platform invoice number. |
| `billing_webhook_events` | Every Razorpay webhook, deduplicated by event id, with its processing status. |
| `platform_invoice_sequences` | Gap-free platform invoice numbers per financial year. |
| `merchant_usage_snapshots` | Fast counters for admin lists (orders, GMV, items, quarterly caps). |
| `admin_audit_log` | Who did what in the founder admin, and to which shop. |
| `api_idempotency_keys` | Stored responses for retried `Idempotency-Key` requests (bookkeeping, not tenant data). |

---

## The invariants the database itself enforces

| Rule | Where |
|---|---|
| A shop can never lose its last active owner | `prevent_last_owner_loss` trigger |
| Khata entries cannot be edited or deleted | Append-only trigger on `customer_ledger_entries` |
| A finalized invoice is frozen | Trigger blocks updates to `orders` / `order_items` after `invoice_number` |
| Stock changes always leave a movement row | Service + `catalog_stock_movements` append-only ledger |
| Categories are at most 2 levels deep | Trigger on `catalog_categories` |
| A merchant can only be in one plan row | `merchant_subscriptions.merchant_id` primary key |
| Cross-shop foreign keys are impossible | Composite FKs on `(merchant_id, id)` throughout |
| Tenants are isolated even from bugs | `FORCE ROW LEVEL SECURITY` + session GUC policies |
| Plan prices keep exact paise | `bigint` columns and CHECK constraints |

> **Tip for newcomers:** when a bug says "row not found" but you can see the row
> in psql, it is almost always RLS. The request is missing the right
> `merchant_id`/`user_id` context, or the row belongs to another tenant.
