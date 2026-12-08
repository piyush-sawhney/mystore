-- 0011_rls_and_pg18_verification.sql
-- This migration is intentionally a guard, not a data change. The full
-- isolation suite lives in db/verification/0011_rls_and_pg18_verification.sql.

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
        IF NOT EXISTS (
            SELECT 1
            FROM pg_class c
            JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'public'
              AND c.relname = t
              AND c.relrowsecurity = true
        ) THEN
            RAISE EXCEPTION 'RLS not enabled on table %', t;
        END IF;

        IF NOT EXISTS (
            SELECT 1
            FROM pg_class c
            JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'public'
              AND c.relname = t
              AND c.relforcerowsecurity = true
        ) THEN
            RAISE EXCEPTION 'FORCE RLS not enabled on table %', t;
        END IF;
    END LOOP;
END
$$;
