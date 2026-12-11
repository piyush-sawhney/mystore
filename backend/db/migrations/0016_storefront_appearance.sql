-- 0016_storefront_appearance.sql
-- Curated storefront personalization (layout, 5 warm-paper accents, 1-line
-- notice, cover banner) plus the WhatsApp OG thumbnail key on item media.

BEGIN;

ALTER TABLE merchant_storefronts
    ADD COLUMN IF NOT EXISTS storefront_layout text NOT NULL DEFAULT 'list',
    ADD COLUMN IF NOT EXISTS storefront_accent text NOT NULL DEFAULT 'teal',
    ADD COLUMN IF NOT EXISTS shop_notice varchar(140),
    ADD COLUMN IF NOT EXISTS banner_key text;

ALTER TABLE merchant_storefronts
    DROP CONSTRAINT IF EXISTS merchant_storefronts_layout_values,
    DROP CONSTRAINT IF EXISTS merchant_storefronts_accent_values;

ALTER TABLE merchant_storefronts
    ADD CONSTRAINT merchant_storefronts_layout_values
        CHECK (storefront_layout IN ('list', 'grid')),
    ADD CONSTRAINT merchant_storefronts_accent_values
        CHECK (storefront_accent IN ('teal', 'terracotta', 'forest', 'indigo', 'maroon'));

-- Browser-generated 600x600 JPEG (<= 50 KB) used only for WhatsApp og:image.
ALTER TABLE catalog_item_media
    ADD COLUMN IF NOT EXISTS og_thumb_key text;

COMMIT;
