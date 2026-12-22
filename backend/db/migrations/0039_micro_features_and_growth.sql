-- 0039_micro_features_and_growth.sql
-- Daily-habit and growth micro-features. Deliberately small: a few optional
-- columns and one recency index, no new heavy tables.

-- Cash-friendly round-off can now be a few rupees, not just paise.
ALTER TABLE orders DROP CONSTRAINT orders_round_off_paise_check;
ALTER TABLE orders ADD CONSTRAINT orders_round_off_paise_check
    CHECK (round_off_paise BETWEEN -9999 AND 9999);

-- One-line sticky preference shown wherever the customer appears.
ALTER TABLE customers ADD COLUMN pinned_note varchar(140);

ALTER TABLE merchants
    ADD COLUMN google_review_url text
        CHECK (google_review_url IS NULL OR google_review_url ~ '^https://'),
    ADD COLUMN daily_summary_push_enabled boolean NOT NULL DEFAULT true,
    ADD COLUMN daily_summary_last_sent_at timestamptz;

-- Fast 30-day win-back queries.
CREATE INDEX idx_orders_customer_recency
    ON orders (merchant_id, customer_id, created_at DESC)
    WHERE order_status NOT IN ('canceled', 'declined');

GRANT UPDATE (daily_summary_last_sent_at) ON merchants TO app_worker;
