-- Merchants can keep a sold-out item on the shop page (default) or hide it,
-- and add-on stock is allowed to go negative exactly like item stock:
-- overselling is recorded, never blocked, because orders are confirmed by hand.
ALTER TABLE catalog_items
    ADD COLUMN show_when_out_of_stock boolean NOT NULL DEFAULT true;

ALTER TABLE catalog_modifier_options
    DROP CONSTRAINT catalog_modifier_options_stock_qty;
