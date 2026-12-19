-- Archived items are hidden everywhere, so they can never be a Today's
-- Special highlight. Clean up any rows pinned before this rule existed.
UPDATE catalog_items
   SET is_featured = false
 WHERE visibility = 'archived'
   AND is_featured;
