-- 0017_invoice_numbering.sql
-- Default GST-safe invoice numbers: {STORE INITIALS}/{YY-YY}/{00001}
-- e.g. KPL/25-26/00001. The sequence resets each Indian fiscal year
-- (1 April - 31 March), and the whole number stays within the 16-character
-- GST invoice number limit.

BEGIN;

ALTER TABLE merchant_finance_profiles
    ADD COLUMN IF NOT EXISTS invoice_seq_fiscal_year char(5);

-- '' means "derive the store initials from the display name". The old
-- placeholder default 'INV' becomes derived too, so existing shops get the
-- new format without any manual step.
ALTER TABLE merchant_finance_profiles
    ALTER COLUMN invoice_prefix SET DEFAULT '';

UPDATE merchant_finance_profiles
   SET invoice_prefix = left(upper(invoice_prefix), 4)
 WHERE char_length(invoice_prefix) > 4;

UPDATE merchant_finance_profiles
   SET invoice_prefix = ''
 WHERE invoice_prefix = 'INV';

CREATE OR REPLACE FUNCTION app.next_invoice_number(p_merchant_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, app
AS $$
DECLARE
    v_display_name text;
    v_timezone     text;
    v_prefix       text;
    v_initials     text := '';
    v_word         text;
    v_local        timestamp;
    v_year         integer;
    v_month        integer;
    v_fy_start     integer;
    v_fy           text;
    v_seq          integer;
    v_stored_fy    char(5);
BEGIN
    SELECT display_name, timezone
      INTO v_display_name, v_timezone
      FROM merchants
     WHERE id = p_merchant_id;
    IF v_display_name IS NULL THEN
        RAISE EXCEPTION 'MERCHANT_NOT_FOUND';
    END IF;

    UPDATE merchant_finance_profiles
       SET next_invoice_seq = next_invoice_seq + 1
     WHERE merchant_id = p_merchant_id
    RETURNING old.next_invoice_seq, invoice_prefix, invoice_seq_fiscal_year
      INTO v_seq, v_prefix, v_stored_fy;
    IF v_seq IS NULL THEN
        RAISE EXCEPTION 'MERCHANT_FINANCE_PROFILE_NOT_FOUND';
    END IF;

    -- Indian fiscal year: April to March.
    v_local := now() AT TIME ZONE v_timezone;
    v_year := extract(year FROM v_local);
    v_month := extract(month FROM v_local);
    IF v_month >= 4 THEN
        v_fy_start := v_year;
    ELSE
        v_fy_start := v_year - 1;
    END IF;
    v_fy := lpad((v_fy_start % 100)::text, 2, '0')
            || '-' || lpad(((v_fy_start + 1) % 100)::text, 2, '0');

    IF v_stored_fy IS NULL THEN
        -- Existing shop upgrading to the new format: keep the running
        -- sequence so already issued numbers can never repeat.
        UPDATE merchant_finance_profiles
           SET invoice_seq_fiscal_year = v_fy
         WHERE merchant_id = p_merchant_id;
    ELSIF v_stored_fy <> v_fy THEN
        v_seq := 1;
        UPDATE merchant_finance_profiles
           SET next_invoice_seq = 2, invoice_seq_fiscal_year = v_fy
         WHERE merchant_id = p_merchant_id;
    END IF;

    IF v_seq > 99999 THEN
        RAISE EXCEPTION 'INVOICE_NUMBER_LIMIT_REACHED';
    END IF;

    IF v_prefix IS NULL OR btrim(v_prefix) = '' THEN
        FOR v_word IN
            SELECT unnest(regexp_split_to_array(btrim(v_display_name), '\s+'))
        LOOP
            v_word := regexp_replace(v_word, '[^A-Za-z0-9]', '', 'g');
            IF v_word <> '' AND char_length(v_initials) < 4 THEN
                v_initials := v_initials || upper(left(v_word, 1));
            END IF;
        END LOOP;
        v_prefix := COALESCE(NULLIF(v_initials, ''), 'INV');
    END IF;
    v_prefix := left(upper(btrim(v_prefix)), 4);

    RETURN v_prefix || '/' || v_fy || '/' || lpad(v_seq::text, 5, '0');
END;
$$;

COMMIT;
