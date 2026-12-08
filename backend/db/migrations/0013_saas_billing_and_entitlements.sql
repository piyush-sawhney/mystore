-- 0013_saas_billing_and_entitlements.sql
-- Static Shagun plan catalog, platform GST invoices, billing payments,
-- idempotent Razorpay webhooks, referral rewards and onboarding helper.

CREATE TABLE billing_plans (
    plan_code             text NOT NULL
                          CHECK (plan_code IN ('trial_90d', 'free_basic', 'solo', 'shop_pro')),
    billing_interval      text NOT NULL
                          CHECK (billing_interval IN ('free', 'quarterly', 'yearly')),
    display_name          varchar(60) NOT NULL,
    base_price_paise      bigint NOT NULL CHECK (base_price_paise >= 0),
    included_seats        integer NOT NULL CHECK (included_seats >= 1),
    extra_seat_price_paise bigint CHECK (extra_seat_price_paise IS NULL OR extra_seat_price_paise > 0),
    period_days           integer NOT NULL CHECK (period_days >= 0),
    default_limits        jsonb NOT NULL,
    is_active             boolean NOT NULL DEFAULT true,
    PRIMARY KEY (plan_code, billing_interval)
);

INSERT INTO billing_plans
    (plan_code, billing_interval, display_name, base_price_paise, included_seats,
     extra_seat_price_paise, period_days, default_limits)
VALUES
    ('trial_90d', 'free', 'Free Trial', 0, 3, NULL, 90,
     '{"max_staff":3,"max_items":null,"max_images_per_item":5,"max_manual_orders_mo":null,"max_khata_debits_mo":null,"history_window_days":null,"r2_storage_mb":250,"gst_invoicing":false,"cost_price":false,"message_templates_edit":true,"recurring_bills":true,"money_tasks":true}'::jsonb),
    ('free_basic', 'free', 'Free Basic', 0, 1, NULL, 0,
     '{"max_staff":1,"max_items":10,"max_images_per_item":2,"max_manual_orders_mo":15,"max_khata_debits_mo":15,"history_window_days":90,"r2_storage_mb":0,"gst_invoicing":false,"cost_price":false,"message_templates_edit":false,"recurring_bills":false,"money_tasks":false}'::jsonb),
    ('solo', 'quarterly', 'Solo (Quarterly)', 11100, 1, NULL, 90,
     '{"max_staff":1,"max_items":null,"max_images_per_item":5,"max_manual_orders_mo":null,"max_khata_debits_mo":null,"history_window_days":null,"r2_storage_mb":250,"gst_invoicing":false,"cost_price":false,"message_templates_edit":true,"recurring_bills":true,"money_tasks":true}'::jsonb),
    ('solo', 'yearly', 'Solo (Yearly)', 40100, 1, NULL, 365,
     '{"max_staff":1,"max_items":null,"max_images_per_item":5,"max_manual_orders_mo":null,"max_khata_debits_mo":null,"history_window_days":null,"r2_storage_mb":250,"gst_invoicing":false,"cost_price":false,"message_templates_edit":true,"recurring_bills":true,"money_tasks":true}'::jsonb),
    ('shop_pro', 'quarterly', 'Shop Pro (Quarterly)', 30100, 3, 5000, 90,
     '{"max_staff":3,"max_items":null,"max_images_per_item":8,"max_manual_orders_mo":null,"max_khata_debits_mo":null,"history_window_days":null,"r2_storage_mb":1024,"gst_invoicing":true,"cost_price":true,"message_templates_edit":true,"recurring_bills":true,"money_tasks":true}'::jsonb),
    ('shop_pro', 'yearly', 'Shop Pro (Yearly)', 100100, 3, 15000, 365,
     '{"max_staff":3,"max_items":null,"max_images_per_item":8,"max_manual_orders_mo":null,"max_khata_debits_mo":null,"history_window_days":null,"r2_storage_mb":1024,"gst_invoicing":true,"cost_price":true,"message_templates_edit":true,"recurring_bills":true,"money_tasks":true}'::jsonb)
ON CONFLICT (plan_code, billing_interval) DO NOTHING;

ALTER TABLE merchant_subscriptions
    ADD CONSTRAINT merchant_subscriptions_plan_fk
    FOREIGN KEY (plan_code, billing_interval)
    REFERENCES billing_plans (plan_code, billing_interval);

CREATE TABLE platform_invoice_sequences (
    financial_year char(7) PRIMARY KEY,
    next_seq       integer NOT NULL DEFAULT 1 CHECK (next_seq >= 1)
);

INSERT INTO platform_invoice_sequences (financial_year, next_seq)
SELECT fy, 1
FROM (
    SELECT CASE
        WHEN extract(month FROM (now() AT TIME ZONE 'Asia/Kolkata')) >= 4
        THEN to_char((now() AT TIME ZONE 'Asia/Kolkata'), 'YYYY') || '-' ||
             lpad((((extract(year FROM (now() AT TIME ZONE 'Asia/Kolkata'))::integer + 1) % 100))::text, 2, '0')
        ELSE to_char((now() AT TIME ZONE 'Asia/Kolkata') - interval '1 year', 'YYYY') || '-' ||
             lpad(((extract(year FROM (now() AT TIME ZONE 'Asia/Kolkata'))::integer % 100))::text, 2, '0')
    END AS fy
) s
ON CONFLICT (financial_year) DO NOTHING;

CREATE OR REPLACE FUNCTION app.next_platform_invoice_number()
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
DECLARE
    fy char(7);
    seq integer;
BEGIN
    SELECT CASE
        WHEN extract(month FROM (now() AT TIME ZONE 'Asia/Kolkata')) >= 4
        THEN to_char((now() AT TIME ZONE 'Asia/Kolkata'), 'YYYY') || '-' ||
             lpad((((extract(year FROM (now() AT TIME ZONE 'Asia/Kolkata'))::integer + 1) % 100))::text, 2, '0')
        ELSE to_char((now() AT TIME ZONE 'Asia/Kolkata') - interval '1 year', 'YYYY') || '-' ||
             lpad(((extract(year FROM (now() AT TIME ZONE 'Asia/Kolkata'))::integer % 100))::text, 2, '0')
    END INTO fy;

    INSERT INTO platform_invoice_sequences (financial_year, next_seq)
    VALUES (fy, 1)
    ON CONFLICT (financial_year) DO NOTHING;

    UPDATE platform_invoice_sequences
       SET next_seq = next_seq + 1
     WHERE financial_year = fy
    RETURNING old.next_seq INTO seq;

    RETURN 'INV/' || fy || '/' || lpad(seq::text, 6, '0');
END;
$$;

REVOKE ALL ON FUNCTION app.next_platform_invoice_number() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.next_platform_invoice_number() TO app_worker;

CREATE TABLE billing_payments (
    id                        uuid PRIMARY KEY DEFAULT uuidv7(),
    merchant_id               uuid NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
    payment_purpose           text NOT NULL
                              CHECK (payment_purpose IN ('plan_upgrade', 'plan_renewal', 'autopay_charge', 'extra_seat_topup')),
    target_plan_code          text NOT NULL CHECK (target_plan_code IN ('solo', 'shop_pro')),
    target_interval           text NOT NULL CHECK (target_interval IN ('quarterly', 'yearly')),
    extra_seats_delta         integer NOT NULL DEFAULT 0 CHECK (extra_seats_delta >= 0),
    total_extra_seats_snapshot integer NOT NULL DEFAULT 0 CHECK (total_extra_seats_snapshot >= 0),
    status                    text NOT NULL DEFAULT 'created'
                              CHECK (status IN ('created', 'captured', 'failed', 'refunded')),
    gross_amount_paise        bigint NOT NULL CHECK (gross_amount_paise > 0),
    taxable_amount_paise      bigint NOT NULL CHECK (taxable_amount_paise >= 0),
    gst_rate_bps              integer NOT NULL DEFAULT 1800 CHECK (gst_rate_bps IN (0, 1800)),
    cgst_paise                bigint NOT NULL DEFAULT 0 CHECK (cgst_paise >= 0),
    sgst_paise                bigint NOT NULL DEFAULT 0 CHECK (sgst_paise >= 0),
    igst_paise                bigint NOT NULL DEFAULT 0 CHECK (igst_paise >= 0),
    sac_code                  varchar(10) NOT NULL DEFAULT '998314',
    platform_invoice_number   varchar(40) UNIQUE,
    buyer_legal_name_snapshot varchar(160),
    buyer_gstin_snapshot      char(15),
    buyer_state_code_snapshot char(2),
    razorpay_order_id         varchar(64) UNIQUE,
    razorpay_payment_id       varchar(64) UNIQUE,
    razorpay_subscription_id  varchar(64),
    payment_method            varchar(32),
    period_granted_start      timestamptz,
    period_granted_end        timestamptz,
    captured_at               timestamptz,
    created_by                uuid REFERENCES users(id) ON DELETE SET NULL,
    created_at                timestamptz NOT NULL DEFAULT now(),
    updated_at                timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT billing_payments_tax_exact
        CHECK (taxable_amount_paise + cgst_paise + sgst_paise + igst_paise = gross_amount_paise),
    CONSTRAINT billing_payments_captured_pair
        CHECK ((status = 'captured') = (captured_at IS NOT NULL))
);

CREATE INDEX billing_payments_merchant_idx
    ON billing_payments (merchant_id, created_at DESC, id DESC);

CREATE TABLE billing_webhook_events (
    id                 uuid PRIMARY KEY DEFAULT uuidv7(),
    provider           text NOT NULL DEFAULT 'razorpay',
    provider_event_id  varchar(120) NOT NULL UNIQUE,
    event_type         varchar(80) NOT NULL,
    merchant_id        uuid REFERENCES merchants(id) ON DELETE SET NULL,
    processing_status  text NOT NULL DEFAULT 'received'
                       CHECK (processing_status IN ('received', 'processed', 'ignored', 'failed')),
    payload            jsonb NOT NULL,
    error_message      text,
    processed_at       timestamptz,
    created_at         timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX billing_webhook_events_created_idx
    ON billing_webhook_events (created_at DESC);

CREATE TABLE referral_rewards (
    id                       uuid PRIMARY KEY DEFAULT uuidv7(),
    referrer_merchant_id     uuid NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
    referred_merchant_id     uuid NOT NULL UNIQUE REFERENCES merchants(id) ON DELETE CASCADE,
    reward_days              integer NOT NULL DEFAULT 30 CHECK (reward_days > 0),
    qualifying_orders_count  integer NOT NULL CHECK (qualifying_orders_count >= 3),
    granted_at               timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT referral_rewards_not_self CHECK (referrer_merchant_id <> referred_merchant_id)
);

CREATE INDEX referral_rewards_referrer_idx
    ON referral_rewards (referrer_merchant_id, granted_at DESC);

-- ---------------------------------------------------------------------------
-- RLS + grants for billing.
-- ---------------------------------------------------------------------------
ALTER TABLE billing_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing_plans FORCE ROW LEVEL SECURITY;
ALTER TABLE platform_invoice_sequences ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_invoice_sequences FORCE ROW LEVEL SECURITY;
ALTER TABLE billing_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing_payments FORCE ROW LEVEL SECURITY;
ALTER TABLE billing_webhook_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing_webhook_events FORCE ROW LEVEL SECURITY;
ALTER TABLE referral_rewards ENABLE ROW LEVEL SECURITY;
ALTER TABLE referral_rewards FORCE ROW LEVEL SECURITY;

CREATE POLICY billing_plans_migrator_full ON billing_plans
    FOR ALL USING (current_user = 'app_migrator')
    WITH CHECK (current_user = 'app_migrator');
CREATE POLICY billing_plans_runtime_select ON billing_plans
    FOR SELECT USING (true);
CREATE POLICY billing_plans_worker_select ON billing_plans
    FOR SELECT USING (app.access_mode() = 'worker');
CREATE POLICY billing_plans_admin_select ON billing_plans
    FOR SELECT USING (app.current_user_is_admin());

CREATE POLICY platform_invoice_sequences_migrator_full ON platform_invoice_sequences
    FOR ALL USING (current_user = 'app_migrator')
    WITH CHECK (current_user = 'app_migrator');
CREATE POLICY platform_invoice_sequences_worker_all ON platform_invoice_sequences
    FOR ALL USING (app.access_mode() = 'worker')
    WITH CHECK (app.access_mode() = 'worker');

CREATE POLICY billing_payments_migrator_full ON billing_payments
    FOR ALL USING (current_user = 'app_migrator')
    WITH CHECK (current_user = 'app_migrator');
CREATE POLICY billing_payments_workspace_select ON billing_payments
    FOR SELECT USING (merchant_id = app.current_merchant_id() AND app.access_mode() = 'workspace');
CREATE POLICY billing_payments_workspace_insert ON billing_payments
    FOR INSERT WITH CHECK (
        merchant_id = app.current_merchant_id()
        AND app.access_mode() = 'workspace'
        AND status = 'created'
    );
CREATE POLICY billing_payments_worker_all ON billing_payments
    FOR ALL USING (app.access_mode() = 'worker')
    WITH CHECK (app.access_mode() = 'worker');
CREATE POLICY billing_payments_admin_select ON billing_payments
    FOR SELECT USING (app.current_user_is_admin());

CREATE POLICY billing_webhook_events_migrator_full ON billing_webhook_events
    FOR ALL USING (current_user = 'app_migrator')
    WITH CHECK (current_user = 'app_migrator');
CREATE POLICY billing_webhook_events_worker_all ON billing_webhook_events
    FOR ALL USING (app.access_mode() = 'worker')
    WITH CHECK (app.access_mode() = 'worker');

CREATE POLICY referral_rewards_migrator_full ON referral_rewards
    FOR ALL USING (current_user = 'app_migrator')
    WITH CHECK (current_user = 'app_migrator');
CREATE POLICY referral_rewards_workspace_select ON referral_rewards
    FOR SELECT USING (
        (referrer_merchant_id = app.current_merchant_id() OR referred_merchant_id = app.current_merchant_id())
        AND app.access_mode() = 'workspace'
    );
CREATE POLICY referral_rewards_worker_all ON referral_rewards
    FOR ALL USING (app.access_mode() = 'worker')
    WITH CHECK (app.access_mode() = 'worker');
CREATE POLICY referral_rewards_admin_select ON referral_rewards
    FOR SELECT USING (app.current_user_is_admin());

GRANT SELECT ON billing_plans TO app_runtime, app_worker, app_admin;
GRANT SELECT ON merchant_subscriptions TO app_runtime;
GRANT SELECT, INSERT ON billing_payments TO app_runtime;
GRANT SELECT ON referral_rewards TO app_runtime;

GRANT SELECT, INSERT, UPDATE, DELETE ON billing_payments TO app_worker;
GRANT SELECT, INSERT, UPDATE, DELETE ON billing_webhook_events TO app_worker;
GRANT SELECT, INSERT, UPDATE, DELETE ON platform_invoice_sequences TO app_worker;
GRANT SELECT, INSERT, UPDATE, DELETE ON referral_rewards TO app_worker;

GRANT SELECT ON billing_plans TO app_admin;
GRANT SELECT ON billing_payments TO app_admin;
GRANT SELECT ON referral_rewards TO app_admin;

-- ---------------------------------------------------------------------------
-- Atomic onboarding helper (merchant + owner + storefront + finance +
-- subscription + default money categories) in one transaction.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.create_merchant_onboarding(
    p_user_id uuid,
    p_merchant_id uuid,
    p_display_name text,
    p_slug text,
    p_whatsapp text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
BEGIN
    INSERT INTO merchants (id, slug, display_name)
    VALUES (p_merchant_id, p_slug, p_display_name);

    INSERT INTO merchant_members (merchant_id, user_id, role)
    VALUES (p_merchant_id, p_user_id, 'owner');

    INSERT INTO merchant_storefronts (merchant_id, whatsapp_number)
    VALUES (p_merchant_id, p_whatsapp);

    INSERT INTO merchant_finance_profiles (merchant_id)
    VALUES (p_merchant_id);

    INSERT INTO merchant_subscriptions (merchant_id)
    VALUES (p_merchant_id);

    PERFORM app.seed_default_money_categories(p_merchant_id);

    RETURN p_merchant_id;
END;
$$;

REVOKE ALL ON FUNCTION app.create_merchant_onboarding(uuid, uuid, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.create_merchant_onboarding(uuid, uuid, text, text, text) TO app_runtime;

CREATE TRIGGER billing_payments_set_updated_at
    BEFORE UPDATE ON billing_payments
    FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
