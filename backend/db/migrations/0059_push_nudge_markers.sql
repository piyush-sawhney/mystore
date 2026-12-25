-- 0059_push_nudge_markers.sql
-- One-shot Web Push markers for the billing lifecycle worker:
-- trial-ending (15d / 3d), trial-bonus unlocked, and the micro-free
-- monthly order-limit approaching nudge. Each column is stamped once
-- when its push is dispatched so the hourly job never repeats itself.

ALTER TABLE merchant_subscriptions
    ADD COLUMN trial_nudge_15d_at timestamptz,
    ADD COLUMN trial_nudge_3d_at timestamptz,
    ADD COLUMN trial_bonus_notified_at timestamptz,
    ADD COLUMN order_limit_notified_period date;
