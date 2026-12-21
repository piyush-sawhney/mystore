-- Minimal, universal starter categories.
--
-- Every business needs a way to record stock, rent, salaries and a catch-all;
-- the rest of the old 12-category set was noise on day one (a bakery never
-- needs "Delivery & Courier" to be pre-created). Owners add more on demand
-- from Finance -> Expense categories, and the expense form only shows what is
-- active. Existing merchants keep their rows: this only changes what a NEW
-- shop is seeded with.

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
        ('expense', 'Stock / Raw Materials Purchase', 'inventory_purchase', 10),
        ('expense', 'Rent', 'operating', 20),
        ('expense', 'Staff & Salaries', 'operating', 30),
        ('expense', 'Other Expense', 'operating', 40)
    ) AS v(entry_type, name, kind, sort)
    WHERE NOT EXISTS (
        SELECT 1 FROM money_categories c
        WHERE c.merchant_id = p_merchant_id
          AND c.entry_type = v.entry_type
          AND lower(btrim(c.name)) = lower(btrim(v.name))
    );
END;
$$;

REVOKE ALL ON FUNCTION app.seed_default_money_categories(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.seed_default_money_categories(uuid) TO app_runtime;
