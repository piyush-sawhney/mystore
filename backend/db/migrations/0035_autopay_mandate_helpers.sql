-- 0035_autopay_mandate_helpers.sql
-- Owner-only helpers to attach or clear a Razorpay AutoPay mandate.
-- The workspace role cannot UPDATE merchant_subscriptions directly (RLS and
-- least-privilege grants), so these SECURITY DEFINER functions are the only
-- write path used by the billing API.

CREATE OR REPLACE FUNCTION app.record_autopay_mandate(
    p_merchant_id uuid,
    p_customer_id text,
    p_subscription_id text
)
RETURNS SETOF merchant_subscriptions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM merchant_members
        WHERE merchant_id = p_merchant_id
          AND user_id = app.current_user_id()
          AND role = 'owner'
          AND is_active = true
    ) THEN
        RAISE EXCEPTION 'NOT_WORKSPACE_OWNER';
    END IF;
    IF p_customer_id IS NULL OR btrim(p_customer_id) = ''
       OR p_subscription_id IS NULL OR btrim(p_subscription_id) = '' THEN
        RAISE EXCEPTION 'AUTOPAY_INVALID';
    END IF;
    UPDATE merchant_subscriptions
       SET razorpay_customer_id = COALESCE(razorpay_customer_id, p_customer_id),
           razorpay_subscription_id = p_subscription_id,
           provider = 'razorpay',
           provider_sub_id = p_subscription_id
     WHERE merchant_id = p_merchant_id;
    RETURN QUERY
        SELECT * FROM merchant_subscriptions WHERE merchant_id = p_merchant_id;
END;
$$;

CREATE OR REPLACE FUNCTION app.clear_autopay_mandate(p_merchant_id uuid)
RETURNS SETOF merchant_subscriptions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM merchant_members
        WHERE merchant_id = p_merchant_id
          AND user_id = app.current_user_id()
          AND role = 'owner'
          AND is_active = true
    ) THEN
        RAISE EXCEPTION 'NOT_WORKSPACE_OWNER';
    END IF;
    UPDATE merchant_subscriptions
       SET autopay_enabled = false,
           razorpay_subscription_id = NULL,
           provider_sub_id = NULL
     WHERE merchant_id = p_merchant_id;
    RETURN QUERY
        SELECT * FROM merchant_subscriptions WHERE merchant_id = p_merchant_id;
END;
$$;

REVOKE ALL ON FUNCTION app.record_autopay_mandate(uuid, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.clear_autopay_mandate(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.record_autopay_mandate(uuid, text, text) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.clear_autopay_mandate(uuid) TO app_runtime;
