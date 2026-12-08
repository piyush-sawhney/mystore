-- 0010_rls_policies_and_grants.sql
-- FORCE RLS on all 30 tenant tables + least-privilege grants for the three pools.

-- ---------------------------------------------------------------------------
-- Enable + force RLS.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
    t text;
BEGIN
    FOREACH t IN ARRAY ARRAY[
        'users', 'user_identities', 'user_sessions', 'push_subscriptions',
        'merchants', 'merchant_slug_history', 'merchant_invites',
        'merchant_storefronts', 'catalog_categories', 'catalog_items',
        'catalog_item_media', 'catalog_item_variants', 'catalog_modifier_groups',
        'catalog_modifier_options', 'catalog_item_modifier_groups', 'merchant_blocked_times',
        'orders', 'order_items', 'order_bookings', 'order_payments',
        'merchant_members', 'merchant_finance_profiles', 'merchant_subscriptions',
        'catalog_stock_movements', 'customers', 'customer_ledger_entries',
        'recurring_plans', 'money_categories', 'money_entries', 'tasks'
    ] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
        -- SECURITY DEFINER resolvers run as app_migrator. FORCE RLS applies to
        -- the table owner too, so grant an explicit owner policy instead of
        -- relying on BYPASSRLS (app_migrator is deliberately NOBYPASSRLS).
        EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_migrator_full', t);
        EXECUTE format(
            'CREATE POLICY %I ON %I FOR ALL USING (current_user = ''app_migrator'') WITH CHECK (current_user = ''app_migrator'')',
            t || '_migrator_full', t
        );
    END LOOP;
END
$$;

-- ---------------------------------------------------------------------------
-- Tier 1: identity.
-- ---------------------------------------------------------------------------
CREATE POLICY users_self_select ON users
    FOR SELECT USING (id = app.current_user_id());
CREATE POLICY users_workspace_member_select ON users
    FOR SELECT USING (
        app.access_mode() = 'workspace'
        AND EXISTS (
            SELECT 1
            FROM merchant_members mm
            WHERE mm.merchant_id = app.current_merchant_id()
              AND mm.user_id = users.id
        )
    );
CREATE POLICY users_self_update ON users
    FOR UPDATE USING (id = app.current_user_id())
    WITH CHECK (id = app.current_user_id());

CREATE POLICY user_identities_self_select ON user_identities
    FOR SELECT USING (user_id = app.current_user_id());
CREATE POLICY user_identities_self_update ON user_identities
    FOR UPDATE USING (user_id = app.current_user_id())
    WITH CHECK (user_id = app.current_user_id());

CREATE POLICY user_sessions_self_select ON user_sessions
    FOR SELECT USING (user_id = app.current_user_id());
CREATE POLICY user_sessions_self_update ON user_sessions
    FOR UPDATE USING (user_id = app.current_user_id())
    WITH CHECK (user_id = app.current_user_id());

CREATE POLICY push_subscriptions_self_all ON push_subscriptions
    FOR ALL USING (user_id = app.current_user_id())
    WITH CHECK (user_id = app.current_user_id());
CREATE POLICY push_subscriptions_worker_select ON push_subscriptions
    FOR SELECT USING (app.access_mode() = 'worker');
CREATE POLICY push_subscriptions_worker_update ON push_subscriptions
    FOR UPDATE USING (app.access_mode() = 'worker')
    WITH CHECK (app.access_mode() = 'worker');

-- ---------------------------------------------------------------------------
-- Tier 2: tenant anchor & invites.
-- ---------------------------------------------------------------------------
CREATE POLICY merchants_workspace ON merchants
    FOR ALL USING (id = app.current_merchant_id() AND app.access_mode() = 'workspace')
    WITH CHECK (id = app.current_merchant_id() AND app.access_mode() = 'workspace');
CREATE POLICY merchants_public_select ON merchants
    FOR SELECT USING (
        id = app.current_merchant_id()
        AND app.access_mode() IN ('public_storefront', 'public_order')
        AND status <> 'suspended'
    );
CREATE POLICY merchants_admin_select ON merchants
    FOR SELECT USING (app.current_user_is_admin());
CREATE POLICY merchants_member_select ON merchants
    FOR SELECT USING (
        app.access_mode() NOT IN ('public_storefront', 'public_order', 'worker')
        AND EXISTS (
            SELECT 1
            FROM merchant_members mm
            WHERE mm.merchant_id = merchants.id
              AND mm.user_id = app.current_user_id()
              AND mm.is_active = true
        )
    );

CREATE POLICY merchant_slug_history_workspace ON merchant_slug_history
    FOR ALL USING (merchant_id = app.current_merchant_id() AND app.access_mode() = 'workspace')
    WITH CHECK (merchant_id = app.current_merchant_id() AND app.access_mode() = 'workspace');

CREATE POLICY merchant_invites_workspace ON merchant_invites
    FOR ALL USING (merchant_id = app.current_merchant_id() AND app.access_mode() = 'workspace')
    WITH CHECK (merchant_id = app.current_merchant_id() AND app.access_mode() = 'workspace');
CREATE POLICY merchant_invites_worker_update ON merchant_invites
    FOR UPDATE USING (app.access_mode() = 'worker')
    WITH CHECK (app.access_mode() = 'worker');

-- ---------------------------------------------------------------------------
-- Tier 3: public storefront read + workspace write.
-- ---------------------------------------------------------------------------
CREATE POLICY merchant_storefronts_workspace ON merchant_storefronts
    FOR ALL USING (merchant_id = app.current_merchant_id() AND app.access_mode() = 'workspace')
    WITH CHECK (merchant_id = app.current_merchant_id() AND app.access_mode() = 'workspace');
CREATE POLICY merchant_storefronts_public_select ON merchant_storefronts
    FOR SELECT USING (
        merchant_id = app.current_merchant_id()
        AND app.access_mode() = 'public_storefront'
        AND is_live = true
    );

DO $$
DECLARE
    t text;
BEGIN
    FOREACH t IN ARRAY ARRAY[
        'catalog_categories', 'catalog_items', 'catalog_item_media',
        'catalog_item_variants', 'catalog_modifier_groups',
        'catalog_modifier_options', 'catalog_item_modifier_groups',
        'merchant_blocked_times'
    ] LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_workspace', t);
        EXECUTE format(
            'CREATE POLICY %I ON %I FOR ALL USING (merchant_id = app.current_merchant_id() AND app.access_mode() = ''workspace'') WITH CHECK (merchant_id = app.current_merchant_id() AND app.access_mode() = ''workspace'')',
            t || '_workspace', t
        );
    END LOOP;
END
$$;

CREATE POLICY catalog_categories_public_select ON catalog_categories
    FOR SELECT USING (
        merchant_id = app.current_merchant_id()
        AND app.access_mode() = 'public_storefront'
        AND is_active = true
    );
CREATE POLICY catalog_items_public_select ON catalog_items
    FOR SELECT USING (
        merchant_id = app.current_merchant_id()
        AND app.access_mode() = 'public_storefront'
        AND visibility = 'public'
    );
CREATE POLICY catalog_item_media_public_select ON catalog_item_media
    FOR SELECT USING (
        merchant_id = app.current_merchant_id()
        AND app.access_mode() = 'public_storefront'
    );
CREATE POLICY catalog_item_variants_public_select ON catalog_item_variants
    FOR SELECT USING (
        merchant_id = app.current_merchant_id()
        AND app.access_mode() = 'public_storefront'
        AND is_active = true
    );
CREATE POLICY catalog_modifier_groups_public_select ON catalog_modifier_groups
    FOR SELECT USING (
        merchant_id = app.current_merchant_id()
        AND app.access_mode() = 'public_storefront'
        AND is_active = true
    );
CREATE POLICY catalog_modifier_options_public_select ON catalog_modifier_options
    FOR SELECT USING (
        merchant_id = app.current_merchant_id()
        AND app.access_mode() = 'public_storefront'
        AND is_active = true
    );
CREATE POLICY catalog_item_modifier_groups_public_select ON catalog_item_modifier_groups
    FOR SELECT USING (
        merchant_id = app.current_merchant_id()
        AND app.access_mode() = 'public_storefront'
    );
CREATE POLICY merchant_blocked_times_public_select ON merchant_blocked_times
    FOR SELECT USING (
        merchant_id = app.current_merchant_id()
        AND app.access_mode() = 'public_storefront'
    );

-- ---------------------------------------------------------------------------
-- Tier 4: orders, bookings, payments.
-- ---------------------------------------------------------------------------
CREATE POLICY orders_workspace ON orders
    FOR ALL USING (merchant_id = app.current_merchant_id() AND app.access_mode() = 'workspace')
    WITH CHECK (merchant_id = app.current_merchant_id() AND app.access_mode() = 'workspace');
CREATE POLICY orders_storefront_insert ON orders
    FOR INSERT WITH CHECK (
        merchant_id = app.current_merchant_id()
        AND app.access_mode() = 'public_storefront'
        AND source = 'storefront'
        AND order_status = 'requested'
    );
CREATE POLICY orders_public_order_select ON orders
    FOR SELECT USING (
        merchant_id = app.current_merchant_id()
        AND id = app.current_order_id()
        AND app.access_mode() IN ('public_storefront', 'public_order')
    );

CREATE POLICY order_items_workspace ON order_items
    FOR ALL USING (merchant_id = app.current_merchant_id() AND app.access_mode() = 'workspace')
    WITH CHECK (merchant_id = app.current_merchant_id() AND app.access_mode() = 'workspace');
CREATE POLICY order_items_storefront_insert ON order_items
    FOR INSERT WITH CHECK (
        merchant_id = app.current_merchant_id()
        AND order_id = app.current_order_id()
        AND app.access_mode() = 'public_storefront'
    );
CREATE POLICY order_items_public_select ON order_items
    FOR SELECT USING (
        merchant_id = app.current_merchant_id()
        AND order_id = app.current_order_id()
        AND app.access_mode() IN ('public_storefront', 'public_order')
    );

CREATE POLICY order_bookings_workspace ON order_bookings
    FOR ALL USING (merchant_id = app.current_merchant_id() AND app.access_mode() = 'workspace')
    WITH CHECK (merchant_id = app.current_merchant_id() AND app.access_mode() = 'workspace');
CREATE POLICY order_bookings_storefront_insert ON order_bookings
    FOR INSERT WITH CHECK (
        merchant_id = app.current_merchant_id()
        AND order_id = app.current_order_id()
        AND app.access_mode() = 'public_storefront'
        AND booking_status = 'soft_held'
    );
CREATE POLICY order_bookings_storefront_select ON order_bookings
    FOR SELECT USING (
        merchant_id = app.current_merchant_id()
        AND app.access_mode() = 'public_storefront'
        AND (
            order_id = app.current_order_id()
            OR (scheduling_mode = 'exact_slot' AND booking_status IN ('soft_held', 'confirmed'))
        )
    );
CREATE POLICY order_bookings_public_order_select ON order_bookings
    FOR SELECT USING (
        merchant_id = app.current_merchant_id()
        AND order_id = app.current_order_id()
        AND app.access_mode() = 'public_order'
    );

CREATE POLICY order_payments_workspace ON order_payments
    FOR ALL USING (merchant_id = app.current_merchant_id() AND app.access_mode() = 'workspace')
    WITH CHECK (merchant_id = app.current_merchant_id() AND app.access_mode() = 'workspace');
CREATE POLICY order_payments_public_order_select ON order_payments
    FOR SELECT USING (
        merchant_id = app.current_merchant_id()
        AND order_id = app.current_order_id()
        AND app.access_mode() = 'public_order'
    );
CREATE POLICY order_payments_public_order_claim_insert ON order_payments
    FOR INSERT WITH CHECK (
        merchant_id = app.current_merchant_id()
        AND order_id = app.current_order_id()
        AND app.access_mode() = 'public_order'
        AND status = 'claimed'
        AND claimed_by_customer = true
        AND direction = 'inflow'
    );

-- ---------------------------------------------------------------------------
-- Tier 5: strictly private workspace tables.
-- ---------------------------------------------------------------------------
CREATE POLICY merchant_members_workspace ON merchant_members
    FOR ALL USING (merchant_id = app.current_merchant_id() AND app.access_mode() = 'workspace')
    WITH CHECK (merchant_id = app.current_merchant_id() AND app.access_mode() = 'workspace');
CREATE POLICY merchant_members_self_select ON merchant_members
    FOR SELECT USING (user_id = app.current_user_id() AND is_active = true);
CREATE POLICY merchant_members_worker_select ON merchant_members
    FOR SELECT USING (app.access_mode() = 'worker');

DO $$
DECLARE
    t text;
BEGIN
    FOREACH t IN ARRAY ARRAY[
        'merchant_finance_profiles', 'merchant_subscriptions',
        'catalog_stock_movements', 'customers', 'customer_ledger_entries',
        'recurring_plans', 'money_categories', 'money_entries', 'tasks'
    ] LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_workspace', t);
        EXECUTE format(
            'CREATE POLICY %I ON %I FOR ALL USING (merchant_id = app.current_merchant_id() AND app.access_mode() = ''workspace'') WITH CHECK (merchant_id = app.current_merchant_id() AND app.access_mode() = ''workspace'')',
            t || '_workspace', t
        );
    END LOOP;
END
$$;

-- Worker scoped access for push dispatch, billing and usage rollups.
CREATE POLICY merchant_subscriptions_worker_all ON merchant_subscriptions
    FOR ALL USING (app.access_mode() = 'worker')
    WITH CHECK (app.access_mode() = 'worker');
CREATE POLICY merchants_worker_select ON merchants
    FOR SELECT USING (app.access_mode() = 'worker');
CREATE POLICY catalog_items_worker_select ON catalog_items
    FOR SELECT USING (app.access_mode() = 'worker');
CREATE POLICY tasks_worker_select ON tasks
    FOR SELECT USING (app.access_mode() = 'worker');
CREATE POLICY tasks_worker_update ON tasks
    FOR UPDATE USING (app.access_mode() = 'worker')
    WITH CHECK (app.access_mode() = 'worker');
CREATE POLICY orders_worker_select ON orders
    FOR SELECT USING (app.access_mode() = 'worker');
CREATE POLICY order_items_worker_select ON order_items
    FOR SELECT USING (app.access_mode() = 'worker');
CREATE POLICY order_payments_worker_select ON order_payments
    FOR SELECT USING (app.access_mode() = 'worker');
CREATE POLICY customers_worker_select ON customers
    FOR SELECT USING (app.access_mode() = 'worker');
CREATE POLICY customer_ledger_worker_select ON customer_ledger_entries
    FOR SELECT USING (app.access_mode() = 'worker');
CREATE POLICY recurring_plans_worker_select ON recurring_plans
    FOR SELECT USING (app.access_mode() = 'worker');

-- ---------------------------------------------------------------------------
-- app_admin: metadata + billing only. No end-customer PII / Khata / Orders.
-- ---------------------------------------------------------------------------
CREATE POLICY merchant_subscriptions_admin_select ON merchant_subscriptions
    FOR SELECT USING (app.current_user_is_admin());
CREATE POLICY merchant_subscriptions_admin_update ON merchant_subscriptions
    FOR UPDATE USING (app.current_user_is_admin())
    WITH CHECK (app.current_user_is_admin());

-- ---------------------------------------------------------------------------
-- Least-privilege grants.
-- ---------------------------------------------------------------------------
GRANT SELECT, UPDATE (full_name, primary_phone, phone_verified_at, updated_at)
    ON users TO app_runtime;
GRANT SELECT ON user_identities TO app_runtime;
GRANT SELECT ON user_sessions TO app_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON push_subscriptions TO app_runtime;

GRANT SELECT, INSERT, UPDATE ON merchants TO app_runtime;
GRANT SELECT, INSERT, DELETE ON merchant_slug_history TO app_runtime;
GRANT SELECT, INSERT, UPDATE ON merchant_members TO app_runtime;
GRANT SELECT, INSERT, UPDATE ON merchant_invites TO app_runtime;
GRANT SELECT, INSERT, UPDATE ON merchant_storefronts TO app_runtime;
GRANT SELECT, INSERT, UPDATE ON merchant_finance_profiles TO app_runtime;
GRANT SELECT ON merchant_subscriptions TO app_runtime;

GRANT SELECT, INSERT, UPDATE, DELETE ON catalog_categories TO app_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON catalog_items TO app_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON catalog_item_media TO app_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON catalog_item_variants TO app_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON catalog_modifier_groups TO app_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON catalog_modifier_options TO app_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON catalog_item_modifier_groups TO app_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON merchant_blocked_times TO app_runtime;
GRANT SELECT, INSERT ON catalog_stock_movements TO app_runtime;

GRANT SELECT, INSERT, UPDATE ON customers TO app_runtime;
GRANT SELECT, INSERT ON customer_ledger_entries TO app_runtime;
GRANT UPDATE (voided_by_entry_id, merge_counterpart_entry_id) ON customer_ledger_entries TO app_runtime;

GRANT SELECT, INSERT, UPDATE ON orders TO app_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON order_items TO app_runtime;
GRANT SELECT, INSERT, UPDATE ON order_bookings TO app_runtime;
GRANT SELECT, INSERT, UPDATE ON order_payments TO app_runtime;
GRANT SELECT, INSERT, UPDATE ON recurring_plans TO app_runtime;

GRANT SELECT, INSERT, UPDATE ON money_categories TO app_runtime;
GRANT SELECT, INSERT, UPDATE ON money_entries TO app_runtime;
GRANT SELECT, INSERT, UPDATE ON tasks TO app_runtime;

-- Worker grants.
GRANT SELECT, UPDATE (is_active, last_success_at, failure_count, updated_at)
    ON push_subscriptions TO app_worker;
GRANT SELECT ON merchant_members TO app_worker;
GRANT SELECT (id, referred_by_merchant_id, status) ON merchants TO app_worker;
GRANT SELECT (merchant_id, visibility) ON catalog_items TO app_worker;
GRANT SELECT, UPDATE (reminder_sent_at, updated_at) ON tasks TO app_worker;
GRANT UPDATE (status, updated_at) ON merchant_invites TO app_worker;
GRANT SELECT, INSERT, UPDATE, DELETE ON merchant_subscriptions TO app_worker;
GRANT SELECT ON orders, order_items, order_payments, customers, customer_ledger_entries, recurring_plans TO app_worker;

-- Admin grants: metadata + billing, no PII/Khata/Orders.
GRANT SELECT (id, status, created_at) ON users TO app_admin;
GRANT SELECT (id, slug, display_name, status, currency, timezone, created_at, updated_at)
    ON merchants TO app_admin;
GRANT SELECT, UPDATE (comp_until, comp_plan_code, plan_limits, override_notes, updated_at)
    ON merchant_subscriptions TO app_admin;

GRANT EXECUTE ON FUNCTION app.set_updated_at() TO app_runtime, app_worker;
