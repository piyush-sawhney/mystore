-- 0045_mfa_totp.sql
-- Google Authenticator (RFC 6238 TOTP) as a second factor.
--
-- * users.totp_secret holds the base32 secret encrypted at rest (the app
--   encrypts with a key derived from MFA_SECRET_KEY / JWT_SECRET; the DB
--   never sees the plaintext on its own).
-- * totp_last_used_step stops a code being replayed inside its 30s window.
-- * totp_recovery_hashes are SHA-256 hashes of one-time recovery codes.
-- * user_sessions.mfa_verified records that THIS session passed the second
--   factor, so a session stolen before MFA was enabled cannot use the admin
--   surface afterwards.

ALTER TABLE users
    ADD COLUMN totp_secret          text,
    ADD COLUMN totp_enabled_at      timestamptz,
    ADD COLUMN totp_last_used_step  bigint,
    ADD COLUMN totp_recovery_hashes text[] NOT NULL DEFAULT '{}',
    ADD CONSTRAINT users_totp_enabled_has_secret
        CHECK (totp_enabled_at IS NULL OR totp_secret IS NOT NULL);

ALTER TABLE user_sessions
    ADD COLUMN mfa_verified boolean NOT NULL DEFAULT false;

-- 0010 grants only profile columns on users; the MFA columns are self-service
-- (the users_self_update RLS policy still limits rows to the signed-in user).
GRANT UPDATE (totp_secret, totp_enabled_at, totp_last_used_step, totp_recovery_hashes)
    ON users TO app_runtime;
GRANT UPDATE (mfa_verified) ON user_sessions TO app_runtime;
