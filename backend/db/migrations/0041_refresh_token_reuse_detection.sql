-- 0041_refresh_token_reuse_detection.sql
-- Keep the short history of rotated refresh tokens. Replaying an already
-- rotated token is treated as theft: the whole session is revoked, so the
-- attacker loses access too.
--
-- Only the SECURITY DEFINER helpers touch the history table; app roles get no
-- direct grants.

CREATE TABLE IF NOT EXISTS user_session_refresh_tokens (
    token_hash  text PRIMARY KEY,
    session_id  uuid NOT NULL REFERENCES user_sessions(id) ON DELETE CASCADE,
    created_at  timestamptz NOT NULL DEFAULT now(),
    rotated_at  timestamptz
);

CREATE INDEX IF NOT EXISTS user_session_refresh_tokens_session_idx
    ON user_session_refresh_tokens (session_id);

-- Existing live sessions keep working: their current token becomes the first
-- history entry.
INSERT INTO user_session_refresh_tokens (token_hash, session_id)
SELECT refresh_token_hash, id FROM user_sessions
ON CONFLICT (token_hash) DO NOTHING;

CREATE OR REPLACE FUNCTION app.create_user_session(
    p_user_id uuid,
    p_refresh_hash text,
    p_device_label text,
    p_expires_at timestamptz
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
DECLARE
    v_session_id uuid;
BEGIN
    INSERT INTO user_sessions (user_id, refresh_token_hash, device_label, expires_at)
    VALUES (p_user_id, p_refresh_hash, p_device_label, p_expires_at)
    RETURNING id INTO v_session_id;

    INSERT INTO user_session_refresh_tokens (token_hash, session_id)
    VALUES (p_refresh_hash, v_session_id)
    ON CONFLICT (token_hash) DO NOTHING;

    RETURN v_session_id;
END;
$$;

CREATE OR REPLACE FUNCTION app.rotate_user_session(
    p_old_hash text,
    p_new_hash text,
    p_device_label text,
    p_expires_at timestamptz
)
RETURNS TABLE (user_id uuid, session_id uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
DECLARE
    v_session_id uuid;
    v_rotated_at timestamptz;
    v_user_id uuid;
BEGIN
    -- A token that is already rotated being presented again means the token
    -- leaked (or a request was replayed). Revoke the session and return
    -- nothing, so both the victim and the attacker have to sign in again.
    SELECT h.session_id, h.rotated_at
      INTO v_session_id, v_rotated_at
      FROM user_session_refresh_tokens h
     WHERE h.token_hash = p_old_hash;

    IF v_session_id IS NOT NULL AND v_rotated_at IS NOT NULL THEN
        UPDATE user_sessions
           SET revoked_at = now()
         WHERE id = v_session_id
           AND revoked_at IS NULL;
        RETURN;
    END IF;

    UPDATE user_sessions
       SET refresh_token_hash = p_new_hash,
           last_used_at = now(),
           device_label = COALESCE(p_device_label, device_label)
     WHERE refresh_token_hash = p_old_hash
       AND revoked_at IS NULL
       AND expires_at > now()
    RETURNING user_sessions.user_id, user_sessions.id
      INTO v_user_id, v_session_id;

    IF v_user_id IS NULL THEN
        RETURN;
    END IF;

    UPDATE user_session_refresh_tokens
       SET rotated_at = now()
     WHERE token_hash = p_old_hash;

    INSERT INTO user_session_refresh_tokens (token_hash, session_id)
    VALUES (p_new_hash, v_session_id)
    ON CONFLICT (token_hash) DO NOTHING;

    RETURN QUERY SELECT v_user_id, v_session_id;
END;
$$;

REVOKE ALL ON user_session_refresh_tokens FROM PUBLIC;
REVOKE ALL ON FUNCTION app.create_user_session(uuid, text, text, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.rotate_user_session(text, text, text, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.create_user_session(uuid, text, text, timestamptz) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.rotate_user_session(text, text, text, timestamptz) TO app_runtime;
