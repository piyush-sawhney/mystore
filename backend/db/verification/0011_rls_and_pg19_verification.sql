-- 0011_rls_and_pg19_verification.sql
-- Runnable isolation / invariant verification suite.
-- Execute as a superuser or as app_migrator (which has SET ROLE on the pool roles).
-- Everything runs inside one transaction and is rolled back.

BEGIN;

CREATE OR REPLACE FUNCTION pg_temp.assert_true(p_condition boolean, p_message text)
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
    IF p_condition IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'ASSERTION FAILED: %', p_message;
    END IF;
END;
$$;

CREATE TEMP TABLE _v (key text PRIMARY KEY, id uuid NOT NULL);
GRANT SELECT ON _v TO app_runtime, app_worker, app_admin;

DO $$
DECLARE
    user_a uuid;
    user_b uuid;
    user_admin uuid;
    merchant_a uuid;
    merchant_b uuid;
    customer_a uuid;
    customer_b uuid;
    item_a uuid;
    item_internal uuid;
    order_a uuid;
    order_b uuid;
    ledger_a uuid;
BEGIN
    INSERT INTO users (full_name, primary_email)
    VALUES ('Owner A', 'owner-a@example.test') RETURNING id INTO user_a;
    INSERT INTO users (full_name, primary_email)
    VALUES ('Owner B', 'owner-b@example.test') RETURNING id INTO user_b;
    INSERT INTO users (full_name, primary_email, is_platform_admin)
    VALUES ('Platform Admin', 'platform-admin@example.test', true)
    RETURNING id INTO user_admin;

    INSERT INTO merchants (slug, display_name)
    VALUES ('verify-shop-a', 'Verify Shop A') RETURNING id INTO merchant_a;
    INSERT INTO merchants (slug, display_name)
    VALUES ('verify-shop-b', 'Verify Shop B') RETURNING id INTO merchant_b;

    INSERT INTO merchant_members (merchant_id, user_id, role) VALUES (merchant_a, user_a, 'owner');
    INSERT INTO merchant_members (merchant_id, user_id, role) VALUES (merchant_b, user_b, 'owner');

    INSERT INTO merchant_storefronts (merchant_id, whatsapp_number)
    VALUES (merchant_a, '+919811100001'), (merchant_b, '+919811100002');

    INSERT INTO merchant_finance_profiles (merchant_id) VALUES (merchant_a), (merchant_b);
    INSERT INTO merchant_subscriptions (merchant_id) VALUES (merchant_a), (merchant_b);

    INSERT INTO customers (merchant_id, name, phone, lifecycle_status, balance_paise)
    VALUES (merchant_a, 'Customer A', '+919811100011', 'active', 10000)
    RETURNING id INTO customer_a;
    INSERT INTO customers (merchant_id, name, phone, lifecycle_status, balance_paise)
    VALUES (merchant_b, 'Customer B', '+919811100012', 'active', 20000)
    RETURNING id INTO customer_b;

    INSERT INTO customer_ledger_entries
        (merchant_id, customer_id, entry_type, signed_amount_paise, balance_after_paise)
    VALUES (merchant_a, customer_a, 'manual_debit', 10000, 10000)
    RETURNING id INTO ledger_a;

    INSERT INTO catalog_items (merchant_id, slug, name, visibility, base_price_paise, track_inventory, stock_qty)
    VALUES (merchant_a, 'verify-public-item', 'Public Item', 'public', 10000, true, 5)
    RETURNING id INTO item_a;
    INSERT INTO catalog_items (merchant_id, slug, name, visibility, base_price_paise)
    VALUES (merchant_a, 'verify-internal-item', 'Internal Item', 'internal', 20000)
    RETURNING id INTO item_internal;

    INSERT INTO orders (merchant_id, order_number, public_token, source, customer_id, order_status, grand_total_paise)
    VALUES (merchant_a, 'ORD-0001', 'verify-token-a', 'workspace', customer_a, 'requested', 10000)
    RETURNING id INTO order_a;
    INSERT INTO orders (merchant_id, order_number, public_token, source, customer_id, order_status, grand_total_paise)
    VALUES (merchant_b, 'ORD-0001', 'verify-token-b', 'workspace', customer_b, 'requested', 20000)
    RETURNING id INTO order_b;

    INSERT INTO _v VALUES
        ('user_a', user_a), ('user_b', user_b), ('user_admin', user_admin),
        ('merchant_a', merchant_a), ('merchant_b', merchant_b),
        ('customer_a', customer_a), ('customer_b', customer_b),
        ('item_a', item_a), ('item_internal', item_internal),
        ('order_a', order_a), ('order_b', order_b),
        ('ledger_a', ledger_a);
END
$$;

-- ---------------------------------------------------------------------------
-- 1. Fail-closed default: no context => zero rows.
-- ---------------------------------------------------------------------------
SET LOCAL ROLE app_runtime;
SELECT set_config('app.access_mode', 'none', true),
       set_config('app.current_user_id', '', true),
       set_config('app.current_merchant_id', '', true),
       set_config('app.current_order_id', '', true);
SELECT pg_temp.assert_true((SELECT count(*) FROM merchants) = 0, 'fail-closed merchants');
SELECT pg_temp.assert_true((SELECT count(*) FROM customers) = 0, 'fail-closed customers');
SELECT pg_temp.assert_true((SELECT count(*) FROM orders) = 0, 'fail-closed orders');

-- ---------------------------------------------------------------------------
-- 2. Workspace tenant isolation.
-- ---------------------------------------------------------------------------
SELECT set_config('app.access_mode', 'workspace', true),
       set_config('app.current_user_id', (SELECT id::text FROM _v WHERE key = 'user_a'), true),
       set_config('app.current_merchant_id', (SELECT id::text FROM _v WHERE key = 'merchant_a'), true);
SELECT pg_temp.assert_true((SELECT count(*) FROM merchants) = 1, 'workspace sees exactly one merchant');
SELECT pg_temp.assert_true(
    (SELECT count(*) FROM customers WHERE id = (SELECT id FROM _v WHERE key = 'customer_b')) = 0,
    'cross-tenant customer hidden'
);
SELECT pg_temp.assert_true(
    (SELECT count(*) FROM orders WHERE id = (SELECT id FROM _v WHERE key = 'order_b')) = 0,
    'cross-tenant order hidden'
);
SELECT pg_temp.assert_true(
    (SELECT count(*) FROM catalog_items) = 2,
    'workspace sees public and internal items'
);

-- ---------------------------------------------------------------------------
-- 3. Public storefront firewall.
-- ---------------------------------------------------------------------------
SELECT set_config('app.access_mode', 'public_storefront', true),
       set_config('app.current_merchant_id', (SELECT id::text FROM _v WHERE key = 'merchant_a'), true),
       set_config('app.current_order_id', '', true);
SELECT pg_temp.assert_true((SELECT count(*) FROM catalog_items) = 1, 'public catalog hides internal items');
SELECT pg_temp.assert_true((SELECT count(*) FROM merchant_finance_profiles) = 0, 'public cannot read finance profile');
SELECT pg_temp.assert_true((SELECT count(*) FROM customers) = 0, 'public cannot read customers');
SELECT pg_temp.assert_true((SELECT count(*) FROM merchant_subscriptions) = 0, 'public cannot read subscription');

-- ---------------------------------------------------------------------------
-- 4. Public order token isolation + claim insert guard.
-- ---------------------------------------------------------------------------
SELECT set_config('app.access_mode', 'public_order', true),
       set_config('app.current_merchant_id', (SELECT id::text FROM _v WHERE key = 'merchant_a'), true),
       set_config('app.current_order_id', (SELECT id::text FROM _v WHERE key = 'order_a'), true);
SELECT pg_temp.assert_true((SELECT count(*) FROM orders) = 1, 'public order sees own order');
SELECT pg_temp.assert_true(
    (SELECT count(*) FROM orders WHERE id = (SELECT id FROM _v WHERE key = 'order_b')) = 0,
    'public order cannot see another order'
);

INSERT INTO order_payments
    (merchant_id, order_id, direction, status, amount_paise, payment_mode, claimed_by_customer)
VALUES
    ((SELECT id FROM _v WHERE key = 'merchant_a'),
     (SELECT id FROM _v WHERE key = 'order_a'),
     'inflow', 'claimed', 100, 'upi', true);

DO $$
BEGIN
    BEGIN
        INSERT INTO order_payments
            (merchant_id, order_id, direction, status, amount_paise, payment_mode,
             claimed_by_customer, verified_at)
        VALUES
            ((SELECT id FROM _v WHERE key = 'merchant_a'),
             (SELECT id FROM _v WHERE key = 'order_a'),
             'inflow', 'verified', 100, 'upi', true, now());
        RAISE EXCEPTION 'expected claim insert guard to reject verified row';
    EXCEPTION WHEN insufficient_privilege THEN
        NULL;
    END;
END
$$;

-- ---------------------------------------------------------------------------
-- 5a. Runtime cannot even reach the immutable columns (column privileges).
-- ---------------------------------------------------------------------------
SELECT set_config('app.access_mode', 'workspace', true),
       set_config('app.current_merchant_id', (SELECT id::text FROM _v WHERE key = 'merchant_a'), true),
       set_config('app.current_order_id', '', true);

DO $$
BEGIN
    BEGIN
        UPDATE customer_ledger_entries
           SET signed_amount_paise = 1
         WHERE id = (SELECT id FROM _v WHERE key = 'ledger_a');
        RAISE EXCEPTION 'expected runtime column privilege denial';
    EXCEPTION WHEN insufficient_privilege THEN
        NULL;
    END;

    BEGIN
        DELETE FROM customer_ledger_entries
         WHERE id = (SELECT id FROM _v WHERE key = 'ledger_a');
        RAISE EXCEPTION 'expected runtime delete privilege denial';
    EXCEPTION WHEN insufficient_privilege THEN
        NULL;
    END;
END
$$;

-- ---------------------------------------------------------------------------
-- 5b. Khata immutability triggers (owner bypasses column grants, still hits
-- the append-only trigger).
-- ---------------------------------------------------------------------------
RESET ROLE;

DO $$
BEGIN
    BEGIN
        UPDATE customer_ledger_entries
           SET signed_amount_paise = 1
         WHERE id = (SELECT id FROM _v WHERE key = 'ledger_a');
        RAISE EXCEPTION 'expected ledger immutability';
    EXCEPTION WHEN OTHERS THEN
        IF SQLERRM <> 'LEDGER_IMMUTABLE' THEN
            RAISE;
        END IF;
    END;

    BEGIN
        DELETE FROM customer_ledger_entries
         WHERE id = (SELECT id FROM _v WHERE key = 'ledger_a');
        RAISE EXCEPTION 'expected ledger delete block';
    EXCEPTION WHEN OTHERS THEN
        IF SQLERRM <> 'LEDGER_IMMUTABLE' THEN
            RAISE;
        END IF;
    END;
END
$$;

SET LOCAL ROLE app_runtime;

-- ---------------------------------------------------------------------------
-- 6. Last-owner invariant.
-- ---------------------------------------------------------------------------
DO $$
BEGIN
    BEGIN
        UPDATE merchant_members
           SET is_active = false, deactivated_at = now()
         WHERE merchant_id = (SELECT id FROM _v WHERE key = 'merchant_a')
           AND user_id = (SELECT id FROM _v WHERE key = 'user_a');
        RAISE EXCEPTION 'expected last-owner block';
    EXCEPTION WHEN OTHERS THEN
        IF SQLERRM <> 'LAST_OWNER_CANNOT_BE_REMOVED' THEN
            RAISE;
        END IF;
    END;
END
$$;

-- ---------------------------------------------------------------------------
-- 7. Invoice lock.
-- ---------------------------------------------------------------------------
UPDATE orders
   SET invoice_number = 'INV-0001',
       invoiced_at = now(),
       invoice_snapshot = '{}'::jsonb
 WHERE id = (SELECT id FROM _v WHERE key = 'order_a');

DO $$
BEGIN
    BEGIN
        UPDATE orders
           SET grand_total_paise = 99999
         WHERE id = (SELECT id FROM _v WHERE key = 'order_a');
        RAISE EXCEPTION 'expected invoice lock';
    EXCEPTION WHEN OTHERS THEN
        IF SQLERRM <> 'INVOICE_LOCKED' THEN
            RAISE;
        END IF;
    END;
END
$$;

-- ---------------------------------------------------------------------------
-- 8. PG 19 RETURNING old/new (single round-trip stock adjustment).
-- ---------------------------------------------------------------------------
RESET ROLE;
DO $$
DECLARE
    prev_qty integer;
    next_qty integer;
BEGIN
    UPDATE catalog_items
       SET stock_qty = COALESCE(stock_qty, 0) + 5
     WHERE id = (SELECT id FROM _v WHERE key = 'item_a')
    RETURNING old.stock_qty, new.stock_qty INTO prev_qty, next_qty;

    PERFORM pg_temp.assert_true(prev_qty = 5 AND next_qty = 10, 'RETURNING old/new stock delta');
END
$$;

-- ---------------------------------------------------------------------------
-- 9. Cascade tenant delete must not be blocked by last-owner trigger.
-- ---------------------------------------------------------------------------
DELETE FROM merchants WHERE id = (SELECT id FROM _v WHERE key = 'merchant_b');
SELECT pg_temp.assert_true(
    NOT EXISTS (SELECT 1 FROM merchants WHERE id = (SELECT id FROM _v WHERE key = 'merchant_b')),
    'cascade tenant delete'
);

-- ---------------------------------------------------------------------------
-- 10. Informational plans: these should use the hot indexes.
-- ---------------------------------------------------------------------------
EXPLAIN (ANALYZE, COSTS OFF)
SELECT id FROM orders
WHERE merchant_id = (SELECT id FROM _v WHERE key = 'merchant_a')
  AND order_status = 'requested'
ORDER BY created_at DESC, id DESC
LIMIT 20;

EXPLAIN (ANALYZE, COSTS OFF)
SELECT id FROM slot_bookings
WHERE merchant_id = (SELECT id FROM _v WHERE key = 'merchant_a')
  AND catalog_item_id = (SELECT id FROM _v WHERE key = 'item_a')
  AND slot_range && tstzrange(now(), now() + interval '1 hour');

-- ---------------------------------------------------------------------------
-- 11. Platform controls, item moderation and admin report boundaries.
-- ---------------------------------------------------------------------------
SELECT pg_temp.assert_true(
    (SELECT relrowsecurity AND relforcerowsecurity
       FROM pg_class
      WHERE oid = 'public.platform_controls'::regclass),
    'platform_controls has forced RLS'
);
SELECT pg_temp.assert_true(
    (SELECT relrowsecurity AND relforcerowsecurity
       FROM pg_class
      WHERE oid = 'public.platform_item_blocks'::regclass),
    'platform_item_blocks has forced RLS'
);
SELECT pg_temp.assert_true(
    has_table_privilege('app_admin', 'public.platform_controls', 'SELECT'),
    'app_admin can read platform_controls'
);
SELECT pg_temp.assert_true(
    NOT has_table_privilege('app_admin', 'public.platform_controls', 'INSERT')
    AND NOT has_table_privilege('app_admin', 'public.platform_controls', 'UPDATE')
    AND NOT has_table_privilege('app_admin', 'public.platform_controls', 'DELETE'),
    'app_admin cannot mutate platform_controls directly'
);
SELECT pg_temp.assert_true(
    NOT has_table_privilege('app_runtime', 'public.platform_controls', 'SELECT'),
    'app_runtime has no direct access to platform_controls'
);
SELECT pg_temp.assert_true(
    NOT has_table_privilege('app_admin', 'public.platform_item_blocks', 'SELECT'),
    'app_admin has no direct access to platform_item_blocks'
);
SELECT pg_temp.assert_true(
    NOT has_table_privilege('app_admin', 'public.catalog_items', 'SELECT'),
    'app_admin still has no direct access to catalog_items'
);
SELECT pg_temp.assert_true(
    has_function_privilege('app_runtime', 'app.platform_upi_on_bills_enabled()', 'EXECUTE'),
    'app_runtime can read the UPI switch'
);
SELECT pg_temp.assert_true(
    NOT has_function_privilege(
        'app_runtime', 'app.admin_set_platform_control(text, boolean, text)', 'EXECUTE'
    ),
    'app_runtime cannot set platform controls'
);

SET LOCAL ROLE app_admin;
SELECT set_config('app.access_mode', 'admin', true),
       set_config('app.current_user_id',
                  (SELECT id::text FROM _v WHERE key = 'user_admin'), true);
SELECT pg_temp.assert_true(
    (SELECT count(*) FROM platform_controls) = 1,
    'platform admin can read platform_controls'
);
SELECT pg_temp.assert_true(
    (SELECT enabled FROM platform_controls WHERE key = 'upi_on_bills') = true,
    'UPI on bills starts enabled'
);
SELECT pg_temp.assert_true(
    (SELECT enabled
       FROM app.admin_set_platform_control('upi_on_bills', false, 'verification'))
    = false,
    'platform admin can switch UPI off'
);

-- A signed-in non-admin still cannot call the admin write function.
SELECT set_config('app.current_user_id',
                  (SELECT id::text FROM _v WHERE key = 'user_a'), true);
DO $$
BEGIN
    BEGIN
        PERFORM 1 FROM app.admin_set_platform_control(
            'upi_on_bills', true, 'not allowed'
        );
        RAISE EXCEPTION 'expected admin check to reject non-admin';
    EXCEPTION WHEN OTHERS THEN
        IF SQLERRM <> 'ACCESS_DENIED' THEN
            RAISE;
        END IF;
    END;
END
$$;

SET LOCAL ROLE app_runtime;
SELECT pg_temp.assert_true(
    app.platform_upi_on_bills_enabled() = false,
    'runtime sees the UPI switch off immediately'
);
DO $$
BEGIN
    BEGIN
        PERFORM 1 FROM platform_controls LIMIT 1;
        RAISE EXCEPTION 'expected runtime platform_controls access denial';
    EXCEPTION WHEN insufficient_privilege THEN
        NULL;
    END;
END
$$;

SET LOCAL ROLE app_admin;
SELECT set_config('app.current_user_id',
                  (SELECT id::text FROM _v WHERE key = 'user_admin'), true);
SELECT pg_temp.assert_true(
    (SELECT enabled
       FROM app.admin_set_platform_control('upi_on_bills', true, 'verification'))
    = true,
    'platform admin can switch UPI back on'
);

DO $$
BEGIN
    BEGIN
        PERFORM 1 FROM catalog_items LIMIT 1;
        RAISE EXCEPTION 'expected app_admin catalog_items denial';
    EXCEPTION WHEN insufficient_privilege THEN
        NULL;
    END;

    BEGIN
        PERFORM 1 FROM platform_item_blocks LIMIT 1;
        RAISE EXCEPTION 'expected app_admin platform_item_blocks denial';
    EXCEPTION WHEN insufficient_privilege THEN
        NULL;
    END;
END
$$;

SELECT pg_temp.assert_true(
    (SELECT merchant_id FROM app.admin_block_item(
        (SELECT id FROM _v WHERE key = 'item_a'),
        'prescription_drugs',
        'This item cannot be listed.',
        'verification'
    )) = (SELECT id FROM _v WHERE key = 'merchant_a'),
    'platform admin can block an item'
);
SELECT pg_temp.assert_true(
    (SELECT count(*)
       FROM app.admin_list_items(NULL, (SELECT id FROM _v WHERE key = 'merchant_a'),
                                  'blocked', 50, 0)) = 1,
    'item moderation list shows the blocked item'
);
SET LOCAL ROLE app_runtime;
SELECT pg_temp.assert_true(
    app.catalog_item_is_blocked((SELECT id FROM _v WHERE key = 'item_a')),
    'runtime sees the item as blocked'
);

SET LOCAL ROLE app_admin;
SELECT set_config('app.current_user_id',
                  (SELECT id::text FROM _v WHERE key = 'user_admin'), true);
SELECT pg_temp.assert_true(
    (SELECT lifted_at IS NOT NULL
       FROM app.admin_unblock_item((SELECT id FROM _v WHERE key = 'item_a'), 'verification'))
    = true,
    'platform admin can unblock an item'
);
SELECT pg_temp.assert_true(
    (SELECT count(*)
       FROM app.admin_shop_report(now() - interval '30 days', now(), 'Verify Shop A',
                                   'all', 100, 0)) = 1,
    'shop report returns the tenant'
);
SELECT pg_temp.assert_true(
    (SELECT count(*)
       FROM app.admin_item_report(now() - interval '30 days', now(), NULL,
                                   (SELECT id FROM _v WHERE key = 'merchant_a'),
                                   'all', 100, 0)) = 2,
    'item report returns both items'
);

ROLLBACK;
