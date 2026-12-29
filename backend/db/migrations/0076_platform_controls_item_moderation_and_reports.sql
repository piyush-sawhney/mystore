-- 0076_platform_controls_item_moderation_and_reports.sql
--
-- Founder safety controls and reporting:
--   1. Platform kill switches (starting with UPI on bills), stored in the DB
--      so every API/worker process sees a change immediately.
--   2. Platform-level item blocks, separate from catalog_items so a merchant
--      edit can never clear an operator decision.
--   3. Narrow SECURITY DEFINER reads/writes for item moderation and the
--      per-shop / per-item reports. app_admin still has no direct grants on
--      catalog_items, orders or order_items.
--
-- Writes are audited by the admin service in the same transaction.

-- ---------------------------------------------------------------------------
-- 1. Platform controls.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS platform_controls (
    key        text PRIMARY KEY,
    enabled    boolean NOT NULL DEFAULT true,
    reason     varchar(240),
    updated_by uuid REFERENCES users(id) ON DELETE SET NULL,
    updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO platform_controls (key, enabled)
VALUES ('upi_on_bills', true)
ON CONFLICT (key) DO NOTHING;

ALTER TABLE platform_controls ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_controls FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename = 'platform_controls'
          AND policyname = 'platform_controls_migrator_full'
    ) THEN
        CREATE POLICY platform_controls_migrator_full ON platform_controls
            FOR ALL USING (current_user = 'app_migrator')
            WITH CHECK (current_user = 'app_migrator');
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename = 'platform_controls'
          AND policyname = 'platform_controls_admin_select'
    ) THEN
        CREATE POLICY platform_controls_admin_select ON platform_controls
            FOR SELECT USING (app.current_user_is_admin());
    END IF;
END;
$$;

GRANT SELECT ON platform_controls TO app_admin;

CREATE OR REPLACE FUNCTION app.platform_upi_on_bills_enabled()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
    SELECT COALESCE(
        (SELECT enabled FROM platform_controls WHERE key = 'upi_on_bills'),
        true
    );
$$;

CREATE OR REPLACE FUNCTION app.admin_set_platform_control(
    p_key text,
    p_enabled boolean,
    p_reason text
)
RETURNS platform_controls
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
DECLARE
    result platform_controls%ROWTYPE;
    v_reason text;
BEGIN
    IF NOT app.current_user_is_admin() THEN
        RAISE EXCEPTION 'ACCESS_DENIED';
    END IF;
    IF p_key IS NULL OR p_key NOT IN ('upi_on_bills') THEN
        RAISE EXCEPTION 'CONTROL_KEY_INVALID';
    END IF;
    v_reason := btrim(COALESCE(p_reason, ''));
    IF length(v_reason) < 3 THEN
        RAISE EXCEPTION 'CONTROL_REASON_REQUIRED';
    END IF;

    INSERT INTO platform_controls (key, enabled, reason, updated_by, updated_at)
    VALUES (p_key, p_enabled, LEFT(v_reason, 240), app.current_user_id(), now())
    ON CONFLICT (key) DO UPDATE
       SET enabled = EXCLUDED.enabled,
           reason = EXCLUDED.reason,
           updated_by = EXCLUDED.updated_by,
           updated_at = now()
    RETURNING * INTO result;
    RETURN result;
END;
$$;

-- ---------------------------------------------------------------------------
-- 2. Platform item blocks.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS platform_item_blocks (
    id               uuid PRIMARY KEY DEFAULT uuidv7(),
    merchant_id      uuid NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
    catalog_item_id  uuid NOT NULL,
    reason_code      varchar(40) NOT NULL CHECK (reason_code IN (
                         'prescription_drugs', 'narcotics', 'weapons',
                         'sexual_content', 'vulgarity',
                         'counterfeit_or_fraud', 'wildlife', 'other'
                       )),
    merchant_message varchar(240) NOT NULL,
    internal_note    varchar(2000),
    blocked_by       uuid REFERENCES users(id) ON DELETE SET NULL,
    blocked_at       timestamptz NOT NULL DEFAULT now(),
    lifted_by        uuid REFERENCES users(id) ON DELETE SET NULL,
    lifted_at        timestamptz,
    lift_reason      varchar(240),
    CONSTRAINT platform_item_blocks_item_fk
        FOREIGN KEY (merchant_id, catalog_item_id)
        REFERENCES catalog_items(merchant_id, id)
        ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS platform_item_blocks_active_idx
    ON platform_item_blocks (catalog_item_id)
    WHERE lifted_at IS NULL;
CREATE INDEX IF NOT EXISTS platform_item_blocks_merchant_idx
    ON platform_item_blocks (merchant_id, blocked_at DESC)
    WHERE lifted_at IS NULL;

ALTER TABLE platform_item_blocks ENABLE ROW LEVEL SECURITY;
ALTER TABLE platform_item_blocks FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename = 'platform_item_blocks'
          AND policyname = 'platform_item_blocks_migrator_full'
    ) THEN
        CREATE POLICY platform_item_blocks_migrator_full ON platform_item_blocks
            FOR ALL USING (current_user = 'app_migrator')
            WITH CHECK (current_user = 'app_migrator');
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION app.catalog_item_is_blocked(p_item_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM platform_item_blocks b
        WHERE b.catalog_item_id = p_item_id
          AND b.lifted_at IS NULL
    );
$$;

CREATE OR REPLACE FUNCTION app.admin_block_item(
    p_item_id uuid,
    p_reason_code text,
    p_merchant_message text,
    p_internal_note text DEFAULT NULL
)
RETURNS platform_item_blocks
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
DECLARE
    result platform_item_blocks%ROWTYPE;
    v_merchant_id uuid;
    v_message text;
    v_note text;
BEGIN
    IF NOT app.current_user_is_admin() THEN
        RAISE EXCEPTION 'ACCESS_DENIED';
    END IF;
    IF p_reason_code IS NULL OR p_reason_code NOT IN (
        'prescription_drugs', 'narcotics', 'weapons', 'sexual_content',
        'vulgarity', 'counterfeit_or_fraud', 'wildlife', 'other'
    ) THEN
        RAISE EXCEPTION 'ITEM_BLOCK_REASON_INVALID';
    END IF;
    v_message := btrim(COALESCE(p_merchant_message, ''));
    IF length(v_message) < 3 THEN
        RAISE EXCEPTION 'ITEM_BLOCK_MESSAGE_REQUIRED';
    END IF;
    v_note := NULLIF(btrim(COALESCE(p_internal_note, '')), '');
    IF length(COALESCE(v_note, '')) > 2000 THEN
        RAISE EXCEPTION 'ITEM_BLOCK_NOTE_TOO_LONG';
    END IF;

    SELECT i.merchant_id INTO v_merchant_id
      FROM catalog_items i
     WHERE i.id = p_item_id
       AND i.deleted_at IS NULL;
    IF v_merchant_id IS NULL THEN
        RAISE EXCEPTION 'ITEM_NOT_FOUND';
    END IF;

    SELECT * INTO result
      FROM platform_item_blocks b
     WHERE b.catalog_item_id = p_item_id
       AND b.lifted_at IS NULL
     FOR UPDATE;
    IF result.id IS NOT NULL THEN
        UPDATE platform_item_blocks
           SET reason_code = p_reason_code,
               merchant_message = LEFT(v_message, 240),
               internal_note = LEFT(v_note, 2000),
               blocked_by = app.current_user_id()
         WHERE id = result.id
         RETURNING * INTO result;
    ELSE
        INSERT INTO platform_item_blocks (
            merchant_id, catalog_item_id, reason_code, merchant_message,
            internal_note, blocked_by
        )
        VALUES (
            v_merchant_id, p_item_id, p_reason_code, LEFT(v_message, 240),
            LEFT(v_note, 2000), app.current_user_id()
        )
        RETURNING * INTO result;
    END IF;
    RETURN result;
END;
$$;

CREATE OR REPLACE FUNCTION app.admin_unblock_item(
    p_item_id uuid,
    p_reason text
)
RETURNS platform_item_blocks
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
DECLARE
    result platform_item_blocks%ROWTYPE;
    v_reason text;
BEGIN
    IF NOT app.current_user_is_admin() THEN
        RAISE EXCEPTION 'ACCESS_DENIED';
    END IF;
    v_reason := btrim(COALESCE(p_reason, ''));
    IF length(v_reason) < 3 THEN
        RAISE EXCEPTION 'UNBLOCK_REASON_REQUIRED';
    END IF;

    UPDATE platform_item_blocks
       SET lifted_by = app.current_user_id(),
           lifted_at = now(),
           lift_reason = LEFT(v_reason, 240)
     WHERE catalog_item_id = p_item_id
       AND lifted_at IS NULL
     RETURNING * INTO result;
    IF result.id IS NULL THEN
        RAISE EXCEPTION 'ITEM_NOT_BLOCKED';
    END IF;
    RETURN result;
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. Item moderation list (narrow DTO; no cost price, stock or private notes).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.admin_list_items(
    p_q text DEFAULT NULL,
    p_merchant_id uuid DEFAULT NULL,
    p_block_status text DEFAULT 'all',
    p_limit integer DEFAULT 50,
    p_offset integer DEFAULT 0
)
RETURNS TABLE (
    item_id uuid,
    merchant_id uuid,
    merchant_slug text,
    merchant_name text,
    item_name text,
    description text,
    category_name text,
    visibility text,
    base_price_paise bigint,
    is_blocked boolean,
    block_id uuid,
    reason_code text,
    merchant_message text,
    internal_note text,
    blocked_at timestamptz,
    created_at timestamptz,
    updated_at timestamptz,
    total bigint
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
    WITH filtered AS (
        SELECT i.id AS item_id,
               i.merchant_id,
               m.slug::text AS merchant_slug,
               m.display_name::text AS merchant_name,
               i.name::text AS item_name,
               left(COALESCE(i.description, ''), 1000)::text AS description,
               c.name::text AS category_name,
               i.visibility::text AS visibility,
               i.base_price_paise,
               (b.id IS NOT NULL) AS is_blocked,
               b.id AS block_id,
               b.reason_code::text AS reason_code,
               b.merchant_message::text AS merchant_message,
               b.internal_note::text AS internal_note,
               b.blocked_at,
               i.created_at,
               i.updated_at
          FROM catalog_items i
          JOIN merchants m ON m.id = i.merchant_id
          LEFT JOIN catalog_categories c
                 ON c.id = i.category_id AND c.merchant_id = i.merchant_id
          LEFT JOIN platform_item_blocks b
                 ON b.catalog_item_id = i.id AND b.lifted_at IS NULL
         WHERE i.deleted_at IS NULL
           AND (
               p_q IS NULL OR btrim(p_q) = ''
               OR i.name ILIKE '%' || btrim(p_q) || '%'
               OR m.display_name ILIKE '%' || btrim(p_q) || '%'
               OR m.slug ILIKE '%' || btrim(p_q) || '%'
           )
           AND (p_merchant_id IS NULL OR i.merchant_id = p_merchant_id)
           AND (
               p_block_status IS NULL OR p_block_status = 'all'
               OR (p_block_status = 'blocked' AND b.id IS NOT NULL)
               OR (p_block_status = 'clear' AND b.id IS NULL)
           )
    )
    SELECT f.item_id, f.merchant_id, f.merchant_slug, f.merchant_name,
           f.item_name, f.description, f.category_name, f.visibility,
           f.base_price_paise, f.is_blocked, f.block_id, f.reason_code,
           f.merchant_message, f.internal_note, f.blocked_at,
           f.created_at, f.updated_at,
           count(*) OVER () AS total
      FROM filtered f
     ORDER BY f.is_blocked DESC, f.updated_at DESC, f.item_id DESC
     LIMIT LEAST(GREATEST(COALESCE(p_limit, 50), 1), 200)
    OFFSET GREATEST(COALESCE(p_offset, 0), 0);
$$;

-- Report indexes (safe to re-run).
CREATE INDEX IF NOT EXISTS orders_merchant_created_idx
    ON orders (merchant_id, created_at);
CREATE INDEX IF NOT EXISTS order_items_catalog_item_idx
    ON order_items (catalog_item_id, merchant_id)
    WHERE catalog_item_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 4. Per-shop report.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.admin_shop_report(
    p_since timestamptz DEFAULT NULL,
    p_until timestamptz DEFAULT NULL,
    p_q text DEFAULT NULL,
    p_status text DEFAULT 'all',
    p_limit integer DEFAULT 100,
    p_offset integer DEFAULT 0
)
RETURNS TABLE (
    merchant_id uuid,
    slug text,
    display_name text,
    status text,
    plan_code text,
    subscription_status text,
    created_at timestamptz,
    orders_count bigint,
    gmv_paise bigint,
    revenue_paise bigint,
    active_items bigint,
    blocked_items bigint,
    last_order_at timestamptz,
    total bigint
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
    WITH bounds AS (
        SELECT COALESCE(p_since, now() - interval '30 days') AS since_at,
               COALESCE(p_until, now()) AS until_at
    ),
    order_stats AS (
        SELECT o.merchant_id,
               count(*) AS orders_count,
               COALESCE(sum(o.grand_total_paise), 0) AS gmv_paise,
               max(o.created_at) AS last_order_at
          FROM orders o
          CROSS JOIN bounds b
         WHERE o.order_status IN ('accepted', 'completed')
           AND o.created_at >= b.since_at
           AND o.created_at < b.until_at
         GROUP BY o.merchant_id
    ),
    item_stats AS (
        SELECT i.merchant_id,
               count(*) FILTER (WHERE i.visibility <> 'archived') AS active_items
          FROM catalog_items i
         WHERE i.deleted_at IS NULL
         GROUP BY i.merchant_id
    ),
    block_stats AS (
        SELECT b.merchant_id, count(*) AS blocked_items
          FROM platform_item_blocks b
         WHERE b.lifted_at IS NULL
         GROUP BY b.merchant_id
    ),
    revenue_stats AS (
        SELECT bi.merchant_id,
               COALESCE(sum(bi.gross_amount_paise), 0) AS revenue_paise
          FROM billing_invoices bi
          CROSS JOIN bounds b
         WHERE bi.status = 'paid'
           AND COALESCE(bi.paid_at, bi.created_at) >= b.since_at
           AND COALESCE(bi.paid_at, bi.created_at) < b.until_at
         GROUP BY bi.merchant_id
    ),
    filtered AS (
        SELECT m.id AS merchant_id,
               m.slug::text AS slug,
               m.display_name::text AS display_name,
               m.status::text AS status,
               s.plan_code::text AS plan_code,
               s.status::text AS subscription_status,
               m.created_at,
               COALESCE(o.orders_count, 0) AS orders_count,
               COALESCE(o.gmv_paise, 0) AS gmv_paise,
               COALESCE(r.revenue_paise, 0) AS revenue_paise,
               COALESCE(i.active_items, 0) AS active_items,
               COALESCE(bl.blocked_items, 0) AS blocked_items,
               o.last_order_at
          FROM merchants m
          LEFT JOIN merchant_subscriptions s ON s.merchant_id = m.id
          LEFT JOIN order_stats o ON o.merchant_id = m.id
          LEFT JOIN item_stats i ON i.merchant_id = m.id
          LEFT JOIN block_stats bl ON bl.merchant_id = m.id
          LEFT JOIN revenue_stats r ON r.merchant_id = m.id
         WHERE (
               p_q IS NULL OR btrim(p_q) = ''
               OR m.display_name ILIKE '%' || btrim(p_q) || '%'
               OR m.slug ILIKE '%' || btrim(p_q) || '%'
           )
           AND (p_status IS NULL OR p_status = 'all' OR m.status = p_status)
    )
    SELECT f.merchant_id, f.slug, f.display_name, f.status, f.plan_code,
           f.subscription_status, f.created_at, f.orders_count, f.gmv_paise,
           f.revenue_paise, f.active_items, f.blocked_items, f.last_order_at,
           count(*) OVER () AS total
      FROM filtered f
     ORDER BY f.gmv_paise DESC, f.display_name ASC, f.merchant_id ASC
     LIMIT LEAST(GREATEST(COALESCE(p_limit, 100), 1), 5000)
    OFFSET GREATEST(COALESCE(p_offset, 0), 0);
$$;

-- ---------------------------------------------------------------------------
-- 5. Per-item report.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.admin_item_report(
    p_since timestamptz DEFAULT NULL,
    p_until timestamptz DEFAULT NULL,
    p_q text DEFAULT NULL,
    p_merchant_id uuid DEFAULT NULL,
    p_block_status text DEFAULT 'all',
    p_limit integer DEFAULT 100,
    p_offset integer DEFAULT 0
)
RETURNS TABLE (
    item_id uuid,
    merchant_id uuid,
    merchant_name text,
    item_name text,
    category_name text,
    visibility text,
    is_blocked boolean,
    block_reason_code text,
    orders_count bigint,
    units_sold double precision,
    sales_paise bigint,
    last_sold_at timestamptz,
    total bigint
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
    WITH bounds AS (
        SELECT COALESCE(p_since, now() - interval '30 days') AS since_at,
               COALESCE(p_until, now()) AS until_at
    ),
    sales AS (
        SELECT oi.catalog_item_id,
               oi.merchant_id,
               count(DISTINCT o.id) AS orders_count,
               COALESCE(sum(oi.qty), 0) AS units_sold,
               COALESCE(sum(oi.line_total_paise), 0) AS sales_paise,
               max(o.created_at) AS last_sold_at
          FROM order_items oi
          JOIN orders o
            ON o.id = oi.order_id AND o.merchant_id = oi.merchant_id
          CROSS JOIN bounds b
         WHERE oi.catalog_item_id IS NOT NULL
           AND o.order_status IN ('accepted', 'completed')
           AND o.created_at >= b.since_at
           AND o.created_at < b.until_at
         GROUP BY oi.catalog_item_id, oi.merchant_id
    ),
    filtered AS (
        SELECT i.id AS item_id,
               i.merchant_id,
               m.display_name::text AS merchant_name,
               i.name::text AS item_name,
               c.name::text AS category_name,
               i.visibility::text AS visibility,
               (b.id IS NOT NULL) AS is_blocked,
               b.reason_code::text AS block_reason_code,
               COALESCE(s.orders_count, 0) AS orders_count,
               COALESCE(s.units_sold, 0)::double precision AS units_sold,
               COALESCE(s.sales_paise, 0) AS sales_paise,
               s.last_sold_at
          FROM catalog_items i
          JOIN merchants m ON m.id = i.merchant_id
          LEFT JOIN catalog_categories c
                 ON c.id = i.category_id AND c.merchant_id = i.merchant_id
          LEFT JOIN platform_item_blocks b
                 ON b.catalog_item_id = i.id AND b.lifted_at IS NULL
          LEFT JOIN sales s
                 ON s.catalog_item_id = i.id AND s.merchant_id = i.merchant_id
         WHERE i.deleted_at IS NULL
           AND (
               p_q IS NULL OR btrim(p_q) = ''
               OR i.name ILIKE '%' || btrim(p_q) || '%'
               OR m.display_name ILIKE '%' || btrim(p_q) || '%'
           )
           AND (p_merchant_id IS NULL OR i.merchant_id = p_merchant_id)
           AND (
               p_block_status IS NULL OR p_block_status = 'all'
               OR (p_block_status = 'blocked' AND b.id IS NOT NULL)
               OR (p_block_status = 'clear' AND b.id IS NULL)
           )
    )
    SELECT f.item_id, f.merchant_id, f.merchant_name, f.item_name,
           f.category_name, f.visibility, f.is_blocked, f.block_reason_code,
           f.orders_count, f.units_sold, f.sales_paise, f.last_sold_at,
           count(*) OVER () AS total
      FROM filtered f
     ORDER BY f.sales_paise DESC, f.units_sold DESC, f.item_name ASC, f.item_id ASC
     LIMIT LEAST(GREATEST(COALESCE(p_limit, 100), 1), 5000)
    OFFSET GREATEST(COALESCE(p_offset, 0), 0);
$$;

-- ---------------------------------------------------------------------------
-- 6. Grants.
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION app.platform_upi_on_bills_enabled() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.admin_set_platform_control(text, boolean, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.catalog_item_is_blocked(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.admin_block_item(uuid, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.admin_unblock_item(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.admin_list_items(text, uuid, text, integer, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.admin_shop_report(timestamptz, timestamptz, text, text, integer, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION app.admin_item_report(timestamptz, timestamptz, text, uuid, text, integer, integer) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION app.platform_upi_on_bills_enabled() TO app_runtime, app_worker, app_admin;
GRANT EXECUTE ON FUNCTION app.catalog_item_is_blocked(uuid) TO app_runtime, app_worker, app_admin;
GRANT EXECUTE ON FUNCTION app.admin_set_platform_control(text, boolean, text) TO app_admin;
GRANT EXECUTE ON FUNCTION app.admin_block_item(uuid, text, text, text) TO app_admin;
GRANT EXECUTE ON FUNCTION app.admin_unblock_item(uuid, text) TO app_admin;
GRANT EXECUTE ON FUNCTION app.admin_list_items(text, uuid, text, integer, integer) TO app_admin;
GRANT EXECUTE ON FUNCTION app.admin_shop_report(timestamptz, timestamptz, text, text, integer, integer) TO app_admin;
GRANT EXECUTE ON FUNCTION app.admin_item_report(timestamptz, timestamptz, text, uuid, text, integer, integer) TO app_admin;
