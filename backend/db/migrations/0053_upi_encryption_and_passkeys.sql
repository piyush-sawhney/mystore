-- 0053_upi_encryption_and_passkeys.sql
-- Merchant UPI IDs are payout credentials: they move buyer money. This
-- migration removes them from plaintext reach:
--   * Active/pending UPI IDs are stored as AES-256-GCM ciphertext (key in
--     /run/secrets, AAD-bound to the row) plus an HMAC blind index used only
--     for duplicate/collision checks.
--   * An edit to an already-active UPI ID is staged as pending and only
--     promoted after a cooling-off period by app.activate_due_pending_upis()
--     (called by the worker). First-time setup activates immediately.
--   * The only writers of the ciphertext columns are SECURITY DEFINER
--     functions below; app_runtime loses UPDATE on those columns entirely
--     (column-level grants), and a statement-level trigger aborts any single
--     UPDATE that changes UPI ciphertext on more than one row.
--   * merchant_upi_audit_log is append-only (immutable trigger, no
--     UPDATE/DELETE grants) and records every transition with blind indexes,
--     never plaintext.
--   * app.get_public_upi_payee now returns ciphertext; decryption happens in
--     the API process. The legacy plaintext column is still returned during
--     the transition and dropped by 0054 after the backfill script runs.
--   * WebAuthn passkeys: user_passkeys + single-use webauthn_challenges,
--     accessed only through definer helpers (login is unauthenticated).
--
-- Deploy order: apply 0053 -> deploy app code -> run
-- backend/scripts/backfill_upi_encryption.py -> apply 0054.

-- ---------------------------------------------------------------------------
-- Finance profile: encrypted + pending UPI state.
-- ---------------------------------------------------------------------------
ALTER TABLE merchant_finance_profiles
    ADD COLUMN IF NOT EXISTS upi_ciphertext bytea,
    ADD COLUMN IF NOT EXISTS upi_nonce bytea,
    ADD COLUMN IF NOT EXISTS upi_blind_idx bytea,
    ADD COLUMN IF NOT EXISTS upi_key_version integer NOT NULL DEFAULT 1,
    ADD COLUMN IF NOT EXISTS pending_upi_ciphertext bytea,
    ADD COLUMN IF NOT EXISTS pending_upi_nonce bytea,
    ADD COLUMN IF NOT EXISTS pending_upi_blind_idx bytea,
    ADD COLUMN IF NOT EXISTS pending_upi_payee_name text,
    ADD COLUMN IF NOT EXISTS pending_activates_at timestamptz,
    ADD COLUMN IF NOT EXISTS pending_requested_by uuid REFERENCES users(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS upi_changed_at timestamptz,
    ADD COLUMN IF NOT EXISTS upi_locked boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS upi_qr_paused boolean NOT NULL DEFAULT false;

-- One VPA per shop, and a shop cannot be promised to two buyers at once:
-- the blind index is globally unique for active (and separately pending) IDs.
CREATE UNIQUE INDEX IF NOT EXISTS merchant_finance_upi_blind_idx_uidx
    ON merchant_finance_profiles (upi_blind_idx)
    WHERE upi_blind_idx IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS merchant_finance_pending_upi_blind_idx_uidx
    ON merchant_finance_profiles (pending_upi_blind_idx)
    WHERE pending_upi_blind_idx IS NOT NULL;

-- Runtime may update everyday finance fields, but never the UPI columns:
-- those move only through the definer functions below.
REVOKE UPDATE ON merchant_finance_profiles FROM app_runtime;
GRANT UPDATE (
    upi_payee_name, legal_name, billing_address, gst_enabled, gstin,
    state_code, invoice_prefix, next_invoice_seq, next_order_seq,
    invoice_seq_fiscal_year, updated_at
) ON merchant_finance_profiles TO app_runtime;

-- ---------------------------------------------------------------------------
-- Append-only UPI audit trail.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS merchant_upi_audit_log (
    id             uuid PRIMARY KEY DEFAULT uuidv7(),
    merchant_id    uuid NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
    actor_user_id  uuid REFERENCES users(id) ON DELETE SET NULL,
    action         text NOT NULL CHECK (action IN (
                       'first_set', 'staged', 'activated', 'cancelled',
                       'cancelled_via_link', 'locked', 'unlocked',
                       'qr_paused', 'qr_unpaused', 'backfilled'
                   )),
    source         text,
    old_blind_idx  bytea,
    new_blind_idx  bytea,
    created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS merchant_upi_audit_log_merchant_idx
    ON merchant_upi_audit_log (merchant_id, created_at DESC);

ALTER TABLE merchant_upi_audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE merchant_upi_audit_log FORCE ROW LEVEL SECURITY;
CREATE POLICY merchant_upi_audit_log_migrator_full ON merchant_upi_audit_log
    FOR ALL USING (current_user = 'app_migrator')
    WITH CHECK (current_user = 'app_migrator');
CREATE POLICY merchant_upi_audit_log_workspace_select ON merchant_upi_audit_log
    FOR SELECT USING (
        merchant_id = app.current_merchant_id()
        AND app.access_mode() = 'workspace'
    );
CREATE POLICY merchant_upi_audit_log_worker_select ON merchant_upi_audit_log
    FOR SELECT USING (app.access_mode() = 'worker');
CREATE POLICY merchant_upi_audit_log_admin_select ON merchant_upi_audit_log
    FOR SELECT USING (app.access_mode() = 'admin');

REVOKE ALL ON merchant_upi_audit_log FROM PUBLIC;
GRANT SELECT, INSERT ON merchant_upi_audit_log TO app_runtime;
GRANT SELECT ON merchant_upi_audit_log TO app_worker, app_admin;

CREATE OR REPLACE FUNCTION app.merchant_upi_audit_immutable()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION 'MERCHANT_UPI_AUDIT_IMMUTABLE';
END;
$$;

DROP TRIGGER IF EXISTS merchant_upi_audit_log_immutable ON merchant_upi_audit_log;
CREATE TRIGGER merchant_upi_audit_log_immutable
    BEFORE UPDATE OR DELETE ON merchant_upi_audit_log
    FOR EACH ROW EXECUTE FUNCTION app.merchant_upi_audit_immutable();

-- ---------------------------------------------------------------------------
-- One-tap cancel tokens for staged UPI changes (single-use, hashed).
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS upi_cancel_tokens (
    token_hash char(64) PRIMARY KEY,
    merchant_id uuid NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
    blind_idx   bytea NOT NULL,
    created_by  uuid REFERENCES users(id) ON DELETE SET NULL,
    expires_at  timestamptz NOT NULL,
    used_at     timestamptz,
    created_at  timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE upi_cancel_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE upi_cancel_tokens FORCE ROW LEVEL SECURITY;
CREATE POLICY upi_cancel_tokens_migrator_full ON upi_cancel_tokens
    FOR ALL USING (current_user = 'app_migrator')
    WITH CHECK (current_user = 'app_migrator');
CREATE POLICY upi_cancel_tokens_workspace_all ON upi_cancel_tokens
    FOR ALL USING (
        merchant_id = app.current_merchant_id()
        AND app.access_mode() = 'workspace'
    )
    WITH CHECK (
        merchant_id = app.current_merchant_id()
        AND app.access_mode() = 'workspace'
    );

REVOKE ALL ON upi_cancel_tokens FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON upi_cancel_tokens TO app_runtime;

-- ---------------------------------------------------------------------------
-- UPI definer functions. Runtime callers must be inside their workspace
-- transaction (merchant GUC set); the worker may only activate due rows.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.upi_blind_owner(p_blind bytea)
RETURNS TABLE (merchant_id uuid, state text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
    SELECT f.merchant_id, 'active' FROM merchant_finance_profiles f
     WHERE f.upi_blind_idx = p_blind
    UNION ALL
    SELECT f.merchant_id, 'pending' FROM merchant_finance_profiles f
     WHERE f.pending_upi_blind_idx = p_blind;
$$;

CREATE OR REPLACE FUNCTION app.set_upi_active(
    p_merchant_id uuid,
    p_ciphertext bytea,
    p_nonce bytea,
    p_blind bytea,
    p_payee_name text,
    p_actor uuid,
    p_action text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
DECLARE
    v_old_blind bytea;
BEGIN
    IF app.current_merchant_id() IS NULL OR p_merchant_id <> app.current_merchant_id() THEN
        RAISE EXCEPTION 'ACCESS_DENIED';
    END IF;
    SELECT upi_blind_idx INTO v_old_blind
      FROM merchant_finance_profiles WHERE merchant_id = p_merchant_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'FINANCE_PROFILE_NOT_FOUND';
    END IF;
    UPDATE merchant_finance_profiles
       SET upi_ciphertext = p_ciphertext,
           upi_nonce = p_nonce,
           upi_blind_idx = p_blind,
           upi_key_version = 1,
           upi_payee_name = COALESCE(p_payee_name, upi_payee_name),
           pending_upi_ciphertext = NULL,
           pending_upi_nonce = NULL,
           pending_upi_blind_idx = NULL,
           pending_upi_payee_name = NULL,
           pending_activates_at = NULL,
           pending_requested_by = NULL,
           upi_changed_at = now(),
           upi_qr_paused = false
     WHERE merchant_id = p_merchant_id;
    INSERT INTO merchant_upi_audit_log
        (merchant_id, actor_user_id, action, source, old_blind_idx, new_blind_idx)
    VALUES (p_merchant_id, p_actor, p_action, 'settings', v_old_blind, p_blind);
END;
$$;

CREATE OR REPLACE FUNCTION app.stage_pending_upi(
    p_merchant_id uuid,
    p_ciphertext bytea,
    p_nonce bytea,
    p_blind bytea,
    p_payee_name text,
    p_actor uuid,
    p_activates_at timestamptz
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
DECLARE
    v_old_blind bytea;
BEGIN
    IF app.current_merchant_id() IS NULL OR p_merchant_id <> app.current_merchant_id() THEN
        RAISE EXCEPTION 'ACCESS_DENIED';
    END IF;
    SELECT upi_blind_idx INTO v_old_blind
      FROM merchant_finance_profiles WHERE merchant_id = p_merchant_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'FINANCE_PROFILE_NOT_FOUND';
    END IF;
    UPDATE merchant_finance_profiles
       SET pending_upi_ciphertext = p_ciphertext,
           pending_upi_nonce = p_nonce,
           pending_upi_blind_idx = p_blind,
           pending_upi_payee_name = p_payee_name,
           pending_activates_at = p_activates_at,
           pending_requested_by = p_actor
     WHERE merchant_id = p_merchant_id;
    INSERT INTO merchant_upi_audit_log
        (merchant_id, actor_user_id, action, source, old_blind_idx, new_blind_idx)
    VALUES (p_merchant_id, p_actor, 'staged', 'settings', v_old_blind, p_blind);
END;
$$;

CREATE OR REPLACE FUNCTION app.activate_pending_upi(p_merchant_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
DECLARE
    v_row record;
BEGIN
    IF session_user <> 'app_worker'
       AND (app.current_merchant_id() IS NULL OR p_merchant_id <> app.current_merchant_id()) THEN
        RAISE EXCEPTION 'ACCESS_DENIED';
    END IF;
    SELECT * INTO v_row FROM merchant_finance_profiles
     WHERE merchant_id = p_merchant_id
       AND pending_activates_at IS NOT NULL
       AND pending_activates_at <= now()
     FOR UPDATE;
    IF NOT FOUND THEN
        RETURN false;
    END IF;
    UPDATE merchant_finance_profiles
       SET upi_ciphertext = v_row.pending_upi_ciphertext,
           upi_nonce = v_row.pending_upi_nonce,
           upi_blind_idx = v_row.pending_upi_blind_idx,
           upi_key_version = 1,
           upi_payee_name = COALESCE(v_row.pending_upi_payee_name, upi_payee_name),
           pending_upi_ciphertext = NULL,
           pending_upi_nonce = NULL,
           pending_upi_blind_idx = NULL,
           pending_upi_payee_name = NULL,
           pending_activates_at = NULL,
           upi_changed_at = now(),
           upi_qr_paused = false
     WHERE merchant_id = p_merchant_id;
    INSERT INTO merchant_upi_audit_log
        (merchant_id, actor_user_id, action, source, old_blind_idx, new_blind_idx)
    VALUES (p_merchant_id, v_row.pending_requested_by, 'activated', 'worker',
            v_row.upi_blind_idx, v_row.pending_upi_blind_idx);
    RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION app.activate_due_pending_upis()
RETURNS TABLE (merchant_id uuid, new_ciphertext bytea, new_nonce bytea)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
DECLARE
    v_row record;
BEGIN
    FOR v_row IN
        SELECT f.merchant_id, f.pending_upi_ciphertext, f.pending_upi_nonce
          FROM merchant_finance_profiles f
         WHERE f.pending_activates_at IS NOT NULL
           AND f.pending_activates_at <= now()
         ORDER BY f.pending_activates_at
         FOR UPDATE SKIP LOCKED
    LOOP
        IF app.activate_pending_upi(v_row.merchant_id) THEN
            merchant_id := v_row.merchant_id;
            new_ciphertext := v_row.pending_upi_ciphertext;
            new_nonce := v_row.pending_upi_nonce;
            RETURN NEXT;
        END IF;
    END LOOP;
    RETURN;
END;
$$;

CREATE OR REPLACE FUNCTION app.cancel_pending_upi(
    p_merchant_id uuid,
    p_actor uuid,
    p_action text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
DECLARE
    v_old_blind bytea;
    v_pending_blind bytea;
BEGIN
    IF app.current_merchant_id() IS NULL OR p_merchant_id <> app.current_merchant_id() THEN
        RAISE EXCEPTION 'ACCESS_DENIED';
    END IF;
    SELECT upi_blind_idx, pending_upi_blind_idx
      INTO v_old_blind, v_pending_blind
      FROM merchant_finance_profiles WHERE merchant_id = p_merchant_id FOR UPDATE;
    IF NOT FOUND OR v_pending_blind IS NULL THEN
        RETURN false;
    END IF;
    UPDATE merchant_finance_profiles
       SET pending_upi_ciphertext = NULL,
           pending_upi_nonce = NULL,
           pending_upi_blind_idx = NULL,
           pending_upi_payee_name = NULL,
           pending_activates_at = NULL,
           pending_requested_by = NULL
     WHERE merchant_id = p_merchant_id;
    INSERT INTO merchant_upi_audit_log
        (merchant_id, actor_user_id, action, source, old_blind_idx, new_blind_idx)
    VALUES (p_merchant_id, p_actor, p_action, 'settings', v_old_blind, v_pending_blind);
    RETURN true;
END;
$$;

CREATE OR REPLACE FUNCTION app.set_upi_locked(
    p_merchant_id uuid,
    p_locked boolean,
    p_actor uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
BEGIN
    IF app.current_merchant_id() IS NULL OR p_merchant_id <> app.current_merchant_id() THEN
        RAISE EXCEPTION 'ACCESS_DENIED';
    END IF;
    UPDATE merchant_finance_profiles
       SET upi_locked = p_locked
     WHERE merchant_id = p_merchant_id;
    INSERT INTO merchant_upi_audit_log
        (merchant_id, actor_user_id, action, source)
    VALUES (p_merchant_id, p_actor, CASE WHEN p_locked THEN 'locked' ELSE 'unlocked' END, 'settings');
END;
$$;

-- Burst response: pause QRs for shops inside a suspicious edit window. A
-- runtime caller may only pause its own shop, or shops with a staged change
-- in the last 10 minutes (the burst set); the worker may pause any of them.
CREATE OR REPLACE FUNCTION app.pause_upi_qr(p_merchant_id uuid, p_actor uuid DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
BEGIN
    IF session_user NOT IN ('app_worker', 'app_admin')
       AND NOT (
           p_merchant_id = app.current_merchant_id()
           OR EXISTS (
               SELECT 1 FROM merchant_upi_audit_log a
                WHERE a.merchant_id = p_merchant_id
                  AND a.action = 'staged'
                  AND a.created_at > now() - interval '10 minutes'
           )
       ) THEN
        RAISE EXCEPTION 'ACCESS_DENIED';
    END IF;
    UPDATE merchant_finance_profiles
       SET upi_qr_paused = true
     WHERE merchant_id = p_merchant_id AND upi_qr_paused = false;
    IF FOUND THEN
        INSERT INTO merchant_upi_audit_log
            (merchant_id, actor_user_id, action, source)
        VALUES (p_merchant_id, p_actor, 'qr_paused', 'burst_guard');
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION app.unpause_upi_qr(p_merchant_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
BEGIN
    IF NOT app.current_user_is_admin() THEN
        RAISE EXCEPTION 'ACCESS_DENIED';
    END IF;
    UPDATE merchant_finance_profiles
       SET upi_qr_paused = false
     WHERE merchant_id = p_merchant_id AND upi_qr_paused = true;
    IF FOUND THEN
        INSERT INTO merchant_upi_audit_log
            (merchant_id, actor_user_id, action, source)
        VALUES (p_merchant_id, app.current_user_id(), 'qr_unpaused', 'admin');
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION app.upi_burst_merchants(p_within_minutes integer)
RETURNS TABLE (merchant_id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
    SELECT DISTINCT a.merchant_id
      FROM merchant_upi_audit_log a
     WHERE a.action = 'staged'
       AND a.created_at > now() - make_interval(mins => p_within_minutes);
$$;

CREATE OR REPLACE FUNCTION app.consume_upi_cancel_token(p_token_hash text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
DECLARE
    v_merchant_id uuid;
    v_blind bytea;
    v_created_by uuid;
    v_active_blind bytea;
    v_pending_blind bytea;
BEGIN
    SELECT merchant_id, blind_idx, created_by
      INTO v_merchant_id, v_blind, v_created_by
      FROM upi_cancel_tokens
     WHERE token_hash = p_token_hash
       AND used_at IS NULL
       AND expires_at > now()
     FOR UPDATE;
    IF v_merchant_id IS NULL THEN
        RETURN NULL;
    END IF;
    SELECT upi_blind_idx, pending_upi_blind_idx
      INTO v_active_blind, v_pending_blind
      FROM merchant_finance_profiles
     WHERE merchant_id = v_merchant_id
     FOR UPDATE;
    -- The token only cancels the exact change it was minted for.
    IF v_pending_blind IS DISTINCT FROM v_blind THEN
        RETURN NULL;
    END IF;
    UPDATE merchant_finance_profiles
       SET pending_upi_ciphertext = NULL,
           pending_upi_nonce = NULL,
           pending_upi_blind_idx = NULL,
           pending_upi_payee_name = NULL,
           pending_activates_at = NULL,
           pending_requested_by = NULL
     WHERE merchant_id = v_merchant_id;
    UPDATE upi_cancel_tokens
       SET used_at = now()
     WHERE token_hash = p_token_hash;
    INSERT INTO merchant_upi_audit_log
        (merchant_id, actor_user_id, action, source, old_blind_idx, new_blind_idx)
    VALUES (v_merchant_id, v_created_by, 'cancelled_via_link', 'email_link',
            v_active_blind, v_blind);
    RETURN v_merchant_id;
END;
$$;

-- Backfill support: only reachable with a migrator/superuser connection
-- (no app role gets EXECUTE), used by scripts/backfill_upi_encryption.py.
CREATE OR REPLACE FUNCTION app.list_merchants_needing_upi_backfill()
RETURNS TABLE (merchant_id uuid, legacy_upi_id text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
    SELECT f.merchant_id, f.upi_id
      FROM merchant_finance_profiles f
     WHERE f.upi_id IS NOT NULL AND f.upi_ciphertext IS NULL;
$$;

-- Public payee lookup returns ciphertext only; the API process decrypts.
DROP FUNCTION IF EXISTS app.get_public_upi_payee(uuid);

CREATE OR REPLACE FUNCTION app.get_public_upi_payee(p_merchant_id uuid)
RETURNS TABLE (
    upi_id text,
    upi_ciphertext bytea,
    upi_nonce bytea,
    upi_payee_name text,
    upi_qr_paused boolean
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
    SELECT f.upi_id,
           f.upi_ciphertext,
           f.upi_nonce,
           COALESCE(f.upi_payee_name, f.legal_name, m.display_name),
           f.upi_qr_paused
    FROM merchant_finance_profiles f
    JOIN merchants m ON m.id = f.merchant_id
    WHERE f.merchant_id = p_merchant_id;
$$;

REVOKE ALL ON FUNCTION app.upi_blind_owner(bytea) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.set_upi_active(uuid, bytea, bytea, bytea, text, uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.stage_pending_upi(uuid, bytea, bytea, bytea, text, uuid, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.activate_pending_upi(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.activate_due_pending_upis() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.cancel_pending_upi(uuid, uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.set_upi_locked(uuid, boolean, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.pause_upi_qr(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.unpause_upi_qr(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.upi_burst_merchants(integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.consume_upi_cancel_token(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.list_merchants_needing_upi_backfill() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.get_public_upi_payee(uuid) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION app.upi_blind_owner(bytea) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.set_upi_active(uuid, bytea, bytea, bytea, text, uuid, text) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.stage_pending_upi(uuid, bytea, bytea, bytea, text, uuid, timestamptz) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.cancel_pending_upi(uuid, uuid, text) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.set_upi_locked(uuid, boolean, uuid) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.pause_upi_qr(uuid, uuid) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.upi_burst_merchants(integer) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.consume_upi_cancel_token(text) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.get_public_upi_payee(uuid) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.activate_pending_upi(uuid) TO app_worker;
GRANT EXECUTE ON FUNCTION app.activate_due_pending_upis() TO app_worker;
GRANT EXECUTE ON FUNCTION app.pause_upi_qr(uuid, uuid) TO app_worker, app_admin;
GRANT EXECUTE ON FUNCTION app.unpause_upi_qr(uuid) TO app_admin;

-- ---------------------------------------------------------------------------
-- Bulk-update guard: no single UPDATE may move UPI ciphertext for >1 shop.
-- Definer functions above update exactly one row per statement, so they are
-- unaffected; a compromised writer doing UPDATE ... SET ciphertext=...
-- across the table is aborted.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.upi_bulk_update_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF (
        SELECT count(*)
          FROM new_rows n
          JOIN old_rows o ON o.merchant_id = n.merchant_id
         WHERE n.upi_ciphertext IS DISTINCT FROM o.upi_ciphertext
            OR n.pending_upi_ciphertext IS DISTINCT FROM o.pending_upi_ciphertext
            OR n.upi_blind_idx IS DISTINCT FROM o.upi_blind_idx
            OR n.pending_upi_blind_idx IS DISTINCT FROM o.pending_upi_blind_idx
    ) > 1 THEN
        RAISE EXCEPTION 'UPI_BULK_UPDATE_BLOCKED';
    END IF;
    RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS merchant_finance_profiles_upi_bulk_guard
    ON merchant_finance_profiles;
CREATE TRIGGER merchant_finance_profiles_upi_bulk_guard
    AFTER UPDATE ON merchant_finance_profiles
    REFERENCING OLD TABLE AS old_rows NEW TABLE AS new_rows
    FOR EACH STATEMENT
    EXECUTE FUNCTION app.upi_bulk_update_guard();

-- ---------------------------------------------------------------------------
-- Passkeys (WebAuthn).
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS user_passkeys (
    id             uuid PRIMARY KEY DEFAULT uuidv7(),
    user_id        uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    credential_id  bytea NOT NULL UNIQUE,
    public_key     bytea NOT NULL,
    transports     jsonb NOT NULL DEFAULT '[]'::jsonb,
    name           text,
    sign_count     bigint NOT NULL DEFAULT 0,
    created_at     timestamptz NOT NULL DEFAULT now(),
    last_used_at   timestamptz
);

ALTER TABLE user_passkeys ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_passkeys FORCE ROW LEVEL SECURITY;
CREATE POLICY user_passkeys_migrator_full ON user_passkeys
    FOR ALL USING (current_user = 'app_migrator')
    WITH CHECK (current_user = 'app_migrator');
CREATE POLICY user_passkeys_self_all ON user_passkeys
    FOR ALL USING (user_id = app.current_user_id())
    WITH CHECK (user_id = app.current_user_id());

REVOKE ALL ON user_passkeys FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON user_passkeys TO app_runtime;

CREATE TABLE IF NOT EXISTS webauthn_challenges (
    id          uuid PRIMARY KEY DEFAULT uuidv7(),
    user_id     uuid REFERENCES users(id) ON DELETE CASCADE,
    purpose     text NOT NULL CHECK (purpose IN ('register', 'login', 'stepup')),
    merchant_id uuid REFERENCES merchants(id) ON DELETE CASCADE,
    challenge   bytea NOT NULL,
    expires_at  timestamptz NOT NULL,
    used_at     timestamptz,
    created_at  timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE webauthn_challenges ENABLE ROW LEVEL SECURITY;
ALTER TABLE webauthn_challenges FORCE ROW LEVEL SECURITY;
CREATE POLICY webauthn_challenges_migrator_full ON webauthn_challenges
    FOR ALL USING (current_user = 'app_migrator')
    WITH CHECK (current_user = 'app_migrator');

REVOKE ALL ON webauthn_challenges FROM PUBLIC;

CREATE OR REPLACE FUNCTION app.create_webauthn_challenge(
    p_user_id uuid,
    p_purpose text,
    p_merchant_id uuid,
    p_challenge bytea,
    p_expires_at timestamptz
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
DECLARE
    v_id uuid;
BEGIN
    IF p_purpose <> 'login'
       AND (p_user_id IS NULL OR p_user_id <> app.current_user_id()) THEN
        RAISE EXCEPTION 'ACCESS_DENIED';
    END IF;
    INSERT INTO webauthn_challenges (user_id, purpose, merchant_id, challenge, expires_at)
    VALUES (p_user_id, p_purpose, p_merchant_id, p_challenge, p_expires_at)
    RETURNING id INTO v_id;
    RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION app.consume_webauthn_challenge(p_id uuid)
RETURNS TABLE (user_id uuid, purpose text, merchant_id uuid, challenge bytea)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
BEGIN
    RETURN QUERY
    UPDATE webauthn_challenges c
       SET used_at = now()
     WHERE c.id = p_id AND c.used_at IS NULL AND c.expires_at > now()
    RETURNING c.user_id, c.purpose, c.merchant_id, c.challenge;
END;
$$;

CREATE OR REPLACE FUNCTION app.get_passkey_by_credential(p_credential_id bytea)
RETURNS TABLE (passkey_id uuid, user_id uuid, public_key bytea, sign_count bigint)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
    SELECT p.id, p.user_id, p.public_key, p.sign_count
      FROM user_passkeys p
     WHERE p.credential_id = p_credential_id;
$$;

CREATE OR REPLACE FUNCTION app.touch_passkey(p_credential_id bytea, p_new_sign_count bigint)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
DECLARE
    v_updated integer;
BEGIN
    UPDATE user_passkeys
       SET sign_count = GREATEST(sign_count, p_new_sign_count),
           last_used_at = now()
     WHERE credential_id = p_credential_id;
    GET DIAGNOSTICS v_updated = ROW_COUNT;
    RETURN v_updated > 0;
END;
$$;

REVOKE ALL ON FUNCTION app.create_webauthn_challenge(uuid, text, uuid, bytea, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.consume_webauthn_challenge(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.get_passkey_by_credential(bytea) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.touch_passkey(bytea, bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.create_webauthn_challenge(uuid, text, uuid, bytea, timestamptz) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.consume_webauthn_challenge(uuid) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.get_passkey_by_credential(bytea) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.touch_passkey(bytea, bigint) TO app_runtime;

-- Worker reads owner emails for activation alerts (same pattern the invoice
-- delivery job already assumes).
GRANT SELECT (id, primary_email) ON users TO app_worker;
CREATE POLICY users_worker_select ON users
    FOR SELECT USING (app.access_mode() = 'worker');
