-- 0002_identity_and_sessions.sql
-- Identity, OAuth/email identities, long-lived PWA sessions, VAPID push endpoints.

CREATE TABLE users (
    id                  uuid PRIMARY KEY DEFAULT uuidv7(),
    full_name           text NOT NULL,
    primary_email       text,
    primary_phone       text,
    email_verified_at   timestamptz,
    phone_verified_at   timestamptz,
    status              text NOT NULL DEFAULT 'active'
                        CHECK (status IN ('active', 'suspended', 'deleted')),
    is_platform_admin   boolean NOT NULL DEFAULT false,
    created_at          timestamptz NOT NULL DEFAULT now(),
    updated_at          timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT users_contact_required
        CHECK (primary_email IS NOT NULL OR primary_phone IS NOT NULL),
    CONSTRAINT users_email_lower
        CHECK (primary_email IS NULL OR primary_email = lower(btrim(primary_email))),
    CONSTRAINT users_phone_e164
        CHECK (primary_phone IS NULL OR primary_phone ~ '^\+[1-9][0-9]{6,14}$')
);

CREATE UNIQUE INDEX users_primary_email_uq
    ON users (lower(btrim(primary_email)))
    WHERE primary_email IS NOT NULL;
CREATE UNIQUE INDEX users_primary_phone_uq
    ON users (primary_phone)
    WHERE primary_phone IS NOT NULL;

CREATE TABLE user_identities (
    id              uuid PRIMARY KEY DEFAULT uuidv7(),
    user_id         uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    provider        text NOT NULL
                    CHECK (provider IN ('google', 'email_password', 'passkey', 'phone_otp')),
    provider_uid    text NOT NULL,
    credential_hash text,
    created_at      timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT user_identities_provider_uid_uq UNIQUE (provider, provider_uid)
);

CREATE INDEX user_identities_user_idx ON user_identities (user_id);

CREATE TABLE user_sessions (
    id                  uuid PRIMARY KEY DEFAULT uuidv7(),
    user_id             uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    refresh_token_hash  text NOT NULL UNIQUE,
    device_label        text,
    last_used_at        timestamptz NOT NULL DEFAULT now(),
    expires_at          timestamptz NOT NULL,
    revoked_at          timestamptz,
    created_at          timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX user_sessions_user_active_idx
    ON user_sessions (user_id, expires_at DESC)
    WHERE revoked_at IS NULL;

CREATE TABLE push_subscriptions (
    id              uuid PRIMARY KEY DEFAULT uuidv7(),
    user_id         uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    endpoint        text NOT NULL UNIQUE,
    p256dh_key      text NOT NULL,
    auth_key        text NOT NULL,
    device_label    varchar(120),
    is_active       boolean NOT NULL DEFAULT true,
    last_success_at timestamptz,
    failure_count   integer NOT NULL DEFAULT 0 CHECK (failure_count >= 0),
    created_at      timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX push_subscriptions_user_active_idx
    ON push_subscriptions (user_id)
    WHERE is_active = true;

CREATE TRIGGER users_set_updated_at
    BEFORE UPDATE ON users
    FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

CREATE TRIGGER user_identities_set_updated_at
    BEFORE UPDATE ON user_identities
    FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

CREATE TRIGGER push_subscriptions_set_updated_at
    BEFORE UPDATE ON push_subscriptions
    FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
