-- 0004_catalog_and_scheduling.sql
-- Unified catalog: 2-level categories, 4-axis items, shared media, variants,
-- reusable modifiers, append-only stock ledger, blocked times.

CREATE TABLE catalog_categories (
    id          uuid PRIMARY KEY DEFAULT uuidv7(),
    merchant_id uuid NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
    parent_id   uuid,
    name        varchar(80) NOT NULL,
    slug        varchar(100) NOT NULL,
    description varchar(160),
    sort_order  integer NOT NULL DEFAULT 0,
    is_active   boolean NOT NULL DEFAULT true,
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT catalog_categories_unique_id UNIQUE (merchant_id, id),
    CONSTRAINT catalog_categories_unique_slug UNIQUE (merchant_id, slug),
    CONSTRAINT catalog_categories_not_self CHECK (parent_id IS DISTINCT FROM id),
    CONSTRAINT catalog_categories_parent_fk
        FOREIGN KEY (merchant_id, parent_id)
        REFERENCES catalog_categories (merchant_id, id)
        ON DELETE SET NULL (parent_id)
);

CREATE UNIQUE INDEX catalog_categories_parent_name_uq
    ON catalog_categories (merchant_id, parent_id, lower(btrim(name)))
    NULLS NOT DISTINCT;
CREATE INDEX catalog_categories_merchant_idx
    ON catalog_categories (merchant_id, sort_order, id);

CREATE TABLE catalog_items (
    id                    uuid PRIMARY KEY DEFAULT uuidv7(),
    merchant_id           uuid NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
    category_id           uuid,
    slug                  varchar(120) NOT NULL,
    name                  varchar(140) NOT NULL,
    description           text,
    highlights            jsonb NOT NULL DEFAULT '[]',
    customer_note_prompt  varchar(160),
    tags                  text[] NOT NULL DEFAULT '{}',
    visibility            text NOT NULL DEFAULT 'public'
                          CHECK (visibility IN ('public', 'internal', 'archived')),
    is_featured           boolean NOT NULL DEFAULT false,
    sort_order            integer NOT NULL DEFAULT 0,

    item_type             text NOT NULL DEFAULT 'physical'
                          CHECK (item_type IN ('physical', 'service', 'digital', 'custom')),
    pricing_mode          text NOT NULL DEFAULT 'fixed'
                          CHECK (pricing_mode IN ('fixed', 'starting_from', 'on_request')),
    billing_cycle         text NOT NULL DEFAULT 'one_time'
                          CHECK (billing_cycle IN ('one_time', 'daily', 'weekly', 'monthly', 'quarterly', 'yearly')),
    scheduling_mode       text NOT NULL DEFAULT 'none'
                          CHECK (scheduling_mode IN ('none', 'preferred_time', 'exact_slot', 'fixed_schedule', 'date_range')),

    base_price_paise      bigint CHECK (base_price_paise >= 0),
    compare_at_price_paise bigint CHECK (compare_at_price_paise >= 0),
    cost_price_paise      bigint CHECK (cost_price_paise >= 0),
    unit_label            varchar(40),
    min_order_qty         numeric(10, 2) NOT NULL DEFAULT 1 CHECK (min_order_qty > 0),
    max_order_qty         numeric(10, 2) CHECK (max_order_qty IS NULL OR max_order_qty >= min_order_qty),
    qty_step              numeric(10, 2) NOT NULL DEFAULT 1 CHECK (qty_step > 0),

    track_stock           boolean NOT NULL DEFAULT false,
    stock_qty             integer,
    low_stock_threshold   integer CHECK (low_stock_threshold IS NULL OR low_stock_threshold >= 0),
    is_out_of_stock       boolean NOT NULL DEFAULT false,
    fulfillment_modes     text[],

    duration_mins         integer CHECK (duration_mins IS NULL OR duration_mins > 0),
    buffer_mins           integer NOT NULL DEFAULT 0 CHECK (buffer_mins >= 0),
    max_bookings_per_slot integer NOT NULL DEFAULT 1 CHECK (max_bookings_per_slot >= 1),
    schedule_label        varchar(160),
    max_capacity          integer CHECK (max_capacity IS NULL OR max_capacity >= 1),
    custom_hours          jsonb,
    lead_time_mins        integer CHECK (lead_time_mins IS NULL OR lead_time_mins >= 0),
    max_advance_days      integer CHECK (max_advance_days IS NULL OR max_advance_days >= 1),

    digital_delivery_type text CHECK (digital_delivery_type IS NULL OR digital_delivery_type IN ('external_link', 'hosted_file')),
    digital_delivery_url  text,
    digital_file_key      text,
    digital_instructions  text,

    tax_rate_bps          integer CHECK (tax_rate_bps IS NULL OR tax_rate_bps BETWEEN 0 AND 10000),
    hsn_sac_code          varchar(16),
    is_tax_inclusive      boolean NOT NULL DEFAULT true,

    variant_options       jsonb NOT NULL DEFAULT '[]',
    created_at            timestamptz NOT NULL DEFAULT now(),
    updated_at            timestamptz NOT NULL DEFAULT now(),

    CONSTRAINT catalog_items_unique_id UNIQUE (merchant_id, id),
    CONSTRAINT catalog_items_unique_slug UNIQUE (merchant_id, slug),
    CONSTRAINT catalog_items_category_fk
        FOREIGN KEY (merchant_id, category_id)
        REFERENCES catalog_categories (merchant_id, id)
        ON DELETE SET NULL (category_id),
    CONSTRAINT catalog_items_fixed_price_required
        CHECK (pricing_mode NOT IN ('fixed', 'starting_from') OR base_price_paise IS NOT NULL),
    CONSTRAINT catalog_items_exact_slot_duration
        CHECK (scheduling_mode <> 'exact_slot' OR duration_mins IS NOT NULL),
    CONSTRAINT catalog_items_highlights_array
        CHECK (jsonb_typeof(highlights) = 'array' AND jsonb_array_length(highlights) <= 8),
    CONSTRAINT catalog_items_variant_options_array
        CHECK (jsonb_typeof(variant_options) = 'array' AND jsonb_array_length(variant_options) <= 3),
    CONSTRAINT catalog_items_tags_array
        CHECK (array_length(tags, 1) IS NULL OR array_length(tags, 1) <= 8),
    CONSTRAINT catalog_items_fulfillment_modes
        CHECK (fulfillment_modes IS NULL OR fulfillment_modes <@ ARRAY['at_my_place', 'at_your_place', 'online_remote']::text[])
);

CREATE INDEX catalog_items_merchant_visibility_idx
    ON catalog_items (merchant_id, visibility, sort_order, id);
CREATE INDEX catalog_items_category_idx
    ON catalog_items (merchant_id, category_id)
    WHERE category_id IS NOT NULL;
CREATE INDEX catalog_items_featured_idx
    ON catalog_items (merchant_id, sort_order, id)
    WHERE visibility = 'public' AND is_featured = true;
CREATE INDEX catalog_items_tags_gin
    ON catalog_items USING gin (tags);

CREATE TABLE catalog_item_media (
    id          uuid PRIMARY KEY DEFAULT uuidv7(),
    merchant_id uuid NOT NULL,
    item_id     uuid NOT NULL,
    media_key   text NOT NULL,
    alt_text    varchar(160),
    sort_order  integer NOT NULL DEFAULT 0,
    created_at  timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT catalog_item_media_unique_ref UNIQUE (merchant_id, item_id, id),
    CONSTRAINT catalog_item_media_item_fk
        FOREIGN KEY (merchant_id, item_id)
        REFERENCES catalog_items (merchant_id, id)
        ON DELETE CASCADE
);

CREATE INDEX catalog_item_media_item_idx
    ON catalog_item_media (merchant_id, item_id, sort_order, id);

CREATE TABLE catalog_item_variants (
    id                    uuid PRIMARY KEY DEFAULT uuidv7(),
    merchant_id           uuid NOT NULL,
    item_id               uuid NOT NULL,
    option1               varchar(80) NOT NULL,
    option2               varchar(80),
    option3               varchar(80),
    label                 varchar(260) NOT NULL,
    price_paise           bigint CHECK (price_paise >= 0),
    compare_at_price_paise bigint CHECK (compare_at_price_paise >= 0),
    cost_price_paise      bigint CHECK (cost_price_paise >= 0),
    duration_mins         integer CHECK (duration_mins IS NULL OR duration_mins > 0),
    billing_cycle         text CHECK (billing_cycle IS NULL OR billing_cycle IN ('one_time', 'daily', 'weekly', 'monthly', 'quarterly', 'yearly')),
    tax_rate_bps          integer CHECK (tax_rate_bps IS NULL OR tax_rate_bps BETWEEN 0 AND 10000),
    stock_qty             integer,
    low_stock_threshold   integer CHECK (low_stock_threshold IS NULL OR low_stock_threshold >= 0),
    is_out_of_stock       boolean NOT NULL DEFAULT false,
    media_id              uuid,
    is_active             boolean NOT NULL DEFAULT true,
    sort_order            integer NOT NULL DEFAULT 0,
    created_at            timestamptz NOT NULL DEFAULT now(),
    updated_at            timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT catalog_item_variants_unique_id UNIQUE (merchant_id, id),
    CONSTRAINT catalog_item_variants_options_uq
        UNIQUE NULLS NOT DISTINCT (item_id, option1, option2, option3),
    CONSTRAINT catalog_item_variants_option_gap
        CHECK (option3 IS NULL OR option2 IS NOT NULL),
    CONSTRAINT catalog_item_variants_item_fk
        FOREIGN KEY (merchant_id, item_id)
        REFERENCES catalog_items (merchant_id, id)
        ON DELETE CASCADE,
    CONSTRAINT catalog_item_variants_media_fk
        FOREIGN KEY (merchant_id, item_id, media_id)
        REFERENCES catalog_item_media (merchant_id, item_id, id)
        ON DELETE SET NULL (media_id)
);

CREATE INDEX catalog_item_variants_item_idx
    ON catalog_item_variants (merchant_id, item_id, sort_order, id);

CREATE TABLE catalog_modifier_groups (
    id             uuid PRIMARY KEY DEFAULT uuidv7(),
    merchant_id    uuid NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
    name           varchar(80) NOT NULL,
    selection_type text NOT NULL DEFAULT 'multiple'
                   CHECK (selection_type IN ('single', 'multiple')),
    is_required    boolean NOT NULL DEFAULT false,
    min_select     integer NOT NULL DEFAULT 0 CHECK (min_select >= 0),
    max_select     integer CHECK (max_select IS NULL OR max_select >= min_select),
    is_active      boolean NOT NULL DEFAULT true,
    created_at     timestamptz NOT NULL DEFAULT now(),
    updated_at     timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT catalog_modifier_groups_unique_id UNIQUE (merchant_id, id),
    CONSTRAINT catalog_modifier_groups_single_max
        CHECK (selection_type <> 'single' OR max_select = 1),
    CONSTRAINT catalog_modifier_groups_required_min
        CHECK (NOT is_required OR min_select >= 1)
);

CREATE TABLE catalog_modifier_options (
    id                uuid PRIMARY KEY DEFAULT uuidv7(),
    merchant_id       uuid NOT NULL,
    group_id          uuid NOT NULL,
    label             varchar(80) NOT NULL,
    price_delta_paise bigint NOT NULL DEFAULT 0 CHECK (price_delta_paise >= 0),
    is_active         boolean NOT NULL DEFAULT true,
    sort_order        integer NOT NULL DEFAULT 0,
    created_at        timestamptz NOT NULL DEFAULT now(),
    updated_at        timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT catalog_modifier_options_unique_ref UNIQUE (merchant_id, id),
    CONSTRAINT catalog_modifier_options_group_fk
        FOREIGN KEY (merchant_id, group_id)
        REFERENCES catalog_modifier_groups (merchant_id, id)
        ON DELETE CASCADE
);

CREATE INDEX catalog_modifier_options_group_idx
    ON catalog_modifier_options (merchant_id, group_id, sort_order, id);

CREATE TABLE catalog_item_modifier_groups (
    merchant_id uuid NOT NULL,
    item_id     uuid NOT NULL,
    group_id    uuid NOT NULL,
    sort_order  integer NOT NULL DEFAULT 0,
    PRIMARY KEY (item_id, group_id),
    CONSTRAINT catalog_item_modifier_groups_item_fk
        FOREIGN KEY (merchant_id, item_id)
        REFERENCES catalog_items (merchant_id, id)
        ON DELETE CASCADE,
    CONSTRAINT catalog_item_modifier_groups_group_fk
        FOREIGN KEY (merchant_id, group_id)
        REFERENCES catalog_modifier_groups (merchant_id, id)
        ON DELETE CASCADE
);

CREATE TABLE catalog_stock_movements (
    id                 uuid PRIMARY KEY DEFAULT uuidv7(),
    merchant_id        uuid NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
    item_id            uuid NOT NULL,
    variant_id         uuid,
    delta_qty          integer NOT NULL CHECK (delta_qty <> 0),
    balance_after      integer NOT NULL,
    reason             text NOT NULL
                       CHECK (reason IN ('initial_stock', 'restock', 'order_confirmed', 'order_canceled', 'manual_adjustment')),
    reference_order_id uuid,
    note               varchar(200),
    created_by         uuid REFERENCES users(id) ON DELETE SET NULL,
    created_at         timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT catalog_stock_movements_item_fk
        FOREIGN KEY (merchant_id, item_id)
        REFERENCES catalog_items (merchant_id, id)
        ON DELETE CASCADE,
    CONSTRAINT catalog_stock_movements_variant_fk
        FOREIGN KEY (merchant_id, variant_id)
        REFERENCES catalog_item_variants (merchant_id, id)
        ON DELETE CASCADE
);

CREATE INDEX catalog_stock_movements_item_idx
    ON catalog_stock_movements (merchant_id, item_id, variant_id, created_at DESC, id DESC);
CREATE INDEX catalog_stock_movements_order_idx
    ON catalog_stock_movements (merchant_id, reference_order_id)
    WHERE reference_order_id IS NOT NULL;

CREATE TABLE merchant_blocked_times (
    id          uuid PRIMARY KEY DEFAULT uuidv7(),
    merchant_id uuid NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
    starts_at   timestamptz NOT NULL,
    ends_at     timestamptz NOT NULL,
    reason      varchar(160),
    created_by  uuid REFERENCES users(id) ON DELETE SET NULL,
    created_at  timestamptz NOT NULL DEFAULT now(),
    blocked_range tstzrange GENERATED ALWAYS AS (tstzrange(starts_at, ends_at, '[)')) STORED,
    CONSTRAINT merchant_blocked_times_range CHECK (ends_at > starts_at)
);

CREATE INDEX merchant_blocked_times_range_gist
    ON merchant_blocked_times USING gist (merchant_id, blocked_range);
CREATE INDEX merchant_blocked_times_merchant_idx
    ON merchant_blocked_times (merchant_id, starts_at, ends_at);

-- ---------------------------------------------------------------------------
-- Two-level category depth invariant.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.enforce_category_depth()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    parent_parent uuid;
BEGIN
    IF NEW.parent_id IS NOT NULL THEN
        SELECT parent_id INTO parent_parent
        FROM catalog_categories
        WHERE merchant_id = NEW.merchant_id AND id = NEW.parent_id;

        IF parent_parent IS NOT NULL THEN
            RAISE EXCEPTION 'MAX_CATEGORY_DEPTH_2';
        END IF;

        IF EXISTS (
            SELECT 1 FROM catalog_categories
            WHERE merchant_id = NEW.merchant_id AND parent_id = NEW.id
        ) THEN
            RAISE EXCEPTION 'CATEGORY_HAS_CHILDREN';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER catalog_categories_depth
    BEFORE INSERT OR UPDATE OF parent_id ON catalog_categories
    FOR EACH ROW EXECUTE FUNCTION app.enforce_category_depth();

-- Simple -> variant stock migration invariant.
CREATE OR REPLACE FUNCTION app.clear_simple_stock_on_variants()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF jsonb_array_length(NEW.variant_options) > 0 THEN
        NEW.stock_qty := NULL;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER catalog_items_variant_stock_invariant
    BEFORE INSERT OR UPDATE OF variant_options, stock_qty ON catalog_items
    FOR EACH ROW EXECUTE FUNCTION app.clear_simple_stock_on_variants();

CREATE TRIGGER catalog_categories_set_updated_at
    BEFORE UPDATE ON catalog_categories
    FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER catalog_items_set_updated_at
    BEFORE UPDATE ON catalog_items
    FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER catalog_item_variants_set_updated_at
    BEFORE UPDATE ON catalog_item_variants
    FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER catalog_modifier_groups_set_updated_at
    BEFORE UPDATE ON catalog_modifier_groups
    FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER catalog_modifier_options_set_updated_at
    BEFORE UPDATE ON catalog_modifier_options
    FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
