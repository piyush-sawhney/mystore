-- 0046_admin_merchants_membership_policy.sql
-- Fix: the founder admin merchant list/detail failed with
-- "permission denied for table merchant_members".
--
-- merchants_member_select runs an EXISTS over merchant_members. Policies are
-- OR'd but not short-circuited, so the subquery was evaluated even in admin
-- mode - and app_admin deliberately has no grant on merchant_members.
--
-- The policy now uses the existing SECURITY DEFINER resolver instead of
-- touching the table directly, so admin keeps its least-privilege grants.

GRANT EXECUTE ON FUNCTION app.resolve_merchant_member(uuid, uuid) TO app_admin;

DROP POLICY merchants_member_select ON merchants;
CREATE POLICY merchants_member_select ON merchants
    FOR SELECT USING (
        app.access_mode() NOT IN ('public_storefront', 'public_order', 'worker')
        AND EXISTS (
            SELECT 1
            FROM app.resolve_merchant_member(merchants.id, app.current_user_id()) rm
            WHERE rm.is_active
        )
    );
