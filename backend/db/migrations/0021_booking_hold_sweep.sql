-- 0021_booking_hold_sweep.sql
-- Free slots held by requests that will never be confirmed.
--
-- The worker has no write access to orders/order_bookings (by design), so the
-- sweep lives in a narrow SECURITY DEFINER function, like invite expiry.
-- Only soft holds are touched: past slots and lines whose order is already
-- declined/canceled. Confirmed bookings are never released here.

CREATE OR REPLACE FUNCTION app.release_expired_booking_holds()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
DECLARE
    affected integer;
BEGIN
    UPDATE order_bookings b
       SET booking_status = 'released'
      FROM orders o
     WHERE o.id = b.order_id
       AND o.merchant_id = b.merchant_id
       AND b.booking_status = 'soft_held'
       AND (
            (b.starts_at IS NOT NULL AND b.starts_at < now())
            OR o.order_status IN ('declined', 'canceled')
       );
    GET DIAGNOSTICS affected = ROW_COUNT;
    RETURN affected;
END;
$$;

REVOKE ALL ON FUNCTION app.release_expired_booking_holds() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.release_expired_booking_holds() TO app_worker;
