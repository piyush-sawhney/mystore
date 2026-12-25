-- 0063_google_link_unverified_guard.sql
--
-- Google sign-in must not take over an existing email/password account whose
-- email was never verified. Before this migration, `app.upsert_google_user`
-- matched any user by email and set `email_verified_at = now()`, so someone
-- could pre-register a victim's address with a password and the victim's
-- first Google login would silently share that account (and keep the
-- attacker's password valid).
--
-- The function now returns an explicit outcome. `unverified_conflict` tells
-- the API to refuse the automatic link and ask the person to sign in with
-- their password / verify the email first.

DROP FUNCTION app.upsert_google_user(text, text, text);

CREATE OR REPLACE FUNCTION app.upsert_google_user(
    p_email text,
    p_sub text,
    p_full_name text
)
RETURNS TABLE (user_id uuid, outcome text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
DECLARE
    existing_user_id uuid;
    existing_verified_at timestamptz;
    normalized_email text := lower(btrim(p_email));
    v_outcome text;
BEGIN
    SELECT ui.user_id INTO existing_user_id
    FROM user_identities ui
    WHERE ui.provider = 'google' AND ui.provider_uid = p_sub;

    IF existing_user_id IS NOT NULL THEN
        RETURN QUERY SELECT existing_user_id, 'existing'::text;
        RETURN;
    END IF;

    SELECT u.id, u.email_verified_at
      INTO existing_user_id, existing_verified_at
      FROM users u
     WHERE lower(btrim(u.primary_email)) = normalized_email;

    IF existing_user_id IS NOT NULL AND existing_verified_at IS NULL THEN
        RETURN QUERY SELECT NULL::uuid, 'unverified_conflict'::text;
        RETURN;
    END IF;

    IF existing_user_id IS NULL THEN
        INSERT INTO users (full_name, primary_email, email_verified_at)
        VALUES (p_full_name, normalized_email, now())
        RETURNING id INTO existing_user_id;
        v_outcome := 'created';
    ELSE
        v_outcome := 'linked';
    END IF;

    INSERT INTO user_identities (user_id, provider, provider_uid)
    VALUES (existing_user_id, 'google', p_sub)
    ON CONFLICT (provider, provider_uid) DO NOTHING;

    RETURN QUERY SELECT existing_user_id, v_outcome;
END;
$$;

REVOKE ALL ON FUNCTION app.upsert_google_user(text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.upsert_google_user(text, text, text) TO app_runtime;
