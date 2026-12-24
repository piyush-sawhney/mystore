CREATE INDEX orders_storefront_activity_idx
    ON orders (merchant_id, created_at DESC, id DESC)
    WHERE source = 'storefront';
