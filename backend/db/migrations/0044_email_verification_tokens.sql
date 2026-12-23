-- 0044_email_verification_tokens.sql
-- Soft email verification: unverified accounts can still use the workspace,
-- but paid checkout and team invites require a verified email (Google
-- sign-in accounts are verified by Google already).
--
-- Only the SECURITY DEFINER helpers touch the table; app roles get no direct
-- grants. Tokens are single-use, hashed and valid for 24 hours.

CREATE TABLE email_verification_tokens (
    token_hash char(64) PRIMARY KEY,
    user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    email      text NOT NULL,
    expires_at timestamptz NOT NULL,
    used_at    timestamptz,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX email_verification_tokens_user_idx
    ON email_verification_tokens (user_id)
    WHERE used_at IS NULL;

ALTER TABLE email_verification_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE email_verification_tokens FORCE ROW LEVEL SECURITY;
CREATE POLICY email_verification_tokens_migrator_full ON email_verification_tokens
    FOR ALL USING (current_user = 'app_migrator')
    WITH CHECK (current_user = 'app_migrator');

-- Creates a token for the signed-in user and returns the address it was made
-- for, or NULL when the user is already verified / has no email.
CREATE OR REPLACE FUNCTION app.create_email_verification_token(
    p_user_id uuid,
    p_token_hash text,
    p_expires_at timestamptz
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
DECLARE
    v_email text;
BEGIN
    IF app.current_user_id() IS NULL OR p_user_id <> app.current_user_id() THEN
        RAISE EXCEPTION 'ACCESS_DENIED';
    END IF;

    SELECT primary_email INTO v_email
      FROM users
     WHERE id = p_user_id
       AND status = 'active'
       AND email_verified_at IS NULL;
    IF v_email IS NULL THEN
        RETURN NULL;
    END IF;

    UPDATE email_verification_tokens
       SET used_at = now()
     WHERE user_id = p_user_id AND used_at IS NULL;

    INSERT INTO email_verification_tokens (token_hash, user_id, email, expires_at)
    VALUES (p_token_hash, p_user_id, v_email, p_expires_at);
    RETURN v_email;
END;
$$;

-- Marks the matching address verified. Returns the user id, or NULL for an
-- invalid, expired or replayed token.
CREATE OR REPLACE FUNCTION app.consume_email_verification_token(p_token_hash text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
DECLARE
    v_user_id uuid;
    v_email text;
BEGIN
    SELECT user_id, email INTO v_user_id, v_email
      FROM email_verification_tokens
     WHERE token_hash = p_token_hash
       AND used_at IS NULL
       AND expires_at > now()
     FOR UPDATE;
    IF v_user_id IS NULL THEN
        RETURN NULL;
    END IF;

    UPDATE users
       SET email_verified_at = now()
     WHERE id = v_user_id
       AND lower(primary_email) = lower(v_email)
       AND email_verified_at IS NULL;

    UPDATE email_verification_tokens
       SET used_at = now()
     WHERE token_hash = p_token_hash;

    RETURN v_user_id;
END;
$$;

REVOKE ALL ON email_verification_tokens FROM PUBLIC;
REVOKE ALL ON FUNCTION app.create_email_verification_token(uuid, text, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.consume_email_verification_token(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.create_email_verification_token(uuid, text, timestamptz) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.consume_email_verification_token(text) TO app_runtime;
