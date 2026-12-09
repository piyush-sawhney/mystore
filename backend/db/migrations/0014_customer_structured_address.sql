-- 0014_customer_structured_address.sql
-- Split the single-line customer address into postal parts so the UI can
-- collect Address 1/2, locality, city, state, country and pincode separately.
-- The legacy `address` column stays as a composed display string for older
-- consumers (order snapshots, exports, invoices).

ALTER TABLE customers
    ADD COLUMN IF NOT EXISTS address_line1 varchar(160),
    ADD COLUMN IF NOT EXISTS address_line2 varchar(160),
    ADD COLUMN IF NOT EXISTS locality      varchar(120),
    ADD COLUMN IF NOT EXISTS city          varchar(120),
    ADD COLUMN IF NOT EXISTS state         varchar(120),
    ADD COLUMN IF NOT EXISTS country       varchar(80) NOT NULL DEFAULT 'India',
    ADD COLUMN IF NOT EXISTS pincode       varchar(12);

-- Keep pre-existing free-text addresses visible: park them in line 1.
UPDATE customers
SET address_line1 = address
WHERE address IS NOT NULL
  AND btrim(address) <> ''
  AND address_line1 IS NULL;
