-- 0018_generic_bookings_and_slots.sql
-- Progressive booking layer on top of the existing catalog/order booking model:
--   * booking_resources  - schedule/capacity pools (solo default = 1 invisible pool)
--   * catalog_items      - resource pool, seat vs consecutive-duration quantity
--   * modifier options   - extra duration
--   * order_items        - timing snapshots (exact slot / date window)
--   * order_bookings     - resource + seats, so overlapping services share a pool
--   * blocked times      - optionally scoped to one resource
-- Existing scheduling_mode values stay the source of truth:
--   none -> 'none', preferred_time/date_range -> date window, exact_slot -> exact.

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Resource / schedule pools.
-- ---------------------------------------------------------------------------
CREATE TABLE booking_resources (
    id                    uuid PRIMARY KEY DEFAULT uuidv7(),
    merchant_id           uuid NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
    name                  varchar(80) NOT NULL DEFAULT 'Main Schedule',
    max_capacity          integer NOT NULL DEFAULT 1
                          CHECK (max_capacity BETWEEN 1 AND 500),
    slot_step_minutes     integer NOT NULL DEFAULT 15
                          CHECK (slot_step_minutes IN (5, 10, 15, 20, 30, 45, 60)),
    weekly_hours_override jsonb,
    is_active             boolean NOT NULL DEFAULT true,
    created_at            timestamptz NOT NULL DEFAULT now(),
    updated_at            timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT booking_resources_unique_id UNIQUE (merchant_id, id),
    CONSTRAINT booking_resources_unique_name UNIQUE (merchant_id, name)
);

CREATE INDEX booking_resources_merchant_idx
    ON booking_resources (merchant_id, is_active);

-- Every existing exact-slot shop gets its invisible solo pool.
INSERT INTO booking_resources (merchant_id, name, max_capacity)
SELECT ci.merchant_id, 'Main Schedule',
       GREATEST(1, MAX(ci.max_bookings_per_slot))
  FROM catalog_items ci
  JOIN merchants m ON m.id = ci.merchant_id
 WHERE ci.scheduling_mode = 'exact_slot'
 GROUP BY ci.merchant_id
ON CONFLICT (merchant_id, name) DO NOTHING;

-- ---------------------------------------------------------------------------
-- 2. Catalog extensions.
-- ---------------------------------------------------------------------------
ALTER TABLE catalog_items
    ADD COLUMN IF NOT EXISTS resource_id uuid,
    ADD COLUMN IF NOT EXISTS quantity_mode text NOT NULL DEFAULT 'seats',
    ADD COLUMN IF NOT EXISTS max_qty_per_order integer,
    ADD COLUMN IF NOT EXISTS daily_capacity_limit integer;

ALTER TABLE catalog_items
    DROP CONSTRAINT IF EXISTS catalog_items_quantity_mode_values,
    DROP CONSTRAINT IF EXISTS catalog_items_max_qty_positive,
    DROP CONSTRAINT IF EXISTS catalog_items_daily_capacity_positive,
    DROP CONSTRAINT IF EXISTS catalog_items_resource_fk;

ALTER TABLE catalog_items
    ADD CONSTRAINT catalog_items_quantity_mode_values
        CHECK (quantity_mode IN ('seats', 'consecutive_duration')),
    ADD CONSTRAINT catalog_items_max_qty_positive
        CHECK (max_qty_per_order IS NULL OR max_qty_per_order >= 1),
    ADD CONSTRAINT catalog_items_daily_capacity_positive
        CHECK (daily_capacity_limit IS NULL OR daily_capacity_limit >= 1),
    ADD CONSTRAINT catalog_items_resource_fk
        FOREIGN KEY (merchant_id, resource_id)
        REFERENCES booking_resources (merchant_id, id)
        ON DELETE RESTRICT;

UPDATE catalog_items i
   SET resource_id = r.id
  FROM booking_resources r
 WHERE r.merchant_id = i.merchant_id
   AND i.scheduling_mode = 'exact_slot'
   AND i.resource_id IS NULL;

-- Extra duration from add-ons (e.g. +15 min head massage).
ALTER TABLE catalog_modifier_options
    ADD COLUMN IF NOT EXISTS extra_duration_mins integer NOT NULL DEFAULT 0;

ALTER TABLE catalog_modifier_options
    DROP CONSTRAINT IF EXISTS catalog_modifier_options_extra_duration;
ALTER TABLE catalog_modifier_options
    ADD CONSTRAINT catalog_modifier_options_extra_duration
        CHECK (extra_duration_mins BETWEEN 0 AND 360);

-- ---------------------------------------------------------------------------
-- 3. Order line timing snapshots (exact slot and date window).
-- ---------------------------------------------------------------------------
ALTER TABLE order_items
    ADD COLUMN IF NOT EXISTS timing_mode_snapshot text NOT NULL DEFAULT 'none',
    ADD COLUMN IF NOT EXISTS preferred_date date,
    ADD COLUMN IF NOT EXISTS preferred_window text,
    ADD COLUMN IF NOT EXISTS duration_mins_snapshot integer;

ALTER TABLE order_items
    DROP CONSTRAINT IF EXISTS order_items_timing_mode_values,
    DROP CONSTRAINT IF EXISTS order_items_preferred_window_values;

ALTER TABLE order_items
    ADD CONSTRAINT order_items_timing_mode_values
        CHECK (timing_mode_snapshot IN ('none', 'preferred_time', 'exact_slot', 'fixed_schedule', 'date_range')),
    ADD CONSTRAINT order_items_preferred_window_values
        CHECK (preferred_window IS NULL OR preferred_window IN ('morning', 'afternoon', 'evening', 'anytime'));

-- ---------------------------------------------------------------------------
-- 4. Booking ledger: one pool + seat count per booking.
-- ---------------------------------------------------------------------------
ALTER TABLE order_bookings
    ADD COLUMN IF NOT EXISTS resource_id uuid,
    ADD COLUMN IF NOT EXISTS seats_booked integer NOT NULL DEFAULT 1;

ALTER TABLE order_bookings
    DROP CONSTRAINT IF EXISTS order_bookings_seats_positive,
    DROP CONSTRAINT IF EXISTS order_bookings_resource_fk;

ALTER TABLE order_bookings
    ADD CONSTRAINT order_bookings_seats_positive CHECK (seats_booked >= 1),
    ADD CONSTRAINT order_bookings_resource_fk
        FOREIGN KEY (merchant_id, resource_id)
        REFERENCES booking_resources (merchant_id, id)
        ON DELETE RESTRICT;

UPDATE order_bookings b
   SET resource_id = r.id
  FROM booking_resources r
 WHERE r.merchant_id = b.merchant_id
   AND b.scheduling_mode = 'exact_slot'
   AND b.resource_id IS NULL;

-- Blocked times can scope to one pool; NULL keeps the shop-wide meaning.
ALTER TABLE merchant_blocked_times
    ADD COLUMN IF NOT EXISTS resource_id uuid;

ALTER TABLE merchant_blocked_times
    DROP CONSTRAINT IF EXISTS merchant_blocked_times_resource_fk;
ALTER TABLE merchant_blocked_times
    ADD CONSTRAINT merchant_blocked_times_resource_fk
        FOREIGN KEY (merchant_id, resource_id)
        REFERENCES booking_resources (merchant_id, id)
        ON DELETE CASCADE;

-- Faster overlap lookups for the capacity check.
CREATE INDEX IF NOT EXISTS order_bookings_resource_range_gist
    ON order_bookings USING gist (merchant_id, resource_id, slot_range)
    WHERE scheduling_mode = 'exact_slot'
      AND booking_status IN ('soft_held', 'confirmed')
      AND slot_range IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 5. RLS + grants.
-- ---------------------------------------------------------------------------
ALTER TABLE booking_resources ENABLE ROW LEVEL SECURITY;

CREATE POLICY booking_resources_workspace ON booking_resources
    FOR ALL
    USING (merchant_id = app.current_merchant_id() AND app.access_mode() = 'workspace')
    WITH CHECK (merchant_id = app.current_merchant_id() AND app.access_mode() = 'workspace');

CREATE POLICY booking_resources_public_select ON booking_resources
    FOR SELECT
    USING (
        merchant_id = app.current_merchant_id()
        AND app.access_mode() IN ('public_storefront', 'public_order')
    );

GRANT SELECT, INSERT, UPDATE, DELETE ON booking_resources TO app_runtime;
GRANT SELECT ON booking_resources TO app_worker;

CREATE TRIGGER booking_resources_set_updated_at
    BEFORE UPDATE ON booking_resources
    FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

COMMIT;
