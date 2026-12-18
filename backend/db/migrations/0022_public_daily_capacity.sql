-- 0022_public_daily_capacity.sql
-- Storefront reads may only see their own order_items (RLS), so a capacity
-- count across orders has to go through a narrow definer function. Used by the
-- public date-window picker and by order creation when enforcing
-- catalog_items.daily_capacity_limit.

CREATE OR REPLACE FUNCTION app.daily_capacity_used(
    p_merchant_id uuid,
    p_catalog_item_id uuid,
    p_day date,
    p_exclude_order_item uuid DEFAULT NULL
)
RETURNS integer
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = pg_catalog, public, app
AS $$
    SELECT count(*)::integer
      FROM order_items oi
      JOIN orders o ON o.id = oi.order_id AND o.merchant_id = oi.merchant_id
     WHERE oi.merchant_id = p_merchant_id
       AND oi.catalog_item_id = p_catalog_item_id
       AND oi.preferred_date = p_day
       AND o.order_status NOT IN ('declined', 'canceled')
       AND (p_exclude_order_item IS NULL OR oi.id <> p_exclude_order_item);
$$;

REVOKE ALL ON FUNCTION app.daily_capacity_used(uuid, uuid, date, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.daily_capacity_used(uuid, uuid, date, uuid) TO app_runtime;
