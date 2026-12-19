-- An item may price itself through its options: when variant_options exist,
-- the base price can stay empty (the storefront shows the lowest option price).
ALTER TABLE catalog_items
    DROP CONSTRAINT catalog_items_pricing_mode_value;

ALTER TABLE catalog_items
    ADD CONSTRAINT catalog_items_pricing_mode_value
        CHECK (
            (pricing_mode = 'ask_price' AND base_price_paise IS NULL)
            OR (
                pricing_mode IN ('fixed', 'starts_from')
                AND (
                    (base_price_paise IS NOT NULL AND base_price_paise >= 0)
                    OR (
                        base_price_paise IS NULL
                        AND jsonb_array_length(variant_options) > 0
                    )
                )
            )
        );
