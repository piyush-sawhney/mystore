-- 0054_drop_legacy_upi_plaintext.sql
-- Final step of the UPI encryption rollout (see 0053). Run ONLY after
-- backend/scripts/backfill_upi_encryption.py reports zero remaining legacy
-- rows; on a fresh install there are no rows and this is a no-op safeguard.
-- app.get_public_upi_payee stops returning the plaintext column.

DROP FUNCTION IF EXISTS app.get_public_upi_payee(uuid);

CREATE OR REPLACE FUNCTION app.get_public_upi_payee(p_merchant_id uuid)
RETURNS TABLE (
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
    SELECT f.upi_ciphertext,
           f.upi_nonce,
           COALESCE(f.upi_payee_name, f.legal_name, m.display_name),
           f.upi_qr_paused
    FROM merchant_finance_profiles f
    JOIN merchants m ON m.id = f.merchant_id
    WHERE f.merchant_id = p_merchant_id;
$$;

ALTER TABLE merchant_finance_profiles DROP COLUMN IF EXISTS upi_id;

REVOKE ALL ON FUNCTION app.get_public_upi_payee(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.get_public_upi_payee(uuid) TO app_runtime;
