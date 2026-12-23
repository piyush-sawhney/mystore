-- 0050_admin_storage_packs.sql
-- Complete the three subscription knobs in the founder console: base plan,
-- extra staff seats and extra storage packs. Seats landed in 0048; this adds
-- storage alongside it, same narrow definer pattern.

CREATE OR REPLACE FUNCTION app.admin_set_storage_packs(
    p_merchant_id uuid,
    p_packs integer
)
RETURNS merchant_subscriptions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
DECLARE
    result merchant_subscriptions%ROWTYPE;
BEGIN
    IF NOT app.current_user_is_admin() THEN
        RAISE EXCEPTION 'ACCESS_DENIED';
    END IF;
    IF p_packs IS NULL OR p_packs < 0 OR p_packs > 100 THEN
        RAISE EXCEPTION 'STORAGE_INVALID';
    END IF;

    UPDATE merchant_subscriptions
       SET extra_storage_packs = p_packs
     WHERE merchant_id = p_merchant_id
     RETURNING * INTO result;

    IF result.merchant_id IS NULL THEN
        RAISE EXCEPTION 'MERCHANT_NOT_FOUND';
    END IF;
    RETURN result;
END;
$$;

REVOKE ALL ON FUNCTION app.admin_set_storage_packs(uuid, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.admin_set_storage_packs(uuid, integer) TO app_admin;
