-- 0024_canonical_item_vocabulary.sql
-- One-time vocabulary rename to the product model:
--   * timing_mode         none | date_window | exact_slot   (was scheduling_mode)
--   * billing_cadence     one_time | recurring               (generated)
--     recurring_interval  daily | weekly | monthly | quarterly | yearly
--   * track_inventory     (was track_stock)
--   * fulfillment_type    physical | service | digital      (was item_type)
--   * slot_bookings       (was order_bookings)
--   * pricing_mode        fixed | starts_from | ask_price
--
-- The app has never been deployed, so old values are migrated in place and the
-- historical migrations keep their original names.

BEGIN;

-- ---------------------------------------------------------------------------
-- catalog_items
-- ---------------------------------------------------------------------------
ALTER TABLE catalog_items RENAME COLUMN scheduling_mode TO timing_mode;
ALTER TABLE catalog_items RENAME COLUMN track_stock TO track_inventory;
ALTER TABLE catalog_items RENAME COLUMN item_type TO fulfillment_type;
ALTER TABLE catalog_items RENAME COLUMN billing_cycle TO recurring_interval;
ALTER TABLE catalog_items ALTER COLUMN recurring_interval DROP DEFAULT;
ALTER TABLE catalog_items ALTER COLUMN recurring_interval DROP NOT NULL;
UPDATE catalog_items SET recurring_interval = NULL WHERE recurring_interval = 'one_time';

ALTER TABLE catalog_items
    ADD COLUMN billing_cadence text GENERATED ALWAYS AS (
        CASE WHEN recurring_interval IS NULL THEN 'one_time' ELSE 'recurring' END
    ) STORED;

ALTER TABLE catalog_items DROP CONSTRAINT catalog_items_billing_cycle_check;
ALTER TABLE catalog_items ADD CONSTRAINT catalog_items_recurring_interval_values
    CHECK (
        recurring_interval IS NULL
        OR recurring_interval IN ('daily', 'weekly', 'monthly', 'quarterly', 'yearly')
    );

ALTER TABLE catalog_items DROP CONSTRAINT catalog_items_scheduling_mode_check;
UPDATE catalog_items
   SET timing_mode = 'date_window'
 WHERE timing_mode IN ('preferred_time', 'fixed_schedule', 'date_range');
ALTER TABLE catalog_items ADD CONSTRAINT catalog_items_timing_mode_values
    CHECK (timing_mode IN ('none', 'date_window', 'exact_slot'));

ALTER TABLE catalog_items DROP CONSTRAINT catalog_items_exact_slot_duration;
ALTER TABLE catalog_items ADD CONSTRAINT catalog_items_exact_slot_duration
    CHECK (timing_mode <> 'exact_slot' OR duration_mins IS NOT NULL);

ALTER TABLE catalog_items DROP CONSTRAINT catalog_items_item_type_check;
UPDATE catalog_items SET fulfillment_type = 'service' WHERE fulfillment_type = 'custom';
ALTER TABLE catalog_items ADD CONSTRAINT catalog_items_fulfillment_type_values
    CHECK (fulfillment_type IN ('physical', 'service', 'digital'));

ALTER TABLE catalog_items DROP CONSTRAINT catalog_items_pricing_mode_check;
ALTER TABLE catalog_items DROP CONSTRAINT catalog_items_pricing_mode_value;
UPDATE catalog_items SET pricing_mode = 'starts_from' WHERE pricing_mode = 'starting_from';
UPDATE catalog_items SET pricing_mode = 'ask_price' WHERE pricing_mode = 'on_request';
ALTER TABLE catalog_items ADD CONSTRAINT catalog_items_pricing_mode_values
    CHECK (pricing_mode IN ('fixed', 'starts_from', 'ask_price'));
ALTER TABLE catalog_items ADD CONSTRAINT catalog_items_pricing_mode_value
    CHECK (
        (pricing_mode = 'ask_price' AND base_price_paise IS NULL)
        OR (
            pricing_mode IN ('fixed', 'starts_from')
            AND base_price_paise IS NOT NULL
            AND base_price_paise >= 0
        )
    );

-- ---------------------------------------------------------------------------
-- catalog_item_variants
-- ---------------------------------------------------------------------------
ALTER TABLE catalog_item_variants RENAME COLUMN billing_cycle TO recurring_interval;
ALTER TABLE catalog_item_variants DROP CONSTRAINT catalog_item_variants_billing_cycle_check;
ALTER TABLE catalog_item_variants ADD CONSTRAINT catalog_item_variants_recurring_interval_values
    CHECK (
        recurring_interval IS NULL
        OR recurring_interval IN ('daily', 'weekly', 'monthly', 'quarterly', 'yearly')
    );

-- ---------------------------------------------------------------------------
-- order_items (snapshots)
-- ---------------------------------------------------------------------------
-- Invoiced orders lock their items; a vocabulary migration is not a business
-- edit, so the guard is paused for exactly this block.
ALTER TABLE order_items DISABLE TRIGGER order_items_invoice_immutable;
ALTER TABLE order_items RENAME COLUMN billing_cycle TO recurring_interval;
ALTER TABLE order_items ALTER COLUMN recurring_interval DROP DEFAULT;
ALTER TABLE order_items ALTER COLUMN recurring_interval DROP NOT NULL;
UPDATE order_items SET recurring_interval = NULL WHERE recurring_interval = 'one_time';

ALTER TABLE order_items DROP CONSTRAINT order_items_billing_cycle_check;
ALTER TABLE order_items ADD CONSTRAINT order_items_recurring_interval_values
    CHECK (
        recurring_interval IS NULL
        OR recurring_interval IN ('daily', 'weekly', 'monthly', 'quarterly', 'yearly')
    );

ALTER TABLE order_items DROP CONSTRAINT order_items_timing_mode_values;
UPDATE order_items
   SET timing_mode_snapshot = 'date_window'
 WHERE timing_mode_snapshot IN ('preferred_time', 'fixed_schedule', 'date_range');
ALTER TABLE order_items ADD CONSTRAINT order_items_timing_mode_values
    CHECK (timing_mode_snapshot IN ('none', 'date_window', 'exact_slot'));

ALTER TABLE order_items DROP CONSTRAINT chk_order_items_pricing_mode_enum;
ALTER TABLE order_items DROP CONSTRAINT chk_order_items_price_finalization;
UPDATE order_items SET pricing_mode_snapshot = 'starts_from' WHERE pricing_mode_snapshot = 'starting_from';
UPDATE order_items SET pricing_mode_snapshot = 'ask_price' WHERE pricing_mode_snapshot = 'on_request';
ALTER TABLE order_items ADD CONSTRAINT chk_order_items_pricing_mode_enum
    CHECK (pricing_mode_snapshot IN ('fixed', 'starts_from', 'ask_price'));
ALTER TABLE order_items ADD CONSTRAINT chk_order_items_price_finalization
    CHECK (
        (
            is_price_finalized = true
            AND unit_price_paise IS NOT NULL AND unit_price_paise >= 0
            AND line_total_paise IS NOT NULL AND line_total_paise >= 0
        )
        OR (
            is_price_finalized = false
            AND (
                (pricing_mode_snapshot = 'ask_price'
                    AND unit_price_paise IS NULL AND line_total_paise IS NULL)
                OR (pricing_mode_snapshot = 'starts_from'
                    AND unit_price_paise IS NOT NULL AND unit_price_paise >= 0)
            )
        )
    );

ALTER TABLE order_items ENABLE TRIGGER order_items_invoice_immutable;

-- ---------------------------------------------------------------------------
-- recurring_plans
-- ---------------------------------------------------------------------------
ALTER TABLE recurring_plans RENAME COLUMN billing_cycle TO recurring_interval;
ALTER TABLE recurring_plans DROP CONSTRAINT recurring_plans_billing_cycle_check;
ALTER TABLE recurring_plans ADD CONSTRAINT recurring_plans_recurring_interval_values
    CHECK (recurring_interval IN ('daily', 'weekly', 'monthly', 'quarterly', 'yearly'));

-- ---------------------------------------------------------------------------
-- order_bookings -> slot_bookings
-- ---------------------------------------------------------------------------
ALTER TABLE order_bookings RENAME COLUMN scheduling_mode TO timing_mode;
UPDATE order_bookings
   SET timing_mode = 'date_window'
 WHERE timing_mode IN ('preferred_time', 'fixed_schedule', 'date_range');

ALTER TABLE order_bookings DROP CONSTRAINT order_bookings_scheduling_mode_check;
ALTER TABLE order_bookings ADD CONSTRAINT order_bookings_timing_mode_values
    CHECK (timing_mode IN ('date_window', 'exact_slot'));

ALTER TABLE order_bookings DROP CONSTRAINT order_bookings_exact_window;
ALTER TABLE order_bookings ADD CONSTRAINT order_bookings_exact_window
    CHECK (
        timing_mode NOT IN ('exact_slot', 'date_window')
        OR (starts_at IS NOT NULL AND ends_at IS NOT NULL)
    );

ALTER TABLE order_bookings RENAME TO slot_bookings;

-- PL/pgSQL bodies are text: recreate the one function that named the table.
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
            OR o.order_status IN ('declined', 'canceled')
       );
    GET DIAGNOSTICS affected = ROW_COUNT;
    RETURN affected;
END;
$$;

REVOKE ALL ON FUNCTION app.release_expired_booking_holds() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.release_expired_booking_holds() TO app_worker;

COMMIT;
