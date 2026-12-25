-- 0058_shop_open_closed_only.sql
--
-- One shop status, not two: is_live is the shop open/closed toggle (closed
-- shops stay browsable with a closed notice and stop new orders at
-- submission). The separate accepting_orders flag is removed.
--
-- Shops currently "open but not accepting" become closed, preserving the
-- intent of that flag; shops already closed stay closed. Then the two
-- account-deletion functions from 0037 are recreated without the dropped
-- column, and the column itself is dropped.

UPDATE merchant_storefronts
   SET is_live = false
 WHERE accepting_orders = false;

CREATE OR REPLACE FUNCTION app.request_account_deletion(p_merchant_id uuid)
RETURNS merchants
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
DECLARE
    result merchants%ROWTYPE;
BEGIN
    IF app.access_mode() <> 'workspace' OR NOT EXISTS (
        SELECT 1 FROM merchant_members
        WHERE merchant_id = p_merchant_id
          AND user_id = app.current_user_id()
          AND role = 'owner'
          AND is_active = true
    ) THEN
        RAISE EXCEPTION 'NOT_WORKSPACE_OWNER';
    END IF;
    UPDATE merchants
       SET deletion_requested_at = now(),
           deletion_scheduled_for = now() + interval '15 days',
           status = 'paused'
     WHERE id = p_merchant_id
     RETURNING * INTO result;
    UPDATE merchant_storefronts
       SET is_live = false
     WHERE merchant_id = p_merchant_id;
    UPDATE merchant_subscriptions
       SET status = 'canceled', autopay_enabled = false
     WHERE merchant_id = p_merchant_id;
    RETURN result;
END;
$$;

CREATE OR REPLACE FUNCTION app.anonymize_merchant(p_merchant_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
DECLARE
    owner record;
BEGIN
    IF app.access_mode() <> 'worker' THEN
        RAISE EXCEPTION 'ACCESS_DENIED';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM merchants
        WHERE id = p_merchant_id
          AND deletion_scheduled_for IS NOT NULL
          AND deletion_scheduled_for <= now()
    ) THEN
        RETURN;
    END IF;

    FOR owner IN
        SELECT user_id FROM merchant_members
        WHERE merchant_id = p_merchant_id AND role = 'owner'
    LOOP
        IF NOT EXISTS (
            SELECT 1 FROM merchant_members
            WHERE user_id = owner.user_id
              AND merchant_id <> p_merchant_id
              AND is_active = true
        ) THEN
            UPDATE users
               SET full_name = 'Deleted user',
                   primary_email = NULL,
                   primary_phone = NULL
             WHERE id = owner.user_id;
            UPDATE user_sessions SET revoked_at = now()
             WHERE user_id = owner.user_id AND revoked_at IS NULL;
            DELETE FROM push_subscriptions WHERE user_id = owner.user_id;
        END IF;
    END LOOP;

    UPDATE merchant_members
       SET is_active = false, deactivated_at = now()
     WHERE merchant_id = p_merchant_id AND is_active = true;

    UPDATE merchant_storefronts
       SET is_live = false,
           whatsapp_number = '+910000000000',
           contact_name = NULL,
           tagline = NULL,
           logo_key = NULL,
           banner_key = NULL,
           pinned_notice = NULL,
           location_label = NULL,
           full_address = NULL,
           maps_url = NULL,
           address_display = '',
           links = '{}'::jsonb,
           description = NULL
     WHERE merchant_id = p_merchant_id;

    UPDATE customers
       SET name = 'Deleted customer',
           phone = NULL,
           email = NULL,
           address = NULL,
           notes = NULL,
           company_name = NULL,
           gstin = NULL,
           state_code = NULL,
           address_line1 = NULL,
           address_line2 = NULL,
           locality = NULL,
           city = NULL,
           state = NULL,
           pincode = NULL,
           blocked_reason = NULL
     WHERE merchant_id = p_merchant_id;

    UPDATE orders
       SET buyer_name = 'Deleted customer',
           buyer_phone = NULL,
           buyer_address = NULL,
           buyer_company_name = NULL,
           buyer_gstin = NULL
     WHERE merchant_id = p_merchant_id;

    UPDATE merchants
       SET display_name = 'Deleted shop', status = 'suspended'
     WHERE id = p_merchant_id;
END;
$$;

ALTER TABLE merchant_storefronts
    DROP COLUMN accepting_orders;
