-- 0075_booking_hold_ttl.sql
-- A soft hold on a future slot must not live forever when the merchant never
-- acts on the storefront request. The hold expires after a configurable TTL
-- (default 60 minutes); accepting such an order later re-checks capacity.
--
-- The old zero-argument function is replaced so no ambiguous overload remains.

BEGIN;

DROP FUNCTION IF EXISTS app.release_expired_booking_holds();

CREATE OR REPLACE FUNCTION app.release_expired_booking_holds(p_ttl_minutes integer DEFAULT 60)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
DECLARE
    affected integer;
BEGIN
    UPDATE slot_bookings b
       SET booking_status = 'released'
      FROM orders o
     WHERE o.id = b.order_id
       AND o.merchant_id = b.merchant_id
       AND b.booking_status = 'soft_held'
       AND (
            (b.starts_at IS NOT NULL AND b.starts_at < now())
            OR o.order_status = 'cancelled'
            OR b.created_at
               < now() - (GREATEST(COALESCE(p_ttl_minutes, 60), 1) * interval '1 minute')
       );
    GET DIAGNOSTICS affected = ROW_COUNT;
    RETURN affected;
END;
$$;

REVOKE ALL ON FUNCTION app.release_expired_booking_holds(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.release_expired_booking_holds(integer) TO app_worker;

COMMIT;
