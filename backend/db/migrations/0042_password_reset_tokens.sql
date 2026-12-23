-- 0042_password_reset_tokens.sql
-- Single-use, hashed password-reset tokens (15 minutes). The raw token only
-- ever exists in the email link; the database stores its SHA-256 hash.
--
-- Only the SECURITY DEFINER helpers touch the table; app roles get no direct
-- grants.

CREATE TABLE password_reset_tokens (
    token_hash char(64) PRIMARY KEY,
    user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at timestamptz NOT NULL,
    used_at    timestamptz,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX password_reset_tokens_user_idx
    ON password_reset_tokens (user_id)
    WHERE used_at IS NULL;

ALTER TABLE password_reset_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE password_reset_tokens FORCE ROW LEVEL SECURITY;
CREATE POLICY password_reset_tokens_migrator_full ON password_reset_tokens
    FOR ALL USING (current_user = 'app_migrator')
    WITH CHECK (current_user = 'app_migrator');

-- Creates a token only for an active email/password account. Any older
-- unused token is burned, so a forwarded old email cannot be replayed.
CREATE OR REPLACE FUNCTION app.create_password_reset_token(
    p_email text,
    p_token_hash text,
    p_expires_at timestamptz
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
DECLARE
    v_user_id uuid;
BEGIN
    SELECT u.id INTO v_user_id
      FROM users u
     WHERE lower(u.primary_email) = lower(p_email)
       AND u.status = 'active'
       AND EXISTS (
           SELECT 1 FROM user_identities ui
            WHERE ui.user_id = u.id AND ui.provider = 'email_password'
       );
    IF v_user_id IS NULL THEN
        RETURN false;
    END IF;

    UPDATE password_reset_tokens
       SET used_at = now()
     WHERE user_id = v_user_id AND used_at IS NULL;

    INSERT INTO password_reset_tokens (token_hash, user_id, expires_at)
    VALUES (p_token_hash, v_user_id, p_expires_at);
    RETURN true;
END;
$$;

-- Consumes the token, changes the password and revokes every session. Returns
-- the user id, or NULL for an invalid/expired/replayed token.
CREATE OR REPLACE FUNCTION app.consume_password_reset_token(
    p_token_hash text,
    p_new_credential_hash text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
DECLARE
    v_user_id uuid;
BEGIN
    SELECT user_id INTO v_user_id
      FROM password_reset_tokens
     WHERE token_hash = p_token_hash
       AND used_at IS NULL
       AND expires_at > now()
     FOR UPDATE;
    IF v_user_id IS NULL THEN
        RETURN NULL;
    END IF;

    UPDATE user_identities
       SET credential_hash = p_new_credential_hash,
           updated_at = now()
     WHERE user_id = v_user_id
       AND provider = 'email_password';
    IF NOT FOUND THEN
        RETURN NULL;
    END IF;

    UPDATE password_reset_tokens
       SET used_at = now()
     WHERE token_hash = p_token_hash;

    UPDATE user_sessions
       SET revoked_at = now()
     WHERE user_id = v_user_id AND revoked_at IS NULL;

    RETURN v_user_id;
END;
$$;

REVOKE ALL ON password_reset_tokens FROM PUBLIC;
REVOKE ALL ON FUNCTION app.create_password_reset_token(text, text, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.consume_password_reset_token(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.create_password_reset_token(text, text, timestamptz) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.consume_password_reset_token(text, text) TO app_runtime;
