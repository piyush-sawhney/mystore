-- 0023_storefront_header_fields.sql
-- Header content controls for the public shop page:
--   * description      - free text under the tagline (tagline stays short)
--   * address_display  - full address / locality only / hidden
--   * show_hours       - render opening hours on the page

ALTER TABLE merchant_storefronts
    ADD COLUMN IF NOT EXISTS description text,
    ADD COLUMN IF NOT EXISTS address_display text NOT NULL DEFAULT 'locality',
    ADD COLUMN IF NOT EXISTS show_hours boolean NOT NULL DEFAULT true;

ALTER TABLE merchant_storefronts
    DROP CONSTRAINT IF EXISTS merchant_storefronts_address_display_values;
ALTER TABLE merchant_storefronts
    ADD CONSTRAINT merchant_storefronts_address_display_values
        CHECK (address_display IN ('full', 'locality', 'none'));

-- Keep whatever merchants had chosen with the old boolean.
UPDATE merchant_storefronts
   SET address_display = CASE
           WHEN show_full_address THEN 'full'
           WHEN location_label IS NOT NULL OR full_address IS NOT NULL THEN 'locality'
           ELSE 'none'
       END
 WHERE address_display = 'locality';
