-- 0015_variable_pricing_finalization.sql
-- Variable pricing (fixed | starting_from | on_request) with a strict
-- free-vs-unpriced distinction and a confirm-to-finalize gate:
--   * fixed        -> base_price_paise NOT NULL (0 = genuinely free)
--   * starting_from-> base_price_paise NOT NULL (estimate only)
--   * on_request   -> base_price_paise IS NULL (never rendered as ₹0)
-- Orders may be requested with unfinalized lines, but can only move to
-- confirmed / in_progress / completed once every line has an exact price.

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. catalog_items: on_request must never carry a price.
-- ---------------------------------------------------------------------------
-- Older rows may have stored a price next to on_request; the price is not a
-- real quote, so it is cleared rather than silently treated as free.
UPDATE catalog_items
   SET base_price_paise = NULL
 WHERE pricing_mode = 'on_request'
   AND base_price_paise IS NOT NULL;

ALTER TABLE catalog_items
    DROP CONSTRAINT IF EXISTS catalog_items_fixed_price_required;

ALTER TABLE catalog_items
    DROP CONSTRAINT IF EXISTS catalog_items_pricing_mode_value;

ALTER TABLE catalog_items
    ADD CONSTRAINT catalog_items_pricing_mode_value
        CHECK (
            (pricing_mode = 'on_request' AND base_price_paise IS NULL)
            OR
            (pricing_mode IN ('fixed', 'starting_from')
             AND base_price_paise IS NOT NULL
             AND base_price_paise >= 0)
        );

-- ---------------------------------------------------------------------------
-- 2. order_items: pricing snapshot + explicit finalization flag.
-- ---------------------------------------------------------------------------
ALTER TABLE order_items
    ADD COLUMN IF NOT EXISTS pricing_mode_snapshot text NOT NULL DEFAULT 'fixed',
    ADD COLUMN IF NOT EXISTS is_price_finalized boolean NOT NULL DEFAULT true,
    ALTER COLUMN unit_price_paise DROP NOT NULL,
    ALTER COLUMN line_total_paise DROP NOT NULL;

ALTER TABLE order_items
    DROP CONSTRAINT IF EXISTS chk_order_items_pricing_mode_enum,
    DROP CONSTRAINT IF EXISTS chk_order_items_price_finalization;

ALTER TABLE order_items
    ADD CONSTRAINT chk_order_items_pricing_mode_enum
        CHECK (pricing_mode_snapshot IN ('fixed', 'starting_from', 'on_request')),
    ADD CONSTRAINT chk_order_items_price_finalization
        CHECK (
            -- Finalized line: exact non-negative unit price and line total.
            (
                is_price_finalized = true
                AND unit_price_paise IS NOT NULL
                AND unit_price_paise >= 0
                AND line_total_paise IS NOT NULL
                AND line_total_paise >= 0
            )
            OR
            -- Unfinalized line (only valid while the order is 'requested'):
            -- on_request has no price at all; starting_from keeps its estimate.
            (
                is_price_finalized = false
                AND (
                    (pricing_mode_snapshot = 'on_request'
                     AND unit_price_paise IS NULL
                     AND line_total_paise IS NULL)
                    OR
                    (pricing_mode_snapshot = 'starting_from'
                     AND unit_price_paise IS NOT NULL
                     AND unit_price_paise >= 0)
                )
            )
        );

CREATE INDEX IF NOT EXISTS idx_order_items_unfinalized
    ON order_items (merchant_id, order_id)
    WHERE is_price_finalized = false;

-- ---------------------------------------------------------------------------
-- 3. orders: denormalized flag for O(1) UPI gating on the Digital Parchi.
-- ---------------------------------------------------------------------------
ALTER TABLE orders
    ADD COLUMN IF NOT EXISTS has_unfinalized_pricing boolean NOT NULL DEFAULT false;

ALTER TABLE orders
    DROP CONSTRAINT IF EXISTS chk_orders_confirmed_pricing_finalized;

ALTER TABLE orders
    ADD CONSTRAINT chk_orders_confirmed_pricing_finalized
        CHECK (
            order_status NOT IN ('confirmed', 'in_progress', 'completed')
            OR has_unfinalized_pricing = false
        );

-- ---------------------------------------------------------------------------
-- 4. Confirm-to-finalize guard on orders.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.enforce_order_pricing_finalized()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF NEW.order_status IN ('confirmed', 'in_progress', 'completed') THEN
        IF EXISTS (
            SELECT 1
              FROM order_items oi
             WHERE oi.merchant_id = NEW.merchant_id
               AND oi.order_id = NEW.id
               AND (oi.is_price_finalized = false OR oi.unit_price_paise IS NULL)
        ) THEN
            RAISE EXCEPTION 'ORDER_PRICE_FINALIZATION_REQUIRED: All variable or ask-price items must have a finalized unit price before confirming order %', NEW.id
                USING ERRCODE = '23514';
        END IF;

        NEW.has_unfinalized_pricing := false;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_orders_enforce_pricing_finalized ON orders;
CREATE TRIGGER trg_orders_enforce_pricing_finalized
    BEFORE INSERT OR UPDATE OF order_status, has_unfinalized_pricing
    ON orders
    FOR EACH ROW
    EXECUTE FUNCTION app.enforce_order_pricing_finalized();

-- ---------------------------------------------------------------------------
-- 5. Never attach an unfinalized line to an already-confirmed order.
-- ---------------------------------------------------------------------------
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

        IF v_order_status IN ('confirmed', 'in_progress', 'completed') THEN
            RAISE EXCEPTION 'ORDER_ITEM_MUST_BE_FINALIZED: Cannot attach unfinalized pricing to order % in status %', NEW.order_id, v_order_status
                USING ERRCODE = '23514';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_order_items_block_unfinalized ON order_items;
CREATE TRIGGER trg_order_items_block_unfinalized
    BEFORE INSERT OR UPDATE OF is_price_finalized, unit_price_paise
    ON order_items
    FOR EACH ROW
    EXECUTE FUNCTION app.block_unfinalized_item_on_confirmed_order();

COMMIT;
