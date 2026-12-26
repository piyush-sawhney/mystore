-- 0069_admin_quarterly_accepted_orders.sql
--
-- Founder console Shops list: per-shop accepted-order count for the current
-- quarter (Asia/Kolkata), shown for trial/micro-free shops and used by the
-- near_cap attention filter. Aggregate-only SECURITY DEFINER resolver for
-- the same reason as 0047/0049/0062 - app_admin has no grants on orders
-- (0010: metadata + billing only), so the service cannot count orders
-- directly; doing so fails with permission denied and the Shops screen
-- returns 500.

CREATE OR REPLACE FUNCTION app.admin_quarterly_accepted_orders()
RETURNS TABLE (merchant_id uuid, quarterly_accepted_orders bigint)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
    SELECT o.merchant_id, count(*)
    FROM orders o
    WHERE o.order_status = 'accepted'
      AND o.accepted_at >= date_trunc('quarter', now() AT TIME ZONE 'Asia/Kolkata')
                                   AT TIME ZONE 'Asia/Kolkata'
    GROUP BY o.merchant_id;
$$;

REVOKE ALL ON FUNCTION app.admin_quarterly_accepted_orders() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.admin_quarterly_accepted_orders() TO app_admin;
