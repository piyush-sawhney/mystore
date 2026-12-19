-- Remember which add-ons consumed stock so a cancel/edit restocks exactly
-- what was deducted, the same way item lines use stock_deducted_qty.
ALTER TABLE order_items
    ADD COLUMN modifier_stock_deducted jsonb NOT NULL DEFAULT '{}'::jsonb;
