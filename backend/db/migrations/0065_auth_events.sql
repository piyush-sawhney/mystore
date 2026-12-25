-- 0065_auth_events.sql
--
-- Append-only audit trail for authentication and account-security events
-- (register, login success/failure, Google sign-in, MFA, passkey add/remove,
-- password reset, session revocation). Emails are stored only as SHA-256
-- hashes and secrets/passwords/tokens are never written here.

CREATE TABLE IF NOT EXISTS auth_events (
    id          uuid PRIMARY KEY DEFAULT uuidv7(),
    user_id     uuid REFERENCES users(id) ON DELETE SET NULL,
    event       text NOT NULL,
    email_hash  text,
    ip_address  inet,
    user_agent  text,
    metadata    jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS auth_events_user_idx
    ON auth_events (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS auth_events_event_idx
    ON auth_events (event, created_at DESC);

ALTER TABLE auth_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE auth_events FORCE ROW LEVEL SECURITY;

CREATE POLICY auth_events_migrator_full ON auth_events
    FOR ALL USING (current_user = 'app_migrator')
    WITH CHECK (current_user = 'app_migrator');
CREATE POLICY auth_events_admin_select ON auth_events
    FOR SELECT USING (current_user = 'app_admin' AND app.current_user_is_admin());

REVOKE ALL ON auth_events FROM PUBLIC;
GRANT SELECT ON auth_events TO app_admin;

CREATE OR REPLACE FUNCTION app.record_auth_event(
    p_user_id uuid,
    p_event text,
    p_email_hash text,
    p_ip text,
    p_user_agent text,
    p_metadata jsonb DEFAULT '{}'::jsonb
)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
    INSERT INTO auth_events
        (user_id, event, email_hash, ip_address, user_agent, metadata)
    VALUES (
        p_user_id,
        p_event,
        p_email_hash,
        CASE
            WHEN p_ip IS NULL OR p_ip = '' THEN NULL
            ELSE p_ip::inet
        END,
        LEFT(p_user_agent, 300),
        COALESCE(p_metadata, '{}'::jsonb)
    );
$$;

REVOKE ALL ON FUNCTION app.record_auth_event(uuid, text, text, text, text, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.record_auth_event(uuid, text, text, text, text, jsonb) TO app_runtime;
