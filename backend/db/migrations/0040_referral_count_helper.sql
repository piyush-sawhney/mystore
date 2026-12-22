-- 0040_referral_count_helper.sql
-- Workspace RLS only exposes the caller's own merchant row, so counting shops
-- attributed to a referral needs a narrow definer helper.

CREATE OR REPLACE FUNCTION app.count_referred_merchants(p_merchant_id uuid)
RETURNS bigint
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
    SELECT count(*)
    FROM merchants m
    WHERE m.referred_by_merchant_id = p_merchant_id
      AND EXISTS (
          SELECT 1 FROM merchant_members mm
          WHERE mm.merchant_id = p_merchant_id
            AND mm.user_id = app.current_user_id()
            AND mm.is_active = true
      );
$$;

REVOKE ALL ON FUNCTION app.count_referred_merchants(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.count_referred_merchants(uuid) TO app_runtime;
