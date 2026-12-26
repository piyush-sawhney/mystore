-- 0070_customer_legal_name.sql
--
-- B2B billing: a customer's registered legal name, captured only when the
-- merchant enables customer GST (merchants.feature_flags.customer_gst).
-- Mirrors the seller side (merchant_finance_profiles.legal_name): the name
-- on a tax invoice is the buyer's legal name, while customers.name stays
-- the contact/display name and company_name the trading name. Orders copy
-- it into buyer_legal_name at placement so issued invoices keep the name
-- they were billed under.

ALTER TABLE customers
    ADD COLUMN IF NOT EXISTS legal_name varchar(160);

ALTER TABLE orders
    ADD COLUMN IF NOT EXISTS buyer_legal_name varchar(160);
