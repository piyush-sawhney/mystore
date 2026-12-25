-- 0055_customer_permanent_delete_grant.sql
-- Permanent customer deletion (archived customers with no history) runs on
-- the runtime pool, which had SELECT/INSERT/UPDATE on customers but no
-- DELETE (archive was an UPDATE). Grant DELETE; the customers_workspace
-- RLS policy is FOR ALL, so tenant isolation is unchanged. The service
-- layer additionally refuses to delete customers with ledger/orders
-- history, which the FK RESTRICT constraints also protect.

GRANT DELETE ON customers TO app_runtime;
