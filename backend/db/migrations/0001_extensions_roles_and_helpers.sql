-- 0001_extensions_roles_and_helpers.sql
-- PostgreSQL 18 foundation: extensions, roles, app schema, GUC helpers.
-- Run as a bootstrap superuser (or a role with CREATEROLE/CREATEDB).

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- ---------------------------------------------------------------------------
-- Least-privilege roles. Passwords are intentionally NOT set here; set them
-- through your deployment secret manager / compose init script.
-- ---------------------------------------------------------------------------
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_migrator') THEN
        CREATE ROLE app_migrator LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') THEN
        CREATE ROLE app_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_worker') THEN
        CREATE ROLE app_worker LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_admin') THEN
        CREATE ROLE app_admin LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
    END IF;
END
$$;

CREATE SCHEMA IF NOT EXISTS app AUTHORIZATION app_migrator;

GRANT USAGE ON SCHEMA public TO app_runtime, app_worker, app_admin;
GRANT USAGE ON SCHEMA app TO app_runtime, app_worker, app_admin;

-- Allow the migrator to SET ROLE for the verification suite.
GRANT app_runtime, app_worker, app_admin TO app_migrator;

-- ---------------------------------------------------------------------------
-- Shared updated_at trigger.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    NEW.updated_at := now();
    RETURN NEW;
END;
$$;

-- ---------------------------------------------------------------------------
-- PgBouncer-safe, transaction-local GUC accessors.
-- They are STABLE so the planner evaluates them once per statement.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.current_merchant_id()
RETURNS uuid
LANGUAGE sql
STABLE
AS $$
    SELECT NULLIF(current_setting('app.current_merchant_id', true), '')::uuid;
$$;

CREATE OR REPLACE FUNCTION app.current_user_id()
RETURNS uuid
LANGUAGE sql
STABLE
AS $$
    SELECT NULLIF(current_setting('app.current_user_id', true), '')::uuid;
$$;

CREATE OR REPLACE FUNCTION app.current_order_id()
RETURNS uuid
LANGUAGE sql
STABLE
AS $$
    SELECT NULLIF(current_setting('app.current_order_id', true), '')::uuid;
$$;

CREATE OR REPLACE FUNCTION app.access_mode()
RETURNS text
LANGUAGE sql
STABLE
AS $$
    SELECT COALESCE(NULLIF(current_setting('app.access_mode', true), ''), 'none');
$$;

GRANT EXECUTE ON FUNCTION app.current_merchant_id() TO app_runtime, app_worker, app_admin;
GRANT EXECUTE ON FUNCTION app.current_user_id() TO app_runtime, app_worker, app_admin;
GRANT EXECUTE ON FUNCTION app.current_order_id() TO app_runtime, app_worker, app_admin;
GRANT EXECUTE ON FUNCTION app.access_mode() TO app_runtime, app_worker, app_admin;
