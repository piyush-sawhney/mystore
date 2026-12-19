-- Per-option GST and inventory details for reusable add-ons, plus the order
-- snapshots needed to keep a line's tax split reproducible.

ALTER TABLE catalog_modifier_options
    ADD COLUMN tax_rate_bps integer,
    ADD COLUMN hsn_sac_code varchar(16),
    ADD COLUMN track_inventory boolean NOT NULL DEFAULT false,
    ADD COLUMN stock_qty integer,
    ADD COLUMN low_stock_threshold integer;

ALTER TABLE catalog_modifier_options
    ADD CONSTRAINT catalog_modifier_options_tax_rate
        CHECK (tax_rate_bps IS NULL OR (tax_rate_bps >= 0 AND tax_rate_bps <= 10000)),
    ADD CONSTRAINT catalog_modifier_options_stock_qty
        CHECK (stock_qty IS NULL OR stock_qty >= 0),
    ADD CONSTRAINT catalog_modifier_options_low_stock
        CHECK (low_stock_threshold IS NULL OR low_stock_threshold >= 0);

-- Add-on stock movements share the item ledger. A row references either an
-- item/variant or a modifier option, never both.
ALTER TABLE catalog_stock_movements
    ALTER COLUMN item_id DROP NOT NULL,
    ADD COLUMN modifier_option_id uuid;

ALTER TABLE catalog_stock_movements
    ADD CONSTRAINT catalog_stock_movements_modifier_option_fk
        FOREIGN KEY (merchant_id, modifier_option_id)
        REFERENCES catalog_modifier_options (merchant_id, id)
        ON DELETE CASCADE,
    ADD CONSTRAINT catalog_stock_movements_target
        CHECK ((item_id IS NOT NULL) <> (modifier_option_id IS NOT NULL));

CREATE INDEX catalog_stock_movements_modifier_idx
    ON catalog_stock_movements (merchant_id, modifier_option_id, created_at DESC, id DESC)
    WHERE modifier_option_id IS NOT NULL;

-- One row per HSN/rate component of a line, so a GST invoice can print the
-- add-ons as their own rows.
ALTER TABLE order_items
    ADD COLUMN tax_breakdown jsonb NOT NULL DEFAULT '[]'::jsonb;
