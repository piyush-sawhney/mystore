-- Only public items can be a Today's Special highlight: internal items are
-- not on the shop page either. Clean up rows pinned before this rule.
UPDATE catalog_items
   SET is_featured = false
 WHERE visibility <> 'public'
   AND is_featured;
