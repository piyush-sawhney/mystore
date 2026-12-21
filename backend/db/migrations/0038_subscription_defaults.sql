-- 0038_subscription_defaults.sql
-- New subscriptions start on the configured 90+90 trial without rewriting the
-- onboarding helper: a BEFORE INSERT trigger normalises the plan and dates.

ALTER TABLE merchant_subscriptions
    ALTER COLUMN plan_code SET DEFAULT 'trial_90_plus_90';

CREATE OR REPLACE FUNCTION app.init_subscription_defaults()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
DECLARE
    configured_trial_days integer := 90;
BEGIN
    IF NEW.plan_code = 'trial_90d' THEN
        NEW.plan_code := 'trial_90_plus_90';
        NEW.billing_interval := 'free';
    END IF;
    IF NEW.plan_code = 'trial_90_plus_90' THEN
        SELECT trial_days INTO configured_trial_days
          FROM platform_billing_config WHERE id;
        NEW.trial_starts_at := COALESCE(NEW.trial_starts_at, now());
        NEW.trial_ends_at := NEW.trial_starts_at
            + make_interval(days => COALESCE(configured_trial_days, 90));
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS merchant_subscriptions_defaults ON merchant_subscriptions;
CREATE TRIGGER merchant_subscriptions_defaults
    BEFORE INSERT ON merchant_subscriptions
    FOR EACH ROW EXECUTE FUNCTION app.init_subscription_defaults();
