-- 0060_accepted_canonical.sql
--
-- Orders have exactly three statuses (requested / accepted / cancelled,
-- since 0056). This migration removes the remaining "confirmed" vocabulary
-- from stored names so the schema matches the API:
--   orders.confirmed_at -> accepted_at
--   merchant_usage_snapshots.orders_confirmed_* -> orders_accepted_*
--   billing_plans.limits key max_monthly_confirmed_orders -> ..._accepted_...
--   merchants.settings message_templates keys order_confirmed ->
--   order_accepted and order_declined -> order_cancelled (when unset)
-- Functions that referenced the old names are recreated below.

ALTER TABLE orders
    RENAME COLUMN confirmed_at TO accepted_at;

ALTER TABLE orders
    RENAME CONSTRAINT chk_orders_confirmed_pricing_finalized
    TO chk_orders_accepted_pricing_finalized;

ALTER TABLE merchant_usage_snapshots
    RENAME COLUMN orders_confirmed_total TO orders_accepted_total;

ALTER TABLE merchant_usage_snapshots
    RENAME COLUMN orders_confirmed_30d TO orders_accepted_30d;

UPDATE billing_plans
   SET default_limits = (default_limits - 'max_monthly_confirmed_orders')
       || jsonb_build_object(
           'max_monthly_accepted_orders',
           default_limits -> 'max_monthly_confirmed_orders')
 WHERE default_limits ? 'max_monthly_confirmed_orders';

UPDATE merchants
   SET settings = jsonb_set(
       settings,
       '{message_templates}',
       ((settings -> 'message_templates') - 'order_declined' - 'order_confirmed')
       || CASE
           WHEN settings -> 'message_templates' ? 'order_confirmed'
           THEN jsonb_build_object(
               'order_accepted',
               settings -> 'message_templates' -> 'order_confirmed')
           ELSE '{}'::jsonb
       END
       || CASE
           WHEN settings -> 'message_templates' ? 'order_declined'
               AND NOT (settings -> 'message_templates' ? 'order_cancelled')
           THEN jsonb_build_object(
               'order_cancelled',
               settings -> 'message_templates' -> 'order_declined')
           ELSE '{}'::jsonb
       END)
 WHERE settings ? 'message_templates'
   AND ((settings -> 'message_templates') ? 'order_confirmed'
       OR (settings -> 'message_templates') ? 'order_declined');

CREATE OR REPLACE FUNCTION app.admin_daily_series()
RETURNS TABLE (day date, new_shops bigint, revenue_paise bigint, orders bigint)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
    WITH days AS (
        SELECT generate_series(current_date - 29, current_date, interval '1 day')::date AS day
    ),
    shop_stats AS (
        SELECT created_at::date AS day, count(*) AS c
        FROM merchants
        WHERE created_at >= current_date - 29
        GROUP BY 1
    ),
    revenue_stats AS (
        SELECT COALESCE(paid_at, created_at)::date AS day, sum(gross_amount_paise) AS amount
        FROM billing_invoices
        WHERE status = 'paid'
          AND COALESCE(paid_at, created_at) >= current_date - 29
        GROUP BY 1
    ),
    order_stats AS (
        SELECT accepted_at::date AS day, count(*) AS c
        FROM orders
        WHERE accepted_at >= current_date - 29
        GROUP BY 1
    )
    SELECT d.day,
           COALESCE(s.c, 0),
           COALESCE(r.amount, 0),
           COALESCE(o.c, 0)
    FROM days d
    LEFT JOIN shop_stats s USING (day)
    LEFT JOIN revenue_stats r USING (day)
    LEFT JOIN order_stats o USING (day)
    ORDER BY d.day;
$$;

CREATE OR REPLACE FUNCTION app.admin_growth_metrics()
RETURNS TABLE (cohort_size integer, activated integer, weekly_habit integer)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
    WITH cohort AS (
        SELECT m.id, m.created_at
        FROM merchants m
        WHERE m.created_at >= now() - interval '90 days'
    ), scored AS (
        SELECT c.id,
               (SELECT count(*) FROM orders o
                 WHERE o.merchant_id = c.id
                   AND o.accepted_at IS NOT NULL
                   AND o.accepted_at <= c.created_at + interval '30 days'
               ) AS orders_30d
        FROM cohort c
    ), activated AS (
        SELECT id FROM scored WHERE orders_30d >= 10
    )
    SELECT (SELECT count(*)::integer FROM cohort),
           (SELECT count(*)::integer FROM activated),
           (SELECT count(*)::integer FROM activated a
             WHERE (
                (SELECT count(*) FROM orders o
                  WHERE o.merchant_id = a.id
                    AND o.accepted_at IS NOT NULL
                    AND o.accepted_at >= now() - interval '7 days')
                + (SELECT count(*) FROM slot_bookings b
                    WHERE b.merchant_id = a.id
                      AND b.created_at >= now() - interval '7 days'
                      AND b.booking_status IN ('confirmed', 'completed'))
             ) >= 3);
$$;

CREATE OR REPLACE FUNCTION app.admin_platform_stats()
RETURNS TABLE (
    shops_total bigint,
    shops_active bigint,
    shops_suspended bigint,
    shops_new_30d bigint,
    trial_shops bigint,
    micro_shops bigint,
    base_qtr_shops bigint,
    base_yr_shops bigint,
    paying_shops bigint,
    trialing_shops bigint,
    grace_period_shops bigint,
    trials_ending_7d bigint,
    orders_total bigint,
    gmv_total_paise bigint,
    active_items bigint,
    revenue_30d_paise bigint,
    revenue_total_paise bigint
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
    SELECT
        (SELECT count(*) FROM merchants),
        (SELECT count(*) FROM merchants WHERE status = 'active'),
        (SELECT count(*) FROM merchants WHERE status = 'suspended'),
        (SELECT count(*) FROM merchants WHERE created_at >= now() - interval '30 days'),
        (SELECT count(*) FROM merchant_subscriptions WHERE plan_code = 'trial_90_plus_90'),
        (SELECT count(*) FROM merchant_subscriptions WHERE plan_code = 'micro_free'),
        (SELECT count(*) FROM merchant_subscriptions WHERE plan_code = 'base_qtr_v1'),
        (SELECT count(*) FROM merchant_subscriptions WHERE plan_code = 'base_yr_v1'),
        (SELECT count(*) FROM merchant_subscriptions
          WHERE plan_code IN ('base_qtr_v1', 'base_yr_v1') AND status = 'active'),
        (SELECT count(*) FROM merchant_subscriptions WHERE status = 'trialing'),
        (SELECT count(*) FROM merchant_subscriptions WHERE status = 'grace_period'),
        (SELECT count(*) FROM merchant_subscriptions
          WHERE status = 'trialing'
            AND trial_ends_at BETWEEN now() AND now() + interval '7 days'),
        (SELECT COALESCE(sum(orders_accepted_total), 0) FROM merchant_usage_snapshots),
        (SELECT COALESCE(sum(gmv_paise_total), 0) FROM merchant_usage_snapshots),
        (SELECT COALESCE(sum(active_items), 0) FROM merchant_usage_snapshots),
        (SELECT COALESCE(sum(gross_amount_paise), 0) FROM billing_invoices
          WHERE status = 'paid'
            AND COALESCE(paid_at, created_at) >= now() - interval '30 days'),
        (SELECT COALESCE(sum(gross_amount_paise), 0) FROM billing_invoices
          WHERE status = 'paid');
$$;

CREATE OR REPLACE FUNCTION app.grant_trial_bonus(p_merchant_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
DECLARE
    bonus_days integer;
    bonus_orders integer;
    accepted_count bigint;
BEGIN
    IF app.access_mode() <> 'workspace' THEN
        RAISE EXCEPTION 'ACCESS_DENIED';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM merchant_members
        WHERE merchant_id = p_merchant_id
          AND user_id = app.current_user_id()
          AND is_active = true
    ) THEN
        RAISE EXCEPTION 'NOT_WORKSPACE_MEMBER';
    END IF;

    SELECT trial_bonus_days, trial_bonus_orders
      INTO bonus_days, bonus_orders
      FROM platform_billing_config WHERE id;

    SELECT count(*) INTO accepted_count
      FROM orders
     WHERE merchant_id = p_merchant_id
       AND accepted_at IS NOT NULL
       AND order_status = 'accepted';

    IF accepted_count >= bonus_orders THEN
        UPDATE merchant_subscriptions
           SET trial_ends_at = GREATEST(trial_ends_at, now())
                               + make_interval(days => bonus_days),
               trial_bonus_granted_at = now()
         WHERE merchant_id = p_merchant_id
           AND plan_code = 'trial_90_plus_90'
           AND trial_bonus_granted_at IS NULL;
    END IF;
END;
$$;

-- Closed shops stay browsable: the public role must be able to read the
-- storefront row (is_live=false) to render the closed notice. Ordering is
-- refused at submission in the service layer, and suspended merchants are
-- still resolved as 404 by app.resolve_slug.
DROP POLICY merchant_storefronts_public_select ON merchant_storefronts;
CREATE POLICY merchant_storefronts_public_select ON merchant_storefronts
    FOR SELECT USING (
        merchant_id = app.current_merchant_id()
        AND app.access_mode() = 'public_storefront'
    );

-- Stock-move reason vocabulary follows the status rename, historical rows
-- included, so reports filtering on reason see one spelling.
ALTER TABLE catalog_stock_movements
    DROP CONSTRAINT catalog_stock_movements_reason_check;

UPDATE catalog_stock_movements
   SET reason = 'order_accepted'
 WHERE reason = 'order_confirmed';

ALTER TABLE catalog_stock_movements
    ADD CONSTRAINT catalog_stock_movements_reason_check
    CHECK (reason IN (
        'initial_stock', 'restock', 'order_accepted', 'order_canceled',
        'manual_adjustment'));
