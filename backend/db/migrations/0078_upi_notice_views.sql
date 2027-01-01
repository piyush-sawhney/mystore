-- 0078_upi_notice_views.sql
-- Track how many times the post-UPI-change reminder has been shown so it can
-- disappear after 6 impressions instead of relying on logins.

ALTER TABLE merchant_finance_profiles
    ADD COLUMN IF NOT EXISTS upi_notice_view_count integer NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS upi_notice_viewed_changed_at timestamptz;

-- Existing UPI changes are already past their intro window; only future
-- changes (which move upi_changed_at) start a fresh 6-impression reminder.
UPDATE merchant_finance_profiles
   SET upi_notice_view_count = 6,
       upi_notice_viewed_changed_at = upi_changed_at
 WHERE upi_changed_at IS NOT NULL;

CREATE OR REPLACE FUNCTION app.record_upi_notice_view(p_merchant_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
DECLARE
    v_changed timestamptz;
    v_seen_for timestamptz;
    v_count integer;
BEGIN
    IF app.current_merchant_id() IS NULL OR p_merchant_id <> app.current_merchant_id() THEN
        RAISE EXCEPTION 'ACCESS_DENIED';
    END IF;

    SELECT upi_changed_at,
           upi_notice_viewed_changed_at,
           upi_notice_view_count
      INTO v_changed, v_seen_for, v_count
      FROM merchant_finance_profiles
     WHERE merchant_id = p_merchant_id
     FOR UPDATE;

    IF NOT FOUND OR v_changed IS NULL THEN
        RETURN 0;
    END IF;

    IF v_seen_for IS NOT DISTINCT FROM v_changed THEN
        v_count := COALESCE(v_count, 0) + 1;
    ELSE
        v_count := 1;
    END IF;

    UPDATE merchant_finance_profiles
       SET upi_notice_view_count = v_count,
           upi_notice_viewed_changed_at = v_changed
     WHERE merchant_id = p_merchant_id;

    RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION app.record_upi_notice_view(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.record_upi_notice_view(uuid) TO app_runtime;
