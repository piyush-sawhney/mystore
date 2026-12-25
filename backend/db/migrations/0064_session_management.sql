-- 0064_session_management.sql
--
-- Settings > Security lists a user's active sessions and can sign out one
-- device or every device. The app runtime role only has SELECT on
-- user_sessions (plus UPDATE on mfa_verified), so the revocations stay in
-- SECURITY DEFINER helpers scoped to the authenticated user, matching the
-- pattern used by app.revoke_user_session (migration 0009).

CREATE OR REPLACE FUNCTION app.revoke_user_session_for_user(
    p_user_id uuid,
    p_session_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
DECLARE
    v_updated integer;
BEGIN
    UPDATE user_sessions
       SET revoked_at = now()
     WHERE id = p_session_id
       AND user_id = p_user_id
       AND revoked_at IS NULL;
    GET DIAGNOSTICS v_updated = ROW_COUNT;
    RETURN v_updated > 0;
END;
$$;

CREATE OR REPLACE FUNCTION app.revoke_all_user_sessions(p_user_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
DECLARE
    v_updated integer;
BEGIN
    UPDATE user_sessions
       SET revoked_at = now()
     WHERE user_id = p_user_id
       AND revoked_at IS NULL;
    GET DIAGNOSTICS v_updated = ROW_COUNT;
    RETURN v_updated;
END;
$$;

REVOKE ALL ON FUNCTION app.revoke_user_session_for_user(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.revoke_all_user_sessions(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.revoke_user_session_for_user(uuid, uuid) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.revoke_all_user_sessions(uuid) TO app_runtime;
