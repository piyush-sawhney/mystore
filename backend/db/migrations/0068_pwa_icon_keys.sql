-- 0068_pwa_icon_keys.sql
--
-- Per-shop PWA install icons are generated in the browser at logo-upload
-- time (canvas resize) and stored as media keys, replacing server-side
-- image processing. Null until the merchant next uploads a logo; the
-- per-shop manifest falls back to platform icons until then.

ALTER TABLE merchant_storefronts ADD COLUMN IF NOT EXISTS icon_192_key text;
ALTER TABLE merchant_storefronts ADD COLUMN IF NOT EXISTS icon_512_key text;
ALTER TABLE merchant_storefronts ADD COLUMN IF NOT EXISTS icon_maskable_key text;
