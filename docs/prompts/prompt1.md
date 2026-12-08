# Specification: Multi-Tenant User & Merchant Data Model (Generic Merchant SaaS)

## 1. Product & Architectural Context
Design and implement the PostgreSQL database schema, constraints, indexes, and validation models for the **User & Merchant** domain of a generic, low-cost, desktop + mobile PWA SaaS (India-first: UPI, WhatsApp `wa.me` workflows, optional GST).

The app serves any type of business—retail shops, home bakers, freelancers, tutors, and service providers—via two surfaces sharing one database:
1. **Public Storefront** (`app.in/<slug>`): Zero-login customer experience.
2. **Merchant Workspace**: Authenticated internal workspace supporting solo owners and multi-user staff.

## 2. Core Design Principles
- **Decouple Human from Business:** A `User` is a human login; a `Merchant` is the tenant/business entity; `MerchantMember` links them (one user can belong to multiple merchants, and one merchant can have multiple staff).
- **₹0 Authentication Architecture:** Primary login is Google OAuth, with Email + Password as fallback and future support for Passkeys/Phone OTP. Phone/WhatsApp is a storefront contact field, NOT a mandatory login credential.
- **Hybrid Storage Pattern:**
  - Use strict relational columns and CHECK constraints for identity, tenant scoping, money, tax, and billing.
  - Use `JSONB` ONLY for fast-evolving UI toggles, external links, and weekly hours—never for money, tax, or foreign keys.
- **Public/Private Firewall:** Isolate public storefront fields into a dedicated 1:1 table so public storefront APIs never touch sensitive tax, internal settings, or subscription data.
- **Zero-Broken-Link Slugs:** Slugs are auto-generated at signup for frictionless onboarding and freely customizable later, backed by a slug history table so printed QR codes and old WhatsApp links `301` redirect instead of breaking or being hijacked.
- **Low-Cost Media & Limits:** Store relative object storage keys (`media_key`) instead of full URLs; support soft plan limits on subscriptions.
- **IDs & Timestamps:** Use `UUID` primary keys (UUIDv7 preferred) and `TIMESTAMPTZ` (`created_at`, `updated_at`) across all tables.

---

## 3. Core Entities & Schema Requirements

### A. Identity & Sessions (₹0 Auth)

1. **`users`**
   - `id` (UUID, PK)
   - `full_name` (TEXT, NOT NULL)
   - `primary_email` (TEXT, UNIQUE, NULLABLE — case-insensitive / stored lowercase)
   - `primary_phone` (TEXT, UNIQUE, NULLABLE — E.164 format)
   - `email_verified_at` (TIMESTAMPTZ, NULLABLE)
   - `phone_verified_at` (TIMESTAMPTZ, NULLABLE)
   - `status` (TEXT, NOT NULL, DEFAULT `'active'` — enum/check: `'active'`, `'suspended'`, `'deleted'`)
   - `created_at`, `updated_at`
   - *Constraint:* At least one of `primary_email` or `primary_phone` must be non-null.

2. **`user_identities`**
   - `id` (UUID, PK)
   - `user_id` (UUID, FK -> `users.id` ON DELETE CASCADE, NOT NULL)
   - `provider` (TEXT, NOT NULL — enum/check: `'google'`, `'email_password'`, `'passkey'`, `'phone_otp'`)
   - `provider_uid` (TEXT, NOT NULL — e.g., Google `sub`, normalized email, or passkey credential ID)
   - `credential_hash` (TEXT, NULLABLE — Argon2id hash for password or serialized public key for passkey)
   - `created_at`, `updated_at`
   - *Constraint:* `UNIQUE (provider, provider_uid)`.

3. **`user_sessions`** (Long-lived PWA sessions)
   - `id` (UUID, PK)
   - `user_id` (UUID, FK -> `users.id` ON DELETE CASCADE, NOT NULL)
   - `refresh_token_hash` (TEXT, UNIQUE, NOT NULL)
   - `device_label` (TEXT, NULLABLE — e.g., `"Chrome on Android"`)
   - `last_used_at` (TIMESTAMPTZ, NOT NULL)
   - `expires_at` (TIMESTAMPTZ, NOT NULL)
   - `revoked_at` (TIMESTAMPTZ, NULLABLE)
   - `created_at`

---

### B. Tenant Core, Slug Routing & Staff Membership

4. **`merchants`** (Core Tenant Anchor — every operational table FKs here)
   - `id` (UUID, PK)
   - `slug` (TEXT, UNIQUE, NOT NULL — lowercase ASCII alphanumeric + single hyphens, 3–50 chars, regex `^[a-z0-9]+(?:-[a-z0-9]+)*$`)
   - `slug_changed_at` (TIMESTAMPTZ, NULLABLE — tracks last customization for rate-limiting)
   - `display_name` (TEXT, NOT NULL — public brand/business name)
   - `status` (TEXT, NOT NULL, DEFAULT `'active'` — enum/check: `'active'`, `'paused'`, `'suspended'`)
   - `currency` (CHAR(3), NOT NULL, DEFAULT `'INR'`)
   - `timezone` (TEXT, NOT NULL, DEFAULT `'Asia/Kolkata'`)
   - `feature_flags` (JSONB, NOT NULL, DEFAULT `'{"stock": false, "slots": false, "khata": true, "expenses": false, "gst": false}'`)
   - `settings` (JSONB, NOT NULL, DEFAULT `'{}'` — lightweight UI/workspace preferences)
   - `created_at`, `updated_at`

5. **`merchant_slug_history`** (Permanent redirect & anti-hijack table)
   - `slug` (TEXT, PK — regex `^[a-z0-9]+(?:-[a-z0-9]+)*$`)
   - `merchant_id` (UUID, FK -> `merchants.id` ON DELETE CASCADE, NOT NULL)
   - `replaced_at` (TIMESTAMPTZ, NOT NULL, DEFAULT `now()`)
   - *Index:* Index on `merchant_id` for fast lookup/cleanup.
   - *Invariant:* A slug can exist in EITHER `merchants.slug` OR `merchant_slug_history.slug`, never both at the same time.

6. **`merchant_members`**
   - `id` (UUID, PK)
   - `merchant_id` (UUID, FK -> `merchants.id` ON DELETE CASCADE, NOT NULL)
   - `user_id` (UUID, FK -> `users.id` ON DELETE CASCADE, NOT NULL)
   - `role` (TEXT, NOT NULL — enum/check: `'owner'`, `'manager'`, `'staff'`)
   - `is_active` (BOOLEAN, NOT NULL, DEFAULT `true`)
   - `invited_by` (UUID, FK -> `users.id`, NULLABLE)
   - `joined_at` (TIMESTAMPTZ, NOT NULL, DEFAULT `now()`)
   - *Constraint:* `UNIQUE (merchant_id, user_id)`.
   - *Business Invariant:* Every active merchant must retain at least one active `'owner'`.

---

### C. Targeted 1:1 Merchant Profiles

7. **`merchant_storefronts`** (Public-Safe 1:1)
   - `merchant_id` (UUID, PK, FK -> `merchants.id` ON DELETE CASCADE)
   - `is_live` (BOOLEAN, NOT NULL, DEFAULT `true` — controls if storefront URL is publicly accessible)
   - `accepting_orders` (BOOLEAN, NOT NULL, DEFAULT `true` — false switches storefront to browse-only catalog mode)
   - `contact_name` (TEXT, NULLABLE — optional personal name shown as "by <Name>" for freelancers/consultants)
   - `tagline` (VARCHAR(160), NULLABLE — short bio)
   - `logo_key` (TEXT, NULLABLE — relative object storage key)
   - `pinned_notice` (VARCHAR(160), NULLABLE — 1-line announcement banner)
   - `whatsapp_number` (TEXT, NOT NULL — E.164 format used for `wa.me` links)
   - `whatsapp_verified_at` (TIMESTAMPTZ, NULLABLE)
   - `location_label` (TEXT, NULLABLE — public area/city e.g. "East Delhi" or "Online")
   - `full_address` (TEXT, NULLABLE — street address)
   - `maps_url` (TEXT, NULLABLE)
   - `show_full_address` (BOOLEAN, NOT NULL, DEFAULT `false` — privacy toggle for home businesses/freelancers)
   - `fulfillment_modes` (TEXT[], NOT NULL, DEFAULT `'{}'` — allowed values: `'at_my_place'`, `'at_your_place'`, `'online_remote'`)
   - `service_area` (VARCHAR(100), NULLABLE — e.g. "Within 5 km", "Pan-India")
   - `order_notes` (JSONB, NOT NULL, DEFAULT `'[]'` — array of up to 5 short "Good to Know" policy bullet strings)
   - `links` (JSONB, NOT NULL, DEFAULT `'[]'` — array of up to 5 `{ "label": string, "url": string }` external trust links)
   - `weekly_hours` (JSONB, NULLABLE — optional structured schedule; required only when `feature_flags.slots` is true)
   - `away_until` (TIMESTAMPTZ, NULLABLE — temporary closure/vacation end timestamp)
   - `away_note` (VARCHAR(160), NULLABLE — message shown during away mode)
   - `updated_at`

8. **`merchant_finance_profiles`** (Sensitive UPI, Legal & Tax 1:1)
   - `merchant_id` (UUID, PK, FK -> `merchants.id` ON DELETE CASCADE)
   - `upi_id` (TEXT, NULLABLE — e.g. `merchant@okaxis`)
   - `upi_payee_name` (TEXT, NULLABLE — defaults to `legal_name` or `display_name`)
   - `legal_name` (TEXT, NULLABLE — legal business/individual name for bills)
   - `billing_address` (TEXT, NULLABLE — printed on receipts/invoices, independent of public storefront address)
   - `gst_enabled` (BOOLEAN, NOT NULL, DEFAULT `false`)
   - `gstin` (CHAR(15), NULLABLE)
   - `state_code` (CHAR(2), NULLABLE — Indian GST state code for CGST/SGST vs IGST)
   - `invoice_prefix` (VARCHAR(16), NOT NULL, DEFAULT `'INV'`)
   - `next_invoice_seq` (INTEGER, NOT NULL, DEFAULT `1` — increment with row-level `FOR UPDATE` lock on invoice generation)
   - `updated_at`
   - *Constraint:* If `gst_enabled = true`, then `gstin` (valid 15-char Indian GSTIN format), `legal_name`, and `state_code` MUST be non-null.

9. **`merchant_subscriptions`** (System-Managed 1:1 — never directly writable by merchant profile endpoints)
   - `merchant_id` (UUID, PK, FK -> `merchants.id` ON DELETE CASCADE)
   - `plan_code` (TEXT, NOT NULL, DEFAULT `'free'` — e.g., `'free'`, `'pro'`, `'team'`)
   - `status` (TEXT, NOT NULL, DEFAULT `'trialing'` — enum/check: `'trialing'`, `'active'`, `'past_due'`, `'canceled'`, `'expired'`)
   - `trial_ends_at` (TIMESTAMPTZ, NULLABLE)
   - `current_period_start` (TIMESTAMPTZ, NULLABLE)
   - `current_period_end` (TIMESTAMPTZ, NULLABLE)
   - `provider` (TEXT, NULLABLE — e.g., `'razorpay'`, `'manual'`)
   - `provider_sub_id` (TEXT, UNIQUE, NULLABLE)
   - `plan_limits` (JSONB, NOT NULL — e.g., `{"max_staff": 1, "max_items": 50, "max_images_per_item": 2}`)
   - `created_at`, `updated_at`

---

## 4. Key Workflows & Invariants to Enforce
1. **Minimal 2-Input Onboarding:** After Google/Email auth, creating a merchant requires ONLY `display_name` and `whatsapp_number`. The backend atomically creates `merchants`, `merchant_members` (`role = 'owner'`), `merchant_storefronts`, `merchant_finance_profiles`, and `merchant_subscriptions` in a single DB transaction.
2. **Slug Auto-Generation & Reserved-Word Blocklist:**
   - Auto-generate initial `slug` from `display_name` (slugified, trimmed to 3–40 chars). If it hits a reserved word or exists in either `merchants.slug` or `merchant_slug_history.slug`, append a short numeric/alphanumeric suffix until unique.
   - Maintain a hardcoded reserved-word blocklist (e.g., `api`, `app`, `admin`, `login`, `signup`, `logout`, `dashboard`, `settings`, `o`, `order`, `orders`, `pay`, `billing`, `pricing`, `support`, `help`, `terms`, `privacy`, `static`, `assets`, `www`, `health`, `status`).
3. **Slug Customization & Redirect Resolution:**
   - Only `'owner'` can change `merchants.slug`. Enforce format, reserved-word check, and a reasonable rate limit (e.g., max 1 change per 24 hours / max 10 historical slugs per merchant).
   - Inside one transaction: verify `new_slug` is not in `merchants.slug` and not owned by *another* merchant in `merchant_slug_history`. If the merchant is reclaiming one of *their own* past slugs, delete `new_slug` from `merchant_slug_history`. Insert the previous `old_slug` into `merchant_slug_history`, then update `merchants.slug = new_slug` and `slug_changed_at = now()`.
   - On public `GET /:slug`: check `merchants.slug` first; if found (and `is_live = true`), return `200`. If not found, check `merchant_slug_history.slug`; if found (and target merchant is live), return `301` redirect to the merchant's current slug. Otherwise return `404`.
4. **Away Mode & Closed Hours Behavior:** Being outside `weekly_hours` or before `away_until` displays a warning banner on the storefront but still allows submitting order requests unless `accepting_orders = false`.
5. **Public Storefront DTO:** Public queries by `slug` must ONLY return `merchants.display_name`, `merchants.slug`, `merchants.currency`, `merchants.timezone`, `merchant_storefronts.*` (masking `full_address` and `maps_url` whenever `show_full_address = false`), and `upi_id`/`upi_payee_name` only when needed for order payment.

## 5. Deliverables Requested
Please generate:
1. Complete PostgreSQL DDL migration script (all tables, CHECK constraints, foreign keys, indexes, and `updated_at` triggers).
2. Validation schemas (e.g., Zod or Pydantic) for slug format + reserved words, `weekly_hours`, `links`, `order_notes`, `feature_flags`, and GSTIN validation.
3. Three transactional service functions:
   - `createMerchantOnOnboarding` (with automatic slug generation and collision fallback).
   - `updateMerchantSlug` (handling history insertion, self-reclaim, anti-hijack check, and rate limit).
   - `resolvePublicStorefrontBySlug` (returning `200` Public DTO, `301` redirect target, or `404`).
4. Public Storefront response DTO vs. Private Merchant Workspace response DTO.
5.