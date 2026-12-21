-- 0036_three_knob_billing_schema.sql
-- 3-knob SaaS billing: versioned plan catalog, platform billing config,
-- credit ledger, legal acceptances, invoice outbox and storage metering.
--
-- This supersedes the Shagun/feature-matrix model from 0013. Existing
-- subscriptions are reset (per migration decision): trial keeps its remaining
-- trial days, everyone else moves to micro_free. Old plan rows stay inactive.

-- ---------------------------------------------------------------------------
-- 1. Platform billing configuration (single row).
-- ---------------------------------------------------------------------------
CREATE TABLE platform_billing_config (
    id                     boolean PRIMARY KEY DEFAULT true CHECK (id),
    is_gst_registered      boolean NOT NULL DEFAULT false,
    gst_rate_bps           integer NOT NULL DEFAULT 1800 CHECK (gst_rate_bps IN (0, 1800)),
    platform_state_code    char(2) NOT NULL DEFAULT '07',
    legal_name             varchar(160),
    gstin                  char(15),
    billing_address        text,
    invoice_series_prefix  varchar(12) NOT NULL DEFAULT 'INV',
    trial_days             integer NOT NULL DEFAULT 90 CHECK (trial_days >= 0),
    trial_bonus_days       integer NOT NULL DEFAULT 90 CHECK (trial_bonus_days >= 0),
    trial_bonus_orders     integer NOT NULL DEFAULT 10 CHECK (trial_bonus_orders > 0),
    micro_free_order_cap   integer NOT NULL DEFAULT 10 CHECK (micro_free_order_cap >= 0),
    micro_free_storage_mb  integer NOT NULL DEFAULT 25 CHECK (micro_free_storage_mb >= 0),
    referral_credit_paise  bigint NOT NULL DEFAULT 10100 CHECK (referral_credit_paise >= 0),
    referral_hold_days     integer NOT NULL DEFAULT 7 CHECK (referral_hold_days >= 0),
    updated_at             timestamptz NOT NULL DEFAULT now()
);

INSERT INTO platform_billing_config (id) VALUES (true) ON CONFLICT DO NOTHING;

ALTER TABLE platform_billing_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_billing_config FORCE ROW LEVEL SECURITY;
CREATE POLICY platform_billing_config_migrator_full ON platform_billing_config
    FOR ALL USING (current_user = 'app_migrator')
    WITH CHECK (current_user = 'app_migrator');
CREATE POLICY platform_billing_config_runtime_select ON platform_billing_config
    FOR SELECT USING (true);
CREATE POLICY platform_billing_config_worker_select ON platform_billing_config
    FOR SELECT USING (app.access_mode() = 'worker');
CREATE POLICY platform_billing_config_admin_all ON platform_billing_config
    FOR ALL USING (app.current_user_is_admin())
    WITH CHECK (app.current_user_is_admin());
GRANT SELECT ON platform_billing_config TO app_runtime, app_worker;
GRANT SELECT, UPDATE ON platform_billing_config TO app_admin;

-- ---------------------------------------------------------------------------
-- 2. Merchant storage and deletion bookkeeping.
-- ---------------------------------------------------------------------------
ALTER TABLE merchants
    ADD COLUMN storage_bytes_used bigint NOT NULL DEFAULT 0 CHECK (storage_bytes_used >= 0),
    ADD COLUMN deletion_requested_at timestamptz,
    ADD COLUMN deletion_scheduled_for timestamptz;

-- Exact sizes live on media rows (client supplies content_length at presign).
ALTER TABLE catalog_item_media
    ADD COLUMN size_bytes bigint NOT NULL DEFAULT 0 CHECK (size_bytes >= 0);

-- Presigned uploads are staged here until they are attached to an item.
CREATE TABLE catalog_media_uploads (
    media_key   text PRIMARY KEY,
    merchant_id uuid NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
    size_bytes  bigint NOT NULL CHECK (size_bytes > 0),
    created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX catalog_media_uploads_merchant_idx
    ON catalog_media_uploads (merchant_id, created_at DESC);

ALTER TABLE catalog_media_uploads ENABLE ROW LEVEL SECURITY;
ALTER TABLE catalog_media_uploads FORCE ROW LEVEL SECURITY;
CREATE POLICY catalog_media_uploads_migrator_full ON catalog_media_uploads
    FOR ALL USING (current_user = 'app_migrator')
    WITH CHECK (current_user = 'app_migrator');
CREATE POLICY catalog_media_uploads_workspace_all ON catalog_media_uploads
    FOR ALL USING (
        merchant_id = app.current_merchant_id() AND app.access_mode() = 'workspace'
    )
    WITH CHECK (
        merchant_id = app.current_merchant_id() AND app.access_mode() = 'workspace'
    );
CREATE POLICY catalog_media_uploads_worker_all ON catalog_media_uploads
    FOR ALL USING (app.access_mode() = 'worker')
    WITH CHECK (app.access_mode() = 'worker');
GRANT SELECT, INSERT, DELETE ON catalog_media_uploads TO app_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON catalog_media_uploads TO app_worker;

-- ---------------------------------------------------------------------------
-- 3. Versioned plan catalog.
-- ---------------------------------------------------------------------------
ALTER TABLE billing_plans
    ADD COLUMN kind text NOT NULL DEFAULT 'base' CHECK (kind IN ('base', 'addon')),
    ADD COLUMN version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
    ADD COLUMN duration_months integer NOT NULL DEFAULT 0
        CHECK (duration_months IN (0, 3, 6, 12)),
    ADD COLUMN included_storage_mb integer NOT NULL DEFAULT 0
        CHECK (included_storage_mb >= 0),
    ADD COLUMN sort_order integer NOT NULL DEFAULT 0;

ALTER TABLE billing_plans DROP CONSTRAINT billing_plans_plan_code_check;
ALTER TABLE billing_plans ADD CONSTRAINT billing_plans_plan_code_format
    CHECK (plan_code ~ '^[a-z0-9_]+$');

UPDATE billing_plans SET is_active = false;

INSERT INTO billing_plans
    (plan_code, billing_interval, display_name, base_price_paise, included_seats,
     extra_seat_price_paise, period_days, default_limits, is_active, kind, version,
     duration_months, included_storage_mb, sort_order)
VALUES
    ('trial_90_plus_90', 'free', 'Free Trial', 0, 1, NULL, 90,
     '{"max_staff":1,"r2_storage_mb":1024,"max_monthly_confirmed_orders":null,"max_items":null,"max_images_per_item":null,"history_window_days":null,"gst_invoicing":true,"cost_price":true,"message_templates_edit":true,"recurring_bills":true,"money_tasks":true}'::jsonb,
     true, 'base', 1, 0, 1024, 10),
    ('micro_free', 'free', 'Micro Free', 0, 1, NULL, 0,
     '{"max_staff":1,"r2_storage_mb":25,"max_monthly_confirmed_orders":10,"max_items":null,"max_images_per_item":null,"history_window_days":null,"gst_invoicing":true,"cost_price":true,"message_templates_edit":true,"recurring_bills":true,"money_tasks":true}'::jsonb,
     true, 'base', 1, 0, 25, 20),
    ('base_qtr_v1', 'quarterly', 'Base Plan (Quarterly)', 30100, 1, NULL, 90,
     '{"max_staff":1,"r2_storage_mb":1024,"max_monthly_confirmed_orders":null,"max_items":null,"max_images_per_item":null,"history_window_days":null,"gst_invoicing":true,"cost_price":true,"message_templates_edit":true,"recurring_bills":true,"money_tasks":true}'::jsonb,
     true, 'base', 1, 3, 1024, 30),
    ('base_yr_v1', 'yearly', 'Base Plan (Yearly)', 110000, 1, NULL, 365,
     '{"max_staff":1,"r2_storage_mb":1024,"max_monthly_confirmed_orders":null,"max_items":null,"max_images_per_item":null,"history_window_days":null,"gst_invoicing":true,"cost_price":true,"message_templates_edit":true,"recurring_bills":true,"money_tasks":true}'::jsonb,
     true, 'base', 1, 12, 1024, 40),
    ('seat_qtr_v1', 'quarterly', 'Extra Team Seat (Quarterly)', 5100, 1, NULL, 90,
     '{}'::jsonb, true, 'addon', 1, 3, 0, 50),
    ('seat_yr_v1', 'yearly', 'Extra Team Seat (Yearly)', 18100, 1, NULL, 365,
     '{}'::jsonb, true, 'addon', 1, 12, 0, 60),
    ('storage_2gb_qtr_v1', 'quarterly', 'Extra 2 GB Media (Quarterly)', 10100, 1, NULL, 90,
     '{}'::jsonb, true, 'addon', 1, 3, 2048, 70),
    ('storage_2gb_yr_v1', 'yearly', 'Extra 2 GB Media (Yearly)', 35100, 1, NULL, 365,
     '{}'::jsonb, true, 'addon', 1, 12, 2048, 80)
ON CONFLICT (plan_code, billing_interval) DO NOTHING;

-- ---------------------------------------------------------------------------
-- 4. Subscription shape + data reset.
-- ---------------------------------------------------------------------------
ALTER TABLE merchant_subscriptions
    ADD COLUMN extra_storage_packs integer NOT NULL DEFAULT 0
        CHECK (extra_storage_packs BETWEEN 0 AND 100),
    ADD COLUMN trial_bonus_granted_at timestamptz;

ALTER TABLE merchant_subscriptions DROP CONSTRAINT merchant_subscriptions_plan_code_check;
ALTER TABLE merchant_subscriptions DROP CONSTRAINT merchant_subscriptions_extra_seats_only_shop_pro;
ALTER TABLE merchant_subscriptions DROP CONSTRAINT merchant_subscriptions_comp_plan_code_check;
ALTER TABLE merchant_subscriptions ADD CONSTRAINT merchant_subscriptions_plan_code_format
    CHECK (plan_code ~ '^[a-z0-9_]+$');

UPDATE merchant_subscriptions
   SET plan_code = CASE
           WHEN plan_code = 'trial_90d' AND trial_ends_at > now() THEN 'trial_90_plus_90'
           ELSE 'micro_free'
       END,
       billing_interval = 'free',
       status = CASE
           WHEN plan_code = 'trial_90d' AND trial_ends_at > now() THEN 'trialing'
           ELSE 'downgraded'
       END,
       plan_price_paise = 0,
       extra_staff_seats = 0,
       extra_storage_packs = 0,
       scheduled_extra_staff_seats = NULL,
       current_period_start = NULL,
       current_period_end = NULL,
       grace_until = NULL,
       comp_until = NULL,
       comp_plan_code = NULL,
       autopay_enabled = false,
       razorpay_subscription_id = NULL,
       provider_sub_id = NULL,
       trial_bonus_granted_at = NULL;

-- ---------------------------------------------------------------------------
-- 5. billing_payments -> billing_invoices.
-- ---------------------------------------------------------------------------
ALTER TABLE billing_payments RENAME TO billing_invoices;

ALTER TABLE billing_invoices
    ADD COLUMN subtotal_paise bigint,
    ADD COLUMN credit_applied_paise bigint NOT NULL DEFAULT 0 CHECK (credit_applied_paise >= 0),
    ADD COLUMN net_payable_paise bigint,
    ADD COLUMN is_gst_invoice boolean NOT NULL DEFAULT false,
    ADD COLUMN base_plan_code text,
    ADD COLUMN seats_purchased integer NOT NULL DEFAULT 0 CHECK (seats_purchased >= 0),
    ADD COLUMN storage_packs_purchased integer NOT NULL DEFAULT 0
        CHECK (storage_packs_purchased >= 0),
    ADD COLUMN total_storage_packs_snapshot integer NOT NULL DEFAULT 0
        CHECK (total_storage_packs_snapshot >= 0),
    ADD COLUMN paid_at timestamptz;

UPDATE billing_invoices
   SET subtotal_paise = gross_amount_paise,
       net_payable_paise = gross_amount_paise,
       base_plan_code = target_plan_code,
       paid_at = captured_at
 WHERE subtotal_paise IS NULL;

ALTER TABLE billing_invoices
    ALTER COLUMN subtotal_paise SET NOT NULL,
    ALTER COLUMN net_payable_paise SET NOT NULL;

ALTER TABLE billing_invoices DROP CONSTRAINT billing_payments_gross_amount_paise_check;
ALTER TABLE billing_invoices ADD CONSTRAINT billing_invoices_gross_amount_paise_check
    CHECK (gross_amount_paise >= 0);

ALTER TABLE billing_invoices DROP CONSTRAINT billing_payments_captured_pair;
ALTER TABLE billing_invoices DROP CONSTRAINT billing_payments_status_check;
UPDATE billing_invoices
   SET status = CASE status
       WHEN 'created' THEN 'pending'
       WHEN 'captured' THEN 'paid'
       ELSE status
   END;
ALTER TABLE billing_invoices ADD CONSTRAINT billing_invoices_status_check
    CHECK (status IN ('pending', 'paid', 'failed', 'refunded', 'void'));

ALTER TABLE billing_invoices ADD CONSTRAINT billing_invoices_paid_pair
    CHECK ((status = 'paid') = (captured_at IS NOT NULL));

ALTER TABLE billing_invoices DROP CONSTRAINT billing_payments_payment_purpose_check;
ALTER TABLE billing_invoices ADD CONSTRAINT billing_invoices_payment_purpose_check
    CHECK (payment_purpose IN (
        'plan_upgrade', 'plan_renewal', 'autopay_charge', 'extra_seat_topup',
        'storage_topup', 'addon_bundle'
    ));

ALTER TABLE billing_invoices DROP CONSTRAINT billing_payments_target_plan_code_check;
ALTER TABLE billing_invoices DROP CONSTRAINT billing_payments_target_interval_check;
ALTER TABLE billing_invoices ADD CONSTRAINT billing_invoices_amounts_exact
    CHECK (subtotal_paise - credit_applied_paise = net_payable_paise
           AND net_payable_paise = gross_amount_paise);

-- The old INSERT policy pinned status = 'created'; invoices now start pending.
DROP POLICY billing_payments_workspace_insert ON billing_invoices;
CREATE POLICY billing_invoices_workspace_insert ON billing_invoices
    FOR INSERT WITH CHECK (
        merchant_id = app.current_merchant_id()
        AND app.access_mode() = 'workspace'
        AND status = 'pending'
    );

-- ---------------------------------------------------------------------------
-- 6. Credit ledger.
-- ---------------------------------------------------------------------------
CREATE TABLE billing_credit_ledger (
    id                 uuid PRIMARY KEY DEFAULT uuidv7(),
    merchant_id        uuid NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
    delta_paise        bigint NOT NULL CHECK (delta_paise <> 0),
    source             text NOT NULL CHECK (source IN (
        'referral_reward', 'admin_adjustment', 'invoice_redemption', 'referral_reversal'
    )),
    referral_reward_id uuid,
    invoice_id         uuid REFERENCES billing_invoices(id) ON DELETE SET NULL,
    note               varchar(240),
    created_by         uuid REFERENCES users(id) ON DELETE SET NULL,
    created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX billing_credit_ledger_merchant_idx
    ON billing_credit_ledger (merchant_id, created_at DESC);
CREATE UNIQUE INDEX billing_credit_ledger_reward_uq
    ON billing_credit_ledger (referral_reward_id, source)
    WHERE referral_reward_id IS NOT NULL;
CREATE UNIQUE INDEX billing_credit_ledger_invoice_uq
    ON billing_credit_ledger (invoice_id, source)
    WHERE invoice_id IS NOT NULL;

ALTER TABLE billing_credit_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing_credit_ledger FORCE ROW LEVEL SECURITY;
CREATE POLICY billing_credit_ledger_migrator_full ON billing_credit_ledger
    FOR ALL USING (current_user = 'app_migrator')
    WITH CHECK (current_user = 'app_migrator');
CREATE POLICY billing_credit_ledger_workspace_select ON billing_credit_ledger
    FOR SELECT USING (
        merchant_id = app.current_merchant_id() AND app.access_mode() = 'workspace'
    );
CREATE POLICY billing_credit_ledger_worker_all ON billing_credit_ledger
    FOR ALL USING (app.access_mode() = 'worker')
    WITH CHECK (app.access_mode() = 'worker');
CREATE POLICY billing_credit_ledger_admin_select ON billing_credit_ledger
    FOR SELECT USING (app.current_user_is_admin());
GRANT SELECT ON billing_credit_ledger TO app_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON billing_credit_ledger TO app_worker;
GRANT SELECT ON billing_credit_ledger TO app_admin;

-- ---------------------------------------------------------------------------
-- 7. Referral rewards become a 7-day credit hold.
-- ---------------------------------------------------------------------------
ALTER TABLE referral_rewards
    ADD COLUMN status text NOT NULL DEFAULT 'pending_hold'
        CHECK (status IN ('pending_hold', 'released', 'reversed', 'legacy')),
    ADD COLUMN amount_paise bigint NOT NULL DEFAULT 10100,
    ADD COLUMN unlocks_at timestamptz,
    ADD COLUMN released_at timestamptz,
    ADD COLUMN paid_invoice_id uuid REFERENCES billing_invoices(id) ON DELETE SET NULL;

ALTER TABLE referral_rewards DROP CONSTRAINT referral_rewards_qualifying_orders_count_check;
ALTER TABLE referral_rewards ALTER COLUMN qualifying_orders_count SET DEFAULT 0;
UPDATE referral_rewards
   SET status = 'legacy', amount_paise = 0, unlocks_at = granted_at, released_at = granted_at;

CREATE INDEX referral_rewards_hold_idx
    ON referral_rewards (status, unlocks_at)
    WHERE status = 'pending_hold';

-- ---------------------------------------------------------------------------
-- 8. Versioned legal acceptance (terms + privacy).
-- ---------------------------------------------------------------------------
CREATE TABLE merchant_legal_acceptances (
    id           uuid PRIMARY KEY DEFAULT uuidv7(),
    merchant_id  uuid REFERENCES merchants(id) ON DELETE CASCADE,
    user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    doc_type     text NOT NULL CHECK (doc_type IN ('terms', 'privacy')),
    doc_version  varchar(20) NOT NULL,
    accepted_at  timestamptz NOT NULL DEFAULT now(),
    ip_address   inet,
    user_agent   varchar(300),
    CONSTRAINT merchant_legal_acceptances_uq UNIQUE (user_id, doc_type, doc_version)
);
CREATE INDEX merchant_legal_acceptances_merchant_idx
    ON merchant_legal_acceptances (merchant_id, doc_type, accepted_at DESC);

ALTER TABLE merchant_legal_acceptances ENABLE ROW LEVEL SECURITY;
ALTER TABLE merchant_legal_acceptances FORCE ROW LEVEL SECURITY;
CREATE POLICY merchant_legal_acceptances_migrator_full ON merchant_legal_acceptances
    FOR ALL USING (current_user = 'app_migrator')
    WITH CHECK (current_user = 'app_migrator');
CREATE POLICY merchant_legal_acceptances_auth_insert ON merchant_legal_acceptances
    FOR INSERT WITH CHECK (
        app.access_mode() = 'auth'
        AND merchant_id IS NULL
        AND user_id = app.current_user_id()
    );
CREATE POLICY merchant_legal_acceptances_auth_select ON merchant_legal_acceptances
    FOR SELECT USING (
        (app.access_mode() = 'auth'
         AND merchant_id IS NULL
         AND user_id = app.current_user_id())
        OR (app.access_mode() = 'workspace'
            AND merchant_id = app.current_merchant_id())
    );
CREATE POLICY merchant_legal_acceptances_workspace_update ON merchant_legal_acceptances
    FOR UPDATE USING (
        app.access_mode() = 'workspace'
        AND merchant_id IS NULL
        AND user_id = app.current_user_id()
    )
    WITH CHECK (
        app.access_mode() = 'workspace'
        AND merchant_id = app.current_merchant_id()
    );
CREATE POLICY merchant_legal_acceptances_worker_all ON merchant_legal_acceptances
    FOR ALL USING (app.access_mode() = 'worker')
    WITH CHECK (app.access_mode() = 'worker');
CREATE POLICY merchant_legal_acceptances_admin_select ON merchant_legal_acceptances
    FOR SELECT USING (app.current_user_is_admin());
GRANT SELECT, INSERT, UPDATE ON merchant_legal_acceptances TO app_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON merchant_legal_acceptances TO app_worker;
GRANT SELECT ON merchant_legal_acceptances TO app_admin;

-- ---------------------------------------------------------------------------
-- 9. Invoice delivery outbox (email/PDF provider can plug in later).
-- ---------------------------------------------------------------------------
CREATE TABLE billing_invoice_deliveries (
    id              uuid PRIMARY KEY DEFAULT uuidv7(),
    invoice_id      uuid NOT NULL REFERENCES billing_invoices(id) ON DELETE CASCADE,
    channel         text NOT NULL DEFAULT 'email' CHECK (channel IN ('email')),
    recipient_email text,
    status          text NOT NULL DEFAULT 'queued'
                    CHECK (status IN ('queued', 'sent', 'failed', 'skipped')),
    attempts        integer NOT NULL DEFAULT 0,
    last_error      varchar(300),
    created_at      timestamptz NOT NULL DEFAULT now(),
    sent_at         timestamptz,
    CONSTRAINT billing_invoice_deliveries_uq UNIQUE (invoice_id, channel)
);
CREATE INDEX billing_invoice_deliveries_queue_idx
    ON billing_invoice_deliveries (status, created_at)
    WHERE status = 'queued';

ALTER TABLE billing_invoice_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing_invoice_deliveries FORCE ROW LEVEL SECURITY;
CREATE POLICY billing_invoice_deliveries_migrator_full ON billing_invoice_deliveries
    FOR ALL USING (current_user = 'app_migrator')
    WITH CHECK (current_user = 'app_migrator');
CREATE POLICY billing_invoice_deliveries_workspace_select ON billing_invoice_deliveries
    FOR SELECT USING (
        app.access_mode() = 'workspace'
        AND EXISTS (
            SELECT 1 FROM billing_invoices i
            WHERE i.id = invoice_id AND i.merchant_id = app.current_merchant_id()
        )
    );
CREATE POLICY billing_invoice_deliveries_worker_all ON billing_invoice_deliveries
    FOR ALL USING (app.access_mode() = 'worker')
    WITH CHECK (app.access_mode() = 'worker');
CREATE POLICY billing_invoice_deliveries_admin_select ON billing_invoice_deliveries
    FOR SELECT USING (app.current_user_is_admin());
GRANT SELECT ON billing_invoice_deliveries TO app_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON billing_invoice_deliveries TO app_worker;
GRANT SELECT ON billing_invoice_deliveries TO app_admin;
