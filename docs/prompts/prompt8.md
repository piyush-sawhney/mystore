# Specification: Staff Invites, Token Lifecycle & 5-Domain RBAC Data Model (Generic Merchant SaaS)

## 1. Product & Architectural Context
Design and implement the PostgreSQL database schema, constraints, triggers, authorization middleware, DTO redaction rules, and transactional service logic for **Team Invitations & Role-Based Access Control (RBAC)** across a generic, low-cost, desktop + mobile PWA SaaS (India-first: WhatsApp `wa.me` workflows, ₹0 auth, free PWA Web Push).

This domain governs workspace access across all five operational modules:
1. **Merchant, Storefront, Finance & Team:** `users`, `merchants`, `merchant_slug_history`, `merchant_members`, `merchant_storefronts`, `merchant_finance_profiles`, `merchant_subscriptions`
2. **Catalog & Scheduling:** `catalog_categories`, `catalog_items`, `catalog_item_media`, `catalog_item_variants`, `catalog_modifier_*`, `catalog_stock_movements`, `merchant_blocked_times`
3. **Customers & Khata:** `customers`, `customer_ledger_entries`
4. **Orders, Bookings, Payments & Billing:** `orders`, `order_items`, `order_bookings`, `order_payments`, `recurring_plans`
5. **Money & Tasks:** `money_categories`, `money_entries`, `tasks`, `push_subscriptions`

## 2. Core Design Principles
- **₹0 WhatsApp-First Invites:** Invite links (`app.in/join/<raw_token>`) are shared directly via WhatsApp (`wa.me/?text=...`) or copied to clipboard—requiring zero transactional email (SMTP) or SMS OTP infrastructure.
- **Hashed, Single-Use, Time-Bounded Tokens:** Generate 256-bit cryptographically random URL-safe tokens, store ONLY `SHA-256(raw_token)` in PostgreSQL, return the raw token once on creation, expire links in 72 hours, and burn immediately on acceptance.
- **Zero-Leak Invite Preview:** Public preview (`GET /join/:token`) returns only the merchant's public display name, logo, assigned role, expiry, and a boolean `requires_email_match`—never exposing `restricted_email`, internal IDs, or owner contact details.
- **Forwarded-Link Safeguard:** Accepting an invite immediately sends a free PWA Web Push notification to all active `'owner'` members so accidentally forwarded WhatsApp links can be revoked in one tap. Inviting a co-`'owner'` strictly requires a verified `restricted_email` match.
- **Zero-Lag Revocation & Soft-Deactivation:** Never hard-delete `merchant_members` rows (historical audit FKs depend on them). Never authorize actions from long-lived JWT role claims—resolve `(role, is_active)` dynamically per request (DB lookup or short cache explicitly invalidated on role change/deactivation).
- **Strict Privilege Hierarchy (`owner > manager > staff`):** No user may edit their own role. A `'manager'` can never invite, modify, or deactivate an `'owner'` or another `'manager'`.
- **UPI, Tax & Financial Firewall:** Only `'owner'` can modify `merchants.slug`, `merchant_finance_profiles` (UPI ID, GSTIN, legal name), `merchant_subscriptions`, or `non_operating` money entries (Owner Drawings / Capital). Private `cost_price_paise` is strictly stripped from `'staff'` DTOs.
- **Static Permission Registry (No Custom RBAC Tables in v1):** Define permissions as a static typed code map (`ROLE_PERMISSIONS[role] -> Set<Permission>`), paired with database-level invariants (Last-Owner trigger, seat-cap lock).
- **IDs & Timestamps:** Use `UUID` primary keys (UUIDv7 preferred) and `TIMESTAMPTZ` across all tables.

---

## 3. Prerequisite Extensions & Core Schema

### A. Prerequisite Extensions to Existing Tables (Included in This Migration)

1. **`merchant_members` (Extensions):**
   - Add `deactivated_at` (`TIMESTAMPTZ`, NULLABLE)
   - Add `deactivated_by` (`UUID`, FK -> `users.id` ON DELETE SET NULL, NULLABLE)
   - Add `updated_at` (`TIMESTAMPTZ`, NOT NULL, DEFAULT `now()`)
   - Update `notification_prefs` default to include `"staff_joined": true` (for owner forwarded-link alerts).
   - *Constraints & Indexes:*
     - `CHECK ((is_active = false) = (deactivated_at IS NOT NULL))` (reactivating a previously removed member resets `is_active = true`, `deactivated_at = NULL`, `deactivated_by = NULL`, and updates `joined_at = now()`).
     - Partial index `(merchant_id, role) WHERE is_active = true` (fast seat-cap count, owner push lookup, and last-owner check).
     - **DB Trigger (`prevent_last_owner_loss` — `BEFORE UPDATE OR DELETE ON merchant_members`):**
       - When an `'owner'` row with `OLD.is_active = true` is being deleted, deactivated (`NEW.is_active = false`), or demoted (`NEW.role <> 'owner'`), acquire a row lock on the parent `merchants` row (`SELECT id FROM merchants WHERE id = OLD.merchant_id FOR UPDATE`) and verify at least one *other* row exists in `merchant_members` with `merchant_id = OLD.merchant_id AND id <> OLD.id AND role = 'owner' AND is_active = true`. If count is `0`, raise exception `LAST_OWNER_CANNOT_BE_REMOVED`.

---

### B. Staff Invite Tokens

2. **`merchant_invites`**
   - `id` (UUID, PK)
   - `merchant_id` (UUID, FK -> `merchants.id` ON DELETE CASCADE, NOT NULL)
   - `token_hash` (CHAR(64), UNIQUE, NOT NULL — lowercase hex `SHA-256` digest of the 256-bit random raw token)
   - `role` (TEXT, NOT NULL — enum/check: `'owner'`, `'manager'`, `'staff'`)
   - `invitee_label` (VARCHAR(80), NULLABLE — optional owner memo e.g. `"Ramesh — Counter"`)
   - `restricted_email` (TEXT, NULLABLE — stored lowercase trimmed; optional for `'staff'`/`'manager'`, **MANDATORY** for `'owner'` invites)
   - `status` (TEXT, NOT NULL, DEFAULT `'pending'` — enum/check: `'pending'`, `'accepted'`, `'revoked'`, `'expired'`)
   - `expires_at` (TIMESTAMPTZ, NOT NULL — default `now() + interval '72 hours'`)
   - `created_by` (UUID, FK -> `users.id` ON DELETE SET NULL, NULLABLE)
   - `accepted_by` (UUID, FK -> `users.id` ON DELETE SET NULL, NULLABLE)
   - `accepted_at` (TIMESTAMPTZ, NULLABLE)
   - `revoked_by` (UUID, FK -> `users.id` ON DELETE SET NULL, NULLABLE)
   - `revoked_at` (TIMESTAMPTZ, NULLABLE)
   - `created_at`, `updated_at`
   - *Constraints & Indexes:*
     - `CHECK (role <> 'owner' OR restricted_email IS NOT NULL)` (prevents unrestricted forwarded WhatsApp links from granting Owner privileges).
     - `CHECK (restricted_email IS NULL OR restricted_email = lower(btrim(restricted_email)))`
     - `CHECK ((status = 'accepted') = (accepted_at IS NOT NULL AND accepted_by IS NOT NULL))`
     - `CHECK ((status = 'revoked') = (revoked_at IS NOT NULL))`
     - `CHECK (expires_at > created_at)`
     - **Active Pending Invites Partial Index:** `(merchant_id, created_at DESC) WHERE status = 'pending'` (fast workspace list & max-5 pending cap check).
     - **Expiry Cleanup Partial Index:** `(expires_at ASC) WHERE status = 'pending'`.

---

## 4. Canonical 5-Domain Permission Registry & DTO Redaction Rules

Implement a single static typed registry mapping each role (`'owner'`, `'manager'`, `'staff'`) to explicit permission keys. Every workspace API endpoint MUST declare its required permission key(s) and enforce scope/DTO guards.

### Domain 1: Merchant, Storefront, Finance & Team
| Permission Key | Owner | Manager | Staff | Notes / Enforcement Rule |
| :--- | :---: | :---: | :---: | :--- |
| `workspace.access` | Yes | Yes | Yes | Base authenticated member access |
| `merchant.core.write` | Yes | No | No | `display_name`, `feature_flags`, `settings` |
| `merchant.slug.write` | Yes | No | No | Customizing `merchants.slug` (`merchant_slug_history`) |
| `storefront.write` | Yes | Yes | No | `merchant_storefronts`, `away_until`, `weekly_hours` (Staff: read-only) |
| `finance_profile.read` | Yes | Yes | No | View `merchant_finance_profiles` (Staff gets `403`) |
| `finance_profile.write` | Yes | No | No | Edit **UPI ID**, GSTIN, legal name, billing address, invoice prefix |
| `subscription.manage` | Yes | No | No | View/change `merchant_subscriptions` plan |
| `team.staff.manage` | Yes | Yes | No | Invite, revoke invite, deactivate `'staff'` members |
| `team.leadership.manage` | Yes | No | No | Invite/promote/demote/deactivate `'manager'` or `'owner'` |

### Domain 2: Catalog, Variants, Stock & Scheduling
| Permission Key | Owner | Manager | Staff | Notes / Enforcement Rule |
| :--- | :---: | :---: | :---: | :--- |
| `catalog.read` | Yes | Yes | Yes | Read public & internal catalog |
| `catalog.write` | Yes | Yes | No | Create/edit/archive categories, items, variants, modifiers, media |
| `catalog.cost_price.read` | Yes | Yes | **No** | Strip `cost_price_paise` from item, variant & order-item DTOs when absent |
| `catalog.cost_price.write` | Yes | Yes | No | Set/update `cost_price_paise` |
| `catalog.stock.restock` | Yes | Yes | Yes | View stock & post positive `'restock'` / `'initial_stock'` adjustments |
| `catalog.stock.writeoff` | Yes | Yes | No | Post negative `'manual_adjustment'` stock write-offs |
| `schedule.blocked_times.write` | Yes | Yes | No | Manage `merchant_blocked_times` (Staff: read-only) |

### Domain 3: Customers & Khata (Dues) Ledger
| Permission Key | Owner | Manager | Staff | Notes / Enforcement Rule |
| :--- | :---: | :---: | :---: | :--- |
| `customers.read` | Yes | Yes | Yes | Directory search, profile & Khata statement view |
| `customers.write` | Yes | Yes | Yes | Create/edit basic customer profile & B2B GST fields |
| `customers.merge_and_block` | Yes | Yes | No | Execute `mergeCustomers` & toggle `is_blocked` |
| `khata.payment.collect` | Yes | Yes | Yes | Post `'payment_received'` & build WhatsApp due reminder links |
| `khata.manual_entry.write` | Yes | Yes | No | Post `'manual_debit'`, `'manual_credit'`, `'opening_balance'` |
| `khata.waiver_and_refund.write` | Yes | Yes | No | Post `'waiver_discount'` or `'refund_given'` |
| `khata.entry.void` | Yes | Yes | No | Execute 1-tap `voidLedgerEntry` reversal |

### Domain 4: Orders, Bookings, Payments, Invoices & Recurring Plans
| Permission Key | Owner | Manager | Staff | Notes / Enforcement Rule |
| :--- | :---: | :---: | :---: | :--- |
| `orders.read` | Yes | Yes | Yes | View orders, bookings, tracking links (`cost_price_paise` stripped for Staff) |
| `orders.create_and_progress` | Yes | Yes | Yes | Create workspace/walk-in orders; confirm/decline; `in_progress`/`completed` |
| `orders.edit_qty_notes` | Yes | Yes | Yes | Pre-invoice edits to item quantities, bookings & notes |
| `orders.edit_pricing_discounts` | Yes | Yes | No | Arbitrary unit-price overrides, order-level discounts & custom fee waivers |
| `orders.cancel_confirmed` | Yes | Yes | No | Cancel confirmed/in-progress orders (stock + Khata reversal) |
| `orders.payment.verify` | Yes | Yes | Yes | Log direct verified inflows (`cash`/`upi`) & approve/reject customer UPI claims |
| `orders.payment.refund_void` | Yes | Yes | No | Log order `'refund'` inflows or void verified `order_payments` |
| `orders.invoice.finalize` | Yes | Yes | Yes | Issue permanent sequential / GST `invoice_number` |
| `recurring_plans.bill` | Yes | Yes | Yes | Trigger 1-tap `generateOrderFromRecurringPlan` renewal bill |
| `recurring_plans.manage` | Yes | Yes | No | Edit plan price/cycle, pause, or end `recurring_plans` |

### Domain 5: Money (Expenses & Profit) & Tasks / Reminders
| Permission Key | Owner | Manager | Staff | Notes / Enforcement Rule |
| :--- | :---: | :---: | :---: | :--- |
| `money.cashflow.read` | Yes | Yes | **No** | Access `getMerchantCashflowSummary` (Manager view excludes `non_operating` breakdown) |
| `money.profit.read` | Yes | **No** | **No** | Access `getMerchantEstimatedProfitSummary` (gross margin, COGS, net profit) |
| `money.expense.create_operating` | Yes | Yes | Yes | Log `'operating'` / `'inventory_purchase'` expenses (Staff: own petty expenses; cannot browse full ledger) |
| `money.ledger.read_operating` | Yes | Yes | No | Browse full operating & inventory `money_entries` ledger |
| `money.ledger.manage_operating` | Yes | Yes | No | Void operating `money_entries` & manage `operating`/`inventory_purchase` categories |
| `money.non_operating.manage` | Yes | **No** | **No** | Read/create/void `'non_operating'` entries (Owner Drawings, Capital Added) & categories |
| `tasks.own.manage` | Yes | Yes | Yes | View & complete unassigned or self-assigned tasks; create/edit own tasks |
| `tasks.team.manage` | Yes | Yes | No | View, edit, reassign, snooze, or cancel any team member's tasks |

---

## 5. Key Workflows & Transactional Service Logic

1. **Create Invite (`createMerchantInvite(merchantId, actorUserId, payload)`):**
   - Authorize actor: require `team.staff.manage` for `role = 'staff'`, or `team.leadership.manage` for `role IN ('manager', 'owner')`.
   - Enforce `role = 'owner'` -> `restricted_email` MUST be a valid non-empty email.
   - Lock `merchant_subscriptions` (`FOR UPDATE`) for `merchantId`:
     - Count active seats (`SELECT COUNT(*) FROM merchant_members WHERE merchant_id = $1 AND is_active = true`).
     - Reject with `PLAN_SEAT_LIMIT_REACHED` if `active_seats >= (plan_limits->>'max_staff')::int`.
   - Count active pending invites (`status = 'pending' AND expires_at > now()`); reject with `TOO_MANY_PENDING_INVITES` if count >= `5`.
   - Generate 32 random bytes (`base64url` -> `raw_token`), compute `token_hash = sha256_hex(raw_token)`, insert into `merchant_invites` (`expires_at = now() + interval '72 hours'`).
   - Return `{ invite, raw_token, invite_url: "https://app.in/join/" + raw_token, whatsapp_share_url }` (caller displays once; `raw_token` is never stored or retrievable again).

2. **Public Zero-Leak Invite Preview (`previewMerchantInvite(rawToken)`):**
   - Compute `token_hash = sha256_hex(rawToken)` and fetch invite joined with `merchants` and `merchant_storefronts`.
   - If not found, `status <> 'pending'`, or `expires_at <= now()`: return a uniform `INVITE_INVALID_OR_EXPIRED` error (do not differentiate revoked vs. non-existent tokens).
   - Return strictly `{ merchant_display_name, merchant_logo_key, role, expires_at, requires_email_match: restricted_email IS NOT NULL }`.

3. **Accept Invite (`acceptMerchantInvite(rawToken, acceptingUserId)`):**
   - Inside a single DB transaction:
     1. Compute `token_hash` and lock the `merchant_invites` row (`FOR UPDATE`). Verify `status = 'pending'` and `expires_at > now()`.
     2. Fetch `users` row for `acceptingUserId` (`status = 'active'`). If `invite.restricted_email IS NOT NULL`, verify `user.email_verified_at IS NOT NULL` AND `lower(user.primary_email) = invite.restricted_email`; otherwise reject with `INVITE_EMAIL_MISMATCH`.
     3. Lock `merchant_subscriptions` (`FOR UPDATE`) for `invite.merchant_id`. Verify active `merchant_members` count < `(plan_limits->>'max_staff')::int` (handles race conditions if two invites are accepted simultaneously for the last seat).
     4. Check existing `merchant_members` for `(invite.merchant_id, acceptingUserId)`:
        - If exists and `is_active = true`: reject with `ALREADY_A_MEMBER` (do not burn token silently).
        - If exists and `is_active = false`: reactivate (`is_active = true`, `role = invite.role`, `invited_by = invite.created_by`, `joined_at = now()`, `deactivated_at = NULL`, `deactivated_by = NULL`).
        - If not exists: insert new active `merchant_members` row (`role = invite.role`, `invited_by = invite.created_by`).
     5. Update `merchant_invites`: `status = 'accepted'`, `accepted_by = acceptingUserId`, `accepted_at = now()`.
   - Post-commit: fire asynchronous `notifyMerchantMembers(merchantId, event = 'staff_joined', targetRoles = ['owner'])` via free PWA Web Push so owners receive instant notice of the new joiner.

4. **Revoke or Regenerate Invite (`revokeMerchantInvite` / `regenerateMerchantInvite`):**
   - Verify actor has permission to manage `invite.role`.
   - `revoke`: update `status = 'revoked'`, `revoked_by = actorUserId`, `revoked_at = now()` where `status = 'pending'`.
   - `regenerate`: inside one transaction, revoke the old pending invite and issue a brand-new 256-bit `raw_token` with a fresh 72-hour expiry carrying the same `role`, `invitee_label`, and `restricted_email`.

5. **Role Change & Soft-Deactivation (`updateMemberRole` / `deactivateMerchantMember`):**
   - Reject if `targetUserId == actorUserId` for role changes (no self-promotion or self-demotion; an owner leaving voluntarily uses a separate self-leave path still guarded by the Last-Owner trigger).
   - Enforce hierarchy: `'manager'` can only deactivate `'staff'` and cannot change roles to/from `'manager'` or `'owner'`.
   - On `deactivateMerchantMember`: inside one transaction:
     1. Update `merchant_members` setting `is_active = false`, `deactivated_at = now()`, `deactivated_by = actorUserId` (DB trigger blocks if last active owner).
     2. Reassign orphaned open tasks to shared queue: `UPDATE tasks SET assigned_to_user_id = NULL WHERE merchant_id = $1 AND assigned_to_user_id = $2 AND status = 'open'`.
     3. Immediately invalidate any per-request membership cache entry for `(merchantId, targetUserId)`.

6. **Per-Request Authorization Middleware & DTO Redaction (`requireMerchantPermission`):**
   - Extract authenticated `user_id` from session, resolve `merchant_id` from route/header, and fetch live `(role, is_active)` from `merchant_members` (with explicit cache busting on role/status mutation).
   - Reject with `403` if missing, inactive, or `merchants.status = 'suspended'`.
   - Check `ROLE_PERMISSIONS[member.role].has(requiredPermission)`.
   - Attach `authContext = { userId, merchantId, role, permissions }` to request so downstream serializers automatically strip `cost_price_paise` (when `!permissions.has('catalog.cost_price.read')`) and exclude `non_operating` money entries (when `!permissions.has('money.non_operating.manage')`).

## 6. Deliverables Requested
Please generate:
1. Complete PostgreSQL DDL migration script (`merchant_members` column extensions + `prevent_last_owner_loss` DB trigger, `merchant_invites` table, CHECK constraints, partial indexes, and `updated_at` triggers).
2. Typed static permission registry (`Permission` union/enum, `ROLE_PERMISSIONS` map covering all 32 canonical permission keys across all 5 domains, plus `hasPermission` and `redactDtoForRole` helpers).
3. Validation schemas (Zod or Pydantic) for `createMerchantInvite`, `updateMemberRole`, and `preview`/`accept` token inputs.
4. Core transactional service functions:
   - `createMerchantInvite` (seat-limit lock, max-5 pending cap, SHA-256 token hashing, WhatsApp share link builder).
   - `previewMerchantInvite` (zero-leak public DTO).
   - `acceptMerchantInvite` (atomic seat check, verified-email match, reactivation upsert, owner Web Push dispatch).
   - `revokeMerchantInvite` & `regenerateMerchantInvite`.
   - `updateMemberRole` & `deactivateMerchantMember` (hierarchy check, last-owner trigger handling, open-task unassignment, cache busting).
5. Express/Fastify/FastAPI-style per-request `requireMerchantPermission` middleware demonstrating zero-lag revocation and DTO field stripping.
6.