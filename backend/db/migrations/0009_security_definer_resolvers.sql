-- 0009_security_definer_resolvers.sql
-- Audited pre-tenant / auth helpers. Owned by app_migrator, locked search_path,
-- minimal EXECUTE grants.

-- ---------------------------------------------------------------------------
-- Admin check (used by RLS policies for app_admin / admin router).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.current_user_is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
    SELECT EXISTS (
        SELECT 1 FROM users
        WHERE id = app.current_user_id()
          AND is_platform_admin = true
          AND status = 'active'
    );
$$;

-- ---------------------------------------------------------------------------
-- Public slug resolution (200 / 301 / 404 decision is made by the service).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.resolve_merchant_by_slug(p_slug text)
RETURNS TABLE (
    merchant_id uuid,
    current_slug text,
    is_redirect boolean,
    is_live boolean,
    status text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
    WITH direct AS (
        SELECT m.id AS merchant_id,
               m.slug AS current_slug,
               false AS is_redirect,
               COALESCE(s.is_live, false) AS is_live,
               m.status
        FROM merchants m
        LEFT JOIN merchant_storefronts s ON s.merchant_id = m.id
        WHERE m.slug = p_slug
    ),
    historical AS (
        SELECT m.id AS merchant_id,
               m.slug AS current_slug,
               true AS is_redirect,
               COALESCE(s.is_live, false) AS is_live,
               m.status
        FROM merchant_slug_history h
        JOIN merchants m ON m.id = h.merchant_id
        LEFT JOIN merchant_storefronts s ON s.merchant_id = m.id
        WHERE h.slug = p_slug
    )
    SELECT * FROM direct
    UNION ALL
    SELECT * FROM historical
    ORDER BY is_redirect ASC
    LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION app.resolve_order_by_public_token(p_token text)
RETURNS TABLE (merchant_id uuid, order_id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
    SELECT o.merchant_id, o.id
    FROM orders o
    WHERE o.public_token = p_token;
$$;

CREATE OR REPLACE FUNCTION app.resolve_invite_by_token_hash(p_hash char(64))
RETURNS TABLE (
    merchant_id uuid,
    invite_id uuid,
    merchant_display_name text,
    merchant_logo_key text,
    role text,
    expires_at timestamptz,
    requires_email_match boolean
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
    SELECT i.merchant_id,
           i.id,
           m.display_name,
           s.logo_key,
           i.role,
           i.expires_at,
           (i.restricted_email IS NOT NULL)
    FROM merchant_invites i
    JOIN merchants m ON m.id = i.merchant_id
    LEFT JOIN merchant_storefronts s ON s.merchant_id = i.merchant_id
    WHERE i.token_hash = p_hash
      AND i.status = 'pending'
      AND i.expires_at > now();
$$;

CREATE OR REPLACE FUNCTION app.get_public_upi_payee(p_merchant_id uuid)
RETURNS TABLE (upi_id text, upi_payee_name text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
    SELECT f.upi_id,
           COALESCE(f.upi_payee_name, f.legal_name, m.display_name)
    FROM merchant_finance_profiles f
    JOIN merchants m ON m.id = f.merchant_id
    WHERE f.merchant_id = p_merchant_id;
$$;

-- ---------------------------------------------------------------------------
-- Public tax profile. Storefront order pricing needs the GST switch and the
-- seller state, nothing else. Never expose next_invoice_seq / invoice_prefix.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.get_public_tax_profile(p_merchant_id uuid)
RETURNS TABLE (
    merchant_id uuid,
    gst_enabled boolean,
    state_code char(2),
    legal_name text,
    gstin char(15)
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
    SELECT f.merchant_id,
           f.gst_enabled,
           f.state_code,
           f.legal_name,
           f.gstin
    FROM merchant_finance_profiles f
    WHERE f.merchant_id = p_merchant_id;
$$;

-- ---------------------------------------------------------------------------
-- Storefront customer resolution. Zero leakage: only id + blocked flag.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.resolve_or_create_storefront_customer(
    p_merchant_id uuid,
    p_name text,
    p_phone text
)
RETURNS TABLE (customer_id uuid, is_blocked boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
DECLARE
    found_id uuid;
    found_blocked boolean;
BEGIN
    SELECT c.id, c.is_blocked
      INTO found_id, found_blocked
      FROM customers c
     WHERE c.merchant_id = p_merchant_id
       AND c.phone = p_phone
       AND c.merged_into_customer_id IS NULL;

    IF found_id IS NOT NULL THEN
        UPDATE customers
           SET last_activity_at = now()
         WHERE id = found_id;
        RETURN QUERY SELECT found_id, found_blocked;
        RETURN;
    END IF;

    BEGIN
        INSERT INTO customers (merchant_id, name, phone, lifecycle_status, created_by)
        VALUES (p_merchant_id, p_name, p_phone, 'lead', NULL)
        RETURNING customers.id, customers.is_blocked INTO found_id, found_blocked;
    EXCEPTION WHEN unique_violation THEN
        SELECT c.id, c.is_blocked
          INTO found_id, found_blocked
          FROM customers c
         WHERE c.merchant_id = p_merchant_id
           AND c.phone = p_phone
           AND c.merged_into_customer_id IS NULL;
    END;

    RETURN QUERY SELECT found_id, COALESCE(found_blocked, false);
END;
$$;

-- ---------------------------------------------------------------------------
-- Live membership / tenant status (zero-lag RBAC; never trust JWT claims).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.resolve_merchant_member(p_merchant_id uuid, p_user_id uuid)
RETURNS TABLE (role text, is_active boolean, merchant_status text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
    SELECT mm.role, mm.is_active, m.status
    FROM merchant_members mm
    JOIN merchants m ON m.id = mm.merchant_id
    WHERE mm.merchant_id = p_merchant_id
      AND mm.user_id = p_user_id;
$$;

-- ---------------------------------------------------------------------------
-- Auth pre-login helpers.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.get_user_login_by_email(p_email text)
RETURNS TABLE (
    user_id uuid,
    status text,
    credential_hash text,
    email_verified_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
    SELECT u.id, u.status, ui.credential_hash, u.email_verified_at
    FROM users u
    JOIN user_identities ui ON ui.user_id = u.id
    WHERE lower(btrim(u.primary_email)) = lower(btrim(p_email))
      AND ui.provider = 'email_password';
$$;

CREATE OR REPLACE FUNCTION app.find_user_by_identity(p_provider text, p_provider_uid text)
RETURNS TABLE (user_id uuid, status text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
    SELECT u.id, u.status
    FROM user_identities ui
    JOIN users u ON u.id = ui.user_id
    WHERE ui.provider = p_provider
      AND ui.provider_uid = p_provider_uid;
$$;

CREATE OR REPLACE FUNCTION app.register_email_user(
    p_email text,
    p_full_name text,
    p_password_hash text,
    p_phone text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
DECLARE
    new_user_id uuid;
    normalized_email text := lower(btrim(p_email));
BEGIN
    INSERT INTO users (full_name, primary_email, primary_phone)
    VALUES (p_full_name, normalized_email, p_phone)
    RETURNING id INTO new_user_id;

    INSERT INTO user_identities (user_id, provider, provider_uid, credential_hash)
    VALUES (new_user_id, 'email_password', normalized_email, p_password_hash);

    RETURN new_user_id;
END;
$$;

CREATE OR REPLACE FUNCTION app.upsert_google_user(
    p_email text,
    p_sub text,
    p_full_name text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
DECLARE
    existing_user_id uuid;
    normalized_email text := lower(btrim(p_email));
BEGIN
    SELECT ui.user_id INTO existing_user_id
    FROM user_identities ui
    WHERE ui.provider = 'google' AND ui.provider_uid = p_sub;

    IF existing_user_id IS NOT NULL THEN
        RETURN existing_user_id;
    END IF;

    SELECT u.id INTO existing_user_id
    FROM users u
    WHERE lower(btrim(u.primary_email)) = normalized_email;

    IF existing_user_id IS NULL THEN
        INSERT INTO users (full_name, primary_email, email_verified_at)
        VALUES (p_full_name, normalized_email, now())
        RETURNING id INTO existing_user_id;
    ELSE
        UPDATE users
           SET email_verified_at = COALESCE(email_verified_at, now()),
               updated_at = now()
         WHERE id = existing_user_id;
    END IF;

    INSERT INTO user_identities (user_id, provider, provider_uid)
    VALUES (existing_user_id, 'google', p_sub)
    ON CONFLICT (provider, provider_uid) DO NOTHING;

    RETURN existing_user_id;
END;
$$;

CREATE OR REPLACE FUNCTION app.create_user_session(
    p_user_id uuid,
    p_refresh_hash text,
    p_device_label text,
    p_expires_at timestamptz
)
RETURNS uuid
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
    INSERT INTO user_sessions (user_id, refresh_token_hash, device_label, expires_at)
    VALUES (p_user_id, p_refresh_hash, p_device_label, p_expires_at)
    RETURNING id;
$$;

CREATE OR REPLACE FUNCTION app.rotate_user_session(
    p_old_hash text,
    p_new_hash text,
    p_device_label text,
    p_expires_at timestamptz
)
RETURNS TABLE (user_id uuid, session_id uuid)
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
    UPDATE user_sessions
       SET refresh_token_hash = p_new_hash,
           last_used_at = now(),
           device_label = COALESCE(p_device_label, device_label)
     WHERE refresh_token_hash = p_old_hash
       AND revoked_at IS NULL
       AND expires_at > now()
    RETURNING user_id, id;
$$;

CREATE OR REPLACE FUNCTION app.get_active_session_user(p_session_id uuid)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
    SELECT s.user_id
    FROM user_sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.id = p_session_id
      AND s.revoked_at IS NULL
      AND s.expires_at > now()
      AND u.status = 'active';
$$;

CREATE OR REPLACE FUNCTION app.revoke_user_session(p_session_id uuid)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
    UPDATE user_sessions
       SET revoked_at = now()
     WHERE id = p_session_id
       AND revoked_at IS NULL;
$$;

-- ---------------------------------------------------------------------------
-- Sequence helpers (row-locked, gap-free).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.next_order_number(p_merchant_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
DECLARE
    issued_seq integer;
BEGIN
    UPDATE merchant_finance_profiles
       SET next_order_seq = next_order_seq + 1
     WHERE merchant_id = p_merchant_id
    RETURNING old.next_order_seq INTO issued_seq;

    IF issued_seq IS NULL THEN
        RAISE EXCEPTION 'MERCHANT_FINANCE_PROFILE_NOT_FOUND';
    END IF;
    RETURN 'ORD-' || lpad(issued_seq::text, 4, '0');
END;
$$;

CREATE OR REPLACE FUNCTION app.next_invoice_number(p_merchant_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
DECLARE
    issued_seq integer;
    prefix text;
BEGIN
    UPDATE merchant_finance_profiles
       SET next_invoice_seq = next_invoice_seq + 1
     WHERE merchant_id = p_merchant_id
    RETURNING old.next_invoice_seq, invoice_prefix INTO issued_seq, prefix;

    IF issued_seq IS NULL THEN
        RAISE EXCEPTION 'MERCHANT_FINANCE_PROFILE_NOT_FOUND';
    END IF;
    RETURN prefix || '-' || lpad(issued_seq::text, 4, '0');
END;
$$;

-- ---------------------------------------------------------------------------
-- Idempotent default money category seed.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.seed_default_money_categories(p_merchant_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
BEGIN
    INSERT INTO money_categories (merchant_id, entry_type, name, accounting_kind, sort_order)
    SELECT p_merchant_id, v.entry_type, v.name, v.kind, v.sort
    FROM (VALUES
        ('expense', 'Rent', 'operating', 10),
        ('expense', 'Utilities & Internet', 'operating', 20),
        ('expense', 'Delivery & Courier', 'operating', 30),
        ('expense', 'Staff & Salaries', 'operating', 40),
        ('expense', 'Packaging & Supplies', 'operating', 50),
        ('expense', 'Marketing & Ads', 'operating', 60),
        ('expense', 'Repairs & Maintenance', 'operating', 70),
        ('expense', 'Other Expense', 'operating', 80),
        ('expense', 'Stock / Raw Materials Purchase', 'inventory_purchase', 90),
        ('expense', 'Owner Drawings', 'non_operating', 100),
        ('other_income', 'Misc Business Income', 'operating', 10),
        ('other_income', 'Owner Capital Added', 'non_operating', 20)
    ) AS v(entry_type, name, kind, sort)
    WHERE NOT EXISTS (
        SELECT 1 FROM money_categories c
        WHERE c.merchant_id = p_merchant_id
          AND c.entry_type = v.entry_type
          AND lower(btrim(c.name)) = lower(btrim(v.name))
    );
END;
$$;

-- ---------------------------------------------------------------------------
-- Invite expiry sweep. Worker cannot SELECT invite rows (they hold restricted
-- emails), so expiry is done inside a narrow definer function.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.expire_pending_invites()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
DECLARE
    affected integer;
BEGIN
    UPDATE merchant_invites
       SET status = 'expired'
     WHERE status = 'pending' AND expires_at <= now();
    GET DIAGNOSTICS affected = ROW_COUNT;
    RETURN affected;
END;
$$;

-- ---------------------------------------------------------------------------
-- Extra-seat scheduling. Runtime is SELECT-only on merchant_subscriptions, so
-- owner-initiated changes go through these narrow, self-authorising helpers.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.schedule_extra_seats(
    p_merchant_id uuid,
    p_seats integer
)
RETURNS SETOF merchant_subscriptions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
DECLARE
    active_count integer;
    current_plan text;
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM merchant_members
        WHERE merchant_id = p_merchant_id
          AND user_id = app.current_user_id()
          AND role = 'owner'
          AND is_active = true
    ) THEN
        RAISE EXCEPTION 'NOT_WORKSPACE_OWNER';
    END IF;
    IF p_seats < 0 OR p_seats > 22 THEN
        RAISE EXCEPTION 'SEAT_LIMIT_INVALID';
    END IF;
    SELECT plan_code INTO current_plan
    FROM merchant_subscriptions WHERE merchant_id = p_merchant_id;
    IF current_plan IS DISTINCT FROM 'shop_pro' THEN
        RAISE EXCEPTION 'SHOP_PRO_REQUIRED';
    END IF;
    SELECT count(*) INTO active_count
    FROM merchant_members WHERE merchant_id = p_merchant_id AND is_active = true;
    IF active_count > 3 + p_seats THEN
        RAISE EXCEPTION 'SEATS_IN_USE';
    END IF;
    UPDATE merchant_subscriptions
       SET scheduled_extra_staff_seats = p_seats
     WHERE merchant_id = p_merchant_id;
    RETURN QUERY
        SELECT * FROM merchant_subscriptions WHERE merchant_id = p_merchant_id;
END;
$$;

CREATE OR REPLACE FUNCTION app.apply_free_seat_increment(
    p_merchant_id uuid,
    p_delta integer
)
RETURNS SETOF merchant_subscriptions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
DECLARE
    sub merchant_subscriptions%ROWTYPE;
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM merchant_members
        WHERE merchant_id = p_merchant_id
          AND user_id = app.current_user_id()
          AND role = 'owner'
          AND is_active = true
    ) THEN
        RAISE EXCEPTION 'NOT_WORKSPACE_OWNER';
    END IF;
    IF p_delta <= 0 OR p_delta > 22 THEN
        RAISE EXCEPTION 'SEAT_LIMIT_INVALID';
    END IF;
    SELECT * INTO sub FROM merchant_subscriptions
    WHERE merchant_id = p_merchant_id FOR UPDATE;
    IF sub.plan_code <> 'shop_pro'
       OR sub.current_period_end IS NULL
       OR sub.current_period_end <= now()
       OR sub.current_period_end > now() + interval '14 days' THEN
        RAISE EXCEPTION 'SEAT_TOPUP_PAYMENT_REQUIRED';
    END IF;
    IF sub.extra_staff_seats + p_delta > 22 THEN
        RAISE EXCEPTION 'SEAT_LIMIT_INVALID';
    END IF;
    UPDATE merchant_subscriptions
       SET extra_staff_seats = extra_staff_seats + p_delta
     WHERE merchant_id = p_merchant_id;
    RETURN QUERY
        SELECT * FROM merchant_subscriptions WHERE merchant_id = p_merchant_id;
END;
$$;

-- ---------------------------------------------------------------------------
-- Row lock helper for tables where runtime deliberately has SELECT-only grants
-- (e.g. merchant_subscriptions). FOR UPDATE itself needs UPDATE privilege, so
-- the lock is mediated by a SECURITY DEFINER function.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.lock_merchant_subscription(p_merchant_id uuid)
RETURNS SETOF merchant_subscriptions
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
    SELECT * FROM merchant_subscriptions
    WHERE merchant_id = p_merchant_id
    FOR UPDATE;
$$;

-- ---------------------------------------------------------------------------
-- Grants: revoke from PUBLIC, grant narrowly.
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION app.current_user_is_admin() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.resolve_merchant_by_slug(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.resolve_order_by_public_token(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.resolve_invite_by_token_hash(character(64)) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.get_public_upi_payee(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.get_public_tax_profile(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.resolve_or_create_storefront_customer(uuid, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.resolve_merchant_member(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.get_user_login_by_email(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.find_user_by_identity(text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.register_email_user(text, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.upsert_google_user(text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.create_user_session(uuid, text, text, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.rotate_user_session(text, text, text, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.get_active_session_user(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.revoke_user_session(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.next_order_number(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.next_invoice_number(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.seed_default_money_categories(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.expire_pending_invites() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.lock_merchant_subscription(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.schedule_extra_seats(uuid, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.apply_free_seat_increment(uuid, integer) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION app.current_user_is_admin() TO app_runtime, app_worker, app_admin;
GRANT EXECUTE ON FUNCTION app.resolve_merchant_by_slug(text) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.resolve_order_by_public_token(text) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.resolve_invite_by_token_hash(character(64)) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.get_public_upi_payee(uuid) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.get_public_tax_profile(uuid) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.resolve_or_create_storefront_customer(uuid, text, text) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.resolve_merchant_member(uuid, uuid) TO app_runtime, app_worker;
GRANT EXECUTE ON FUNCTION app.get_user_login_by_email(text) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.find_user_by_identity(text, text) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.register_email_user(text, text, text, text) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.upsert_google_user(text, text, text) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.create_user_session(uuid, text, text, timestamptz) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.rotate_user_session(text, text, text, timestamptz) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.get_active_session_user(uuid) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.revoke_user_session(uuid) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.next_order_number(uuid) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.next_invoice_number(uuid) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.seed_default_money_categories(uuid) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.expire_pending_invites() TO app_worker;
GRANT EXECUTE ON FUNCTION app.lock_merchant_subscription(uuid) TO app_runtime, app_worker;
GRANT EXECUTE ON FUNCTION app.schedule_extra_seats(uuid, integer) TO app_runtime;
GRANT EXECUTE ON FUNCTION app.apply_free_seat_increment(uuid, integer) TO app_runtime;
