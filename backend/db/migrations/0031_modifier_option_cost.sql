-- Add-ons can have a buying cost, just like items and variants, so profit
-- reports include what the extra actually cost the merchant.
ALTER TABLE catalog_modifier_options
    ADD COLUMN cost_price_paise bigint;

ALTER TABLE catalog_modifier_options
    ADD CONSTRAINT catalog_modifier_options_cost_price
        CHECK (cost_price_paise IS NULL OR cost_price_paise >= 0);
