-- 0012_api_idempotency_and_admin_telemetry.sql
-- Zero-Redis idempotency, usage snapshots and audited founder-admin telemetry.

CREATE TABLE api_idempotency_keys (
    id              uuid PRIMARY KEY DEFAULT uuidv7(),
    idempotency_key text NOT NULL UNIQUE,
    user_id         uuid,
    method          text NOT NULL,
    path            text NOT NULL,
    request_hash    char(64) NOT NULL,
    status          text NOT NULL DEFAULT 'in_progress'
                    CHECK (status IN ('in_progress', 'completed', 'failed')),
    response_status integer,
    response_body   jsonb,
    created_at      timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX api_idempotency_keys_created_idx
    ON api_idempotency_keys (created_at);
CREATE INDEX api_idempotency_keys_in_progress_idx
    ON api_idempotency_keys (created_at)
    WHERE status = 'in_progress';

CREATE TABLE merchant_usage_snapshots (
    merchant_id             uuid PRIMARY KEY REFERENCES merchants(id) ON DELETE CASCADE,
    orders_confirmed_total  bigint NOT NULL DEFAULT 0 CHECK (orders_confirmed_total >= 0),
    orders_confirmed_30d    integer NOT NULL DEFAULT 0 CHECK (orders_confirmed_30d >= 0),
    gmv_paise_total         bigint NOT NULL DEFAULT 0 CHECK (gmv_paise_total >= 0),
    active_items            integer NOT NULL DEFAULT 0 CHECK (active_items >= 0),
    manual_orders_this_month integer NOT NULL DEFAULT 0 CHECK (manual_orders_this_month >= 0),
    khata_debits_this_month integer NOT NULL DEFAULT 0 CHECK (khata_debits_this_month >= 0),
    last_order_at           timestamptz,
    updated_at              timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE admin_audit_log (
    id                 uuid PRIMARY KEY DEFAULT uuidv7(),
    actor_user_id      uuid REFERENCES users(id) ON DELETE SET NULL,
    action             text NOT NULL,
    target_merchant_id uuid REFERENCES merchants(id) ON DELETE SET NULL,
    details            jsonb NOT NULL DEFAULT '{}',
    created_at         timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX admin_audit_log_created_idx
    ON admin_audit_log (created_at DESC, id DESC);
CREATE INDEX admin_audit_log_merchant_idx
    ON admin_audit_log (target_merchant_id, created_at DESC)
    WHERE target_merchant_id IS NOT NULL;

CREATE TRIGGER merchant_usage_snapshots_set_updated_at
    BEFORE UPDATE ON merchant_usage_snapshots
    FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

ALTER TABLE merchant_usage_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE merchant_usage_snapshots FORCE ROW LEVEL SECURITY;
ALTER TABLE admin_audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin_audit_log FORCE ROW LEVEL SECURITY;

CREATE POLICY merchant_usage_snapshots_migrator_full ON merchant_usage_snapshots
    FOR ALL USING (current_user = 'app_migrator')
    WITH CHECK (current_user = 'app_migrator');
CREATE POLICY merchant_usage_snapshots_workspace_select ON merchant_usage_snapshots
    FOR SELECT USING (merchant_id = app.current_merchant_id() AND app.access_mode() = 'workspace');
CREATE POLICY merchant_usage_snapshots_worker_all ON merchant_usage_snapshots
    FOR ALL USING (app.access_mode() = 'worker')
    WITH CHECK (app.access_mode() = 'worker');
CREATE POLICY merchant_usage_snapshots_admin_select ON merchant_usage_snapshots
    FOR SELECT USING (app.current_user_is_admin());

CREATE POLICY admin_audit_log_migrator_full ON admin_audit_log
    FOR ALL USING (current_user = 'app_migrator')
    WITH CHECK (current_user = 'app_migrator');
CREATE POLICY admin_audit_log_admin_select ON admin_audit_log
    FOR SELECT USING (app.current_user_is_admin());
CREATE POLICY admin_audit_log_admin_insert ON admin_audit_log
    FOR INSERT WITH CHECK (app.current_user_is_admin());

GRANT SELECT, INSERT, UPDATE ON api_idempotency_keys TO app_runtime;
GRANT SELECT, DELETE ON api_idempotency_keys TO app_worker;
GRANT SELECT ON merchant_usage_snapshots TO app_runtime;
GRANT SELECT, INSERT, UPDATE ON merchant_usage_snapshots TO app_worker;
GRANT SELECT ON merchant_usage_snapshots TO app_admin;
GRANT SELECT, INSERT ON admin_audit_log TO app_admin;
