-- 0020_catalog_item_lifecycle.sql
-- Reversible archive + soft delete for catalog items.
--
--   * archived_at / archived_from_visibility track the archive transition, so
--     restoring an item puts it back where it was (public or internal).
--   * deleted_at is a tombstone. The row - and therefore its variants, stock
--     ledger, order links and booking references - is kept forever; nothing
--     user-facing resolves it anymore.

ALTER TABLE catalog_items
    ADD COLUMN IF NOT EXISTS archived_at timestamptz,
    ADD COLUMN IF NOT EXISTS archived_from_visibility text,
    ADD COLUMN IF NOT EXISTS deleted_at timestamptz;

-- Rows archived before this migration have no transition timestamp.
UPDATE catalog_items
   SET archived_at = updated_at
 WHERE visibility = 'archived'
   AND archived_at IS NULL;

-- Defense in depth: the storefront must never serve a deleted item even if
-- visibility lingers on 'public'.
DROP POLICY IF EXISTS catalog_items_public_select ON catalog_items;
CREATE POLICY catalog_items_public_select ON catalog_items
    FOR SELECT USING (
        merchant_id = app.current_merchant_id()
        AND app.access_mode() = 'public_storefront'
        AND visibility = 'public'
        AND deleted_at IS NULL
    );

-- The usage worker counts live items, so it needs the new column.
GRANT SELECT (merchant_id, visibility, deleted_at) ON catalog_items TO app_worker;
