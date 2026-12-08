-- 0005_customers_and_khata.sql
-- Tenant-isolated customer directory + immutable two-way Khata ledger.

CREATE TABLE customers (
    id                     uuid PRIMARY KEY DEFAULT uuidv7(),
    merchant_id            uuid NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
    name                   varchar(120) NOT NULL,
    phone                  text,
    email                  text,
    address                text,
    notes                  text,
    tags                   text[] NOT NULL DEFAULT '{}',
    lifecycle_status       text NOT NULL DEFAULT 'active'
                           CHECK (lifecycle_status IN ('lead', 'active', 'archived')),
    company_name           varchar(160),
    gstin                  char(15),
    state_code             char(2),
    balance_paise          bigint NOT NULL DEFAULT 0,
    last_activity_at       timestamptz NOT NULL DEFAULT now(),
    is_blocked             boolean NOT NULL DEFAULT false,
    blocked_reason         varchar(160),
    blocked_at             timestamptz,
    merged_into_customer_id uuid,
    merged_at              timestamptz,
    created_by             uuid REFERENCES users(id) ON DELETE SET NULL,
    created_at             timestamptz NOT NULL DEFAULT now(),
    updated_at             timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT customers_unique_id UNIQUE (merchant_id, id),
    CONSTRAINT customers_phone_e164
        CHECK (phone IS NULL OR phone ~ '^\+[1-9][0-9]{6,14}$'),
    CONSTRAINT customers_email_lower
        CHECK (email IS NULL OR email = lower(btrim(email))),
    CONSTRAINT customers_gstin_format
        CHECK (gstin IS NULL OR gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$'),
    CONSTRAINT customers_state_code
        CHECK (state_code IS NULL OR state_code ~ '^[0-9]{2}$'),
    CONSTRAINT customers_tags_array
        CHECK (array_length(tags, 1) IS NULL OR array_length(tags, 1) <= 8),
    CONSTRAINT customers_not_merge_self
        CHECK (merged_into_customer_id IS DISTINCT FROM id),
    CONSTRAINT customers_merge_pair
        CHECK ((merged_into_customer_id IS NULL) = (merged_at IS NULL)),
    CONSTRAINT customers_block_pair
        CHECK (is_blocked = false OR blocked_at IS NOT NULL),
    CONSTRAINT customers_merge_fk
        FOREIGN KEY (merchant_id, merged_into_customer_id)
        REFERENCES customers (merchant_id, id)
        ON DELETE RESTRICT
);

CREATE UNIQUE INDEX customers_phone_active_uq
    ON customers (merchant_id, phone)
    WHERE phone IS NOT NULL AND merged_into_customer_id IS NULL;
CREATE INDEX customers_khata_hot_idx
    ON customers (merchant_id, balance_paise DESC)
    WHERE balance_paise <> 0 AND merged_into_customer_id IS NULL;
CREATE INDEX customers_activity_idx
    ON customers (merchant_id, last_activity_at DESC)
    WHERE merged_into_customer_id IS NULL;
CREATE INDEX customers_tags_gin
    ON customers USING gin (tags);
CREATE INDEX customers_name_trgm
    ON customers USING gin (name gin_trgm_ops);
CREATE INDEX customers_phone_trgm
    ON customers USING gin (phone gin_trgm_ops)
    WHERE phone IS NOT NULL;

CREATE TABLE customer_ledger_entries (
    id                         uuid PRIMARY KEY DEFAULT uuidv7(),
    merchant_id                uuid NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
    customer_id                uuid NOT NULL,
    entry_type                 text NOT NULL
                               CHECK (entry_type IN (
                                   'order_charge', 'manual_debit', 'refund_given',
                                   'payment_received', 'manual_credit', 'waiver_discount',
                                   'opening_balance', 'void_reversal', 'merge_transfer',
                                   'order_credit'
                               )),
    signed_amount_paise        bigint NOT NULL CHECK (signed_amount_paise <> 0),
    balance_after_paise        bigint NOT NULL,
    payment_mode               text CHECK (payment_mode IS NULL OR payment_mode IN ('upi', 'cash', 'bank_transfer', 'card', 'other')),
    payment_reference          varchar(120),
    reference_order_id         uuid,
    reversal_of_entry_id       uuid,
    voided_by_entry_id         uuid,
    merge_counterpart_entry_id uuid,
    occurred_at                timestamptz NOT NULL DEFAULT now(),
    note                       varchar(240),
    created_by                 uuid REFERENCES users(id) ON DELETE SET NULL,
    created_at                 timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT customer_ledger_unique_id UNIQUE (merchant_id, id),
    CONSTRAINT customer_ledger_customer_fk
        FOREIGN KEY (merchant_id, customer_id)
        REFERENCES customers (merchant_id, id)
        ON DELETE RESTRICT,
    CONSTRAINT customer_ledger_reversal_fk
        FOREIGN KEY (merchant_id, reversal_of_entry_id)
        REFERENCES customer_ledger_entries (merchant_id, id)
        ON DELETE RESTRICT,
    CONSTRAINT customer_ledger_voided_by_fk
        FOREIGN KEY (merchant_id, voided_by_entry_id)
        REFERENCES customer_ledger_entries (merchant_id, id)
        ON DELETE RESTRICT,
    CONSTRAINT customer_ledger_merge_counterpart_fk
        FOREIGN KEY (merchant_id, merge_counterpart_entry_id)
        REFERENCES customer_ledger_entries (merchant_id, id)
        ON DELETE RESTRICT,
    CONSTRAINT customer_ledger_debit_sign
        CHECK (entry_type NOT IN ('order_charge', 'manual_debit', 'refund_given') OR signed_amount_paise > 0),
    CONSTRAINT customer_ledger_credit_sign
        CHECK (entry_type NOT IN ('payment_received', 'manual_credit', 'waiver_discount', 'order_credit') OR signed_amount_paise < 0),
    CONSTRAINT customer_ledger_void_shape
        CHECK ((entry_type = 'void_reversal') = (reversal_of_entry_id IS NOT NULL)),
    CONSTRAINT customer_ledger_payment_mode_required
        CHECK (entry_type NOT IN ('payment_received', 'refund_given') OR payment_mode IS NOT NULL)
);

CREATE UNIQUE INDEX customer_ledger_reversal_uq
    ON customer_ledger_entries (reversal_of_entry_id)
    WHERE reversal_of_entry_id IS NOT NULL;
CREATE INDEX customer_ledger_statement_idx
    ON customer_ledger_entries (merchant_id, customer_id, created_at DESC, id DESC);
CREATE INDEX customer_ledger_order_idx
    ON customer_ledger_entries (merchant_id, reference_order_id)
    WHERE reference_order_id IS NOT NULL;
CREATE INDEX customer_ledger_cashflow_idx
    ON customer_ledger_entries (merchant_id, entry_type, occurred_at DESC)
    WHERE voided_by_entry_id IS NULL;

-- ---------------------------------------------------------------------------
-- Append-only ledger: DELETE forbidden; UPDATE only for void/merge links.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.customer_ledger_immutable()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'LEDGER_IMMUTABLE';
    END IF;

    IF OLD.voided_by_entry_id IS NOT NULL
       AND NEW.voided_by_entry_id IS DISTINCT FROM OLD.voided_by_entry_id THEN
        RAISE EXCEPTION 'LEDGER_ENTRY_ALREADY_VOIDED';
    END IF;

    IF OLD.merge_counterpart_entry_id IS NOT NULL
       AND NEW.merge_counterpart_entry_id IS DISTINCT FROM OLD.merge_counterpart_entry_id THEN
        RAISE EXCEPTION 'LEDGER_MERGE_LINK_IMMUTABLE';
    END IF;

    IF (to_jsonb(OLD) - 'voided_by_entry_id' - 'merge_counterpart_entry_id')
       IS DISTINCT FROM
       (to_jsonb(NEW) - 'voided_by_entry_id' - 'merge_counterpart_entry_id') THEN
        RAISE EXCEPTION 'LEDGER_IMMUTABLE';
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER customer_ledger_entries_immutable
    BEFORE UPDATE OR DELETE ON customer_ledger_entries
    FOR EACH ROW EXECUTE FUNCTION app.customer_ledger_immutable();

CREATE TRIGGER customers_set_updated_at
    BEFORE UPDATE ON customers
    FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
