-- 0057_order_status_db_functions.sql
-- Follow-up to 0056: PL/pgSQL bodies are text, so redefine every function
-- that still named the old order statuses (trial bonus counting,
-- pricing-finalization guards, booking-hold sweep, daily capacity) against
-- requested / accepted / cancelled. Bodies are otherwise unchanged from
-- their latest definitions (0015 / 0024 / 0022 / 0037).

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
       AND confirmed_at IS NOT NULL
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

CREATE OR REPLACE FUNCTION app.enforce_order_pricing_finalized()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF NEW.order_status = 'accepted' THEN
        IF EXISTS (
            SELECT 1
              FROM order_items oi
             WHERE oi.merchant_id = NEW.merchant_id
               AND oi.order_id = NEW.id
               AND (oi.is_price_finalized = false OR oi.unit_price_paise IS NULL)
        ) THEN
            RAISE EXCEPTION 'ORDER_PRICE_FINALIZATION_REQUIRED: All variable or ask-price items must have a finalized unit price before accepting order %', NEW.id
                USING ERRCODE = '23514';
        END IF;

        NEW.has_unfinalized_pricing := false;
    END IF;

    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION app.block_unfinalized_item_on_confirmed_order()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    v_order_status text;
BEGIN
    IF NEW.is_price_finalized = false OR NEW.unit_price_paise IS NULL THEN
        SELECT order_status INTO v_order_status
          FROM orders
         WHERE merchant_id = NEW.merchant_id
           AND id = NEW.order_id;

        IF v_order_status = 'accepted' THEN
            RAISE EXCEPTION 'ORDER_ITEM_MUST_BE_FINALIZED: Cannot attach unfinalized pricing to order % in status %', NEW.order_id, v_order_status
                USING ERRCODE = '23514';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION app.release_expired_booking_holds()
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
       );
    GET DIAGNOSTICS affected = ROW_COUNT;
    RETURN affected;
END;
$$;

REVOKE ALL ON FUNCTION app.release_expired_booking_holds() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.release_expired_booking_holds() TO app_worker;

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
       AND o.order_status <> 'cancelled'
       AND (p_exclude_order_item IS NULL OR oi.id <> p_exclude_order_item);
$$;

REVOKE ALL ON FUNCTION app.daily_capacity_used(uuid, uuid, date, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.daily_capacity_used(uuid, uuid, date, uuid) TO app_runtime;

-- Partial index from 0006 still predicates on the old status names.
DROP INDEX orders_unpaid_idx;
CREATE INDEX orders_unpaid_idx
    ON orders (merchant_id, payment_status)
    WHERE order_status <> 'cancelled';
