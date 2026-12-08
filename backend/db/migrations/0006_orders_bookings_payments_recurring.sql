-- 0006_orders_bookings_payments_recurring.sql
-- Orders, immutable line snapshots, exact-slot bookings, payments, recurring plans.

CREATE TABLE orders (
    id                  uuid PRIMARY KEY DEFAULT uuidv7(),
    merchant_id         uuid NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
    order_number        varchar(32) NOT NULL,
    public_token        varchar(48) NOT NULL UNIQUE,
    source              text NOT NULL CHECK (source IN ('storefront', 'workspace', 'recurring')),
    customer_id         uuid,

    buyer_name          varchar(120),
    buyer_phone         text,
    buyer_address       text,
    buyer_company_name  varchar(160),
    buyer_gstin         char(15),
    buyer_state_code    char(2),

    fulfillment_mode    text CHECK (fulfillment_mode IS NULL OR fulfillment_mode IN ('at_my_place', 'at_your_place', 'online_remote')),
    order_status        text NOT NULL DEFAULT 'requested'
                        CHECK (order_status IN ('requested', 'confirmed', 'in_progress', 'completed', 'declined', 'canceled')),
    payment_status      text NOT NULL DEFAULT 'unpaid'
                        CHECK (payment_status IN ('unpaid', 'partial', 'paid', 'overpaid')),
    status_reason       varchar(200),
    confirmed_at        timestamptz,
    completed_at        timestamptz,
    canceled_at         timestamptz,

    discount_type       text NOT NULL DEFAULT 'none' CHECK (discount_type IN ('none', 'flat', 'percent')),
    discount_value      bigint NOT NULL DEFAULT 0 CHECK (discount_value >= 0),
    discount_label      varchar(80),
    extra_charges       jsonb NOT NULL DEFAULT '[]',

    subtotal_paise      bigint NOT NULL DEFAULT 0 CHECK (subtotal_paise >= 0),
    discount_paise      bigint NOT NULL DEFAULT 0 CHECK (discount_paise >= 0),
    extra_charges_paise bigint NOT NULL DEFAULT 0 CHECK (extra_charges_paise >= 0),
    taxable_paise       bigint NOT NULL DEFAULT 0 CHECK (taxable_paise >= 0),
    cgst_paise          bigint NOT NULL DEFAULT 0 CHECK (cgst_paise >= 0),
    sgst_paise          bigint NOT NULL DEFAULT 0 CHECK (sgst_paise >= 0),
    igst_paise          bigint NOT NULL DEFAULT 0 CHECK (igst_paise >= 0),
    total_tax_paise     bigint NOT NULL DEFAULT 0 CHECK (total_tax_paise >= 0),
    round_off_paise     bigint NOT NULL DEFAULT 0 CHECK (round_off_paise BETWEEN -99 AND 99),
    grand_total_paise   bigint NOT NULL DEFAULT 0 CHECK (grand_total_paise >= 0),
    paid_paise          bigint NOT NULL DEFAULT 0,
    billed_to_khata_paise bigint NOT NULL DEFAULT 0 CHECK (billed_to_khata_paise >= 0),

    is_gst_invoice      boolean NOT NULL DEFAULT false,
    invoice_number      varchar(40),
    invoiced_at         timestamptz,
    invoice_snapshot    jsonb,

    recurring_plan_id   uuid,
    customer_note       varchar(500),
    internal_note       text,
    created_by          uuid REFERENCES users(id) ON DELETE SET NULL,
    created_at          timestamptz NOT NULL DEFAULT now(),
    updated_at          timestamptz NOT NULL DEFAULT now(),

    balance_due_paise   bigint GENERATED ALWAYS AS (GREATEST(grand_total_paise - paid_paise, 0)) VIRTUAL,

    CONSTRAINT orders_unique_id UNIQUE (merchant_id, id),
    CONSTRAINT orders_order_number_uq UNIQUE (merchant_id, order_number),
    CONSTRAINT orders_customer_fk
        FOREIGN KEY (merchant_id, customer_id)
        REFERENCES customers (merchant_id, id)
        ON DELETE RESTRICT,
    CONSTRAINT orders_buyer_phone_e164
        CHECK (buyer_phone IS NULL OR buyer_phone ~ '^\+[1-9][0-9]{6,14}$'),
    CONSTRAINT orders_buyer_gstin_format
        CHECK (buyer_gstin IS NULL OR buyer_gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$'),
    CONSTRAINT orders_buyer_state_code
        CHECK (buyer_state_code IS NULL OR buyer_state_code ~ '^[0-9]{2}$'),
    CONSTRAINT orders_total_tax_exact
        CHECK (total_tax_paise = cgst_paise + sgst_paise + igst_paise),
    CONSTRAINT orders_invoice_pair
        CHECK ((invoice_number IS NULL) = (invoiced_at IS NULL)),
    CONSTRAINT orders_invoice_snapshot
        CHECK (invoice_number IS NULL OR invoice_snapshot IS NOT NULL),
    CONSTRAINT orders_confirmed_at_required
        CHECK (order_status <> 'confirmed' OR confirmed_at IS NOT NULL),
    CONSTRAINT orders_extra_charges_array
        CHECK (jsonb_typeof(extra_charges) = 'array')
);

CREATE UNIQUE INDEX orders_invoice_number_uq
    ON orders (merchant_id, invoice_number)
    WHERE invoice_number IS NOT NULL;
CREATE INDEX orders_status_queue_idx
    ON orders (merchant_id, order_status, created_at DESC, id DESC);
CREATE INDEX orders_customer_history_idx
    ON orders (merchant_id, customer_id, created_at DESC, id DESC)
    WHERE customer_id IS NOT NULL;
CREATE INDEX orders_unpaid_idx
    ON orders (merchant_id, payment_status)
    WHERE order_status NOT IN ('declined', 'canceled');
CREATE INDEX orders_public_token_idx ON orders (public_token);

CREATE TABLE order_items (
    id                      uuid PRIMARY KEY DEFAULT uuidv7(),
    merchant_id             uuid NOT NULL,
    order_id                uuid NOT NULL,
    catalog_item_id         uuid,
    variant_id              uuid,
    item_type               text NOT NULL DEFAULT 'physical'
                            CHECK (item_type IN ('physical', 'service', 'digital', 'custom')),
    name                    varchar(160) NOT NULL,
    variant_label           varchar(260),
    selected_modifiers      jsonb NOT NULL DEFAULT '[]',
    unit_label              varchar(40),
    qty                     numeric(10, 2) NOT NULL CHECK (qty > 0),
    unit_price_paise        bigint NOT NULL CHECK (unit_price_paise >= 0),
    cost_price_paise        bigint CHECK (cost_price_paise >= 0),
    line_discount_paise     bigint NOT NULL DEFAULT 0 CHECK (line_discount_paise >= 0),
    is_tax_inclusive        boolean NOT NULL DEFAULT true,
    tax_rate_bps            integer NOT NULL DEFAULT 0 CHECK (tax_rate_bps BETWEEN 0 AND 10000),
    hsn_sac_code            varchar(16),
    taxable_value_paise     bigint NOT NULL DEFAULT 0 CHECK (taxable_value_paise >= 0),
    tax_amount_paise        bigint NOT NULL DEFAULT 0 CHECK (tax_amount_paise >= 0),
    line_total_paise        bigint NOT NULL DEFAULT 0 CHECK (line_total_paise >= 0),
    billing_cycle           text NOT NULL DEFAULT 'one_time'
                            CHECK (billing_cycle IN ('one_time', 'daily', 'weekly', 'monthly', 'quarterly', 'yearly')),
    customer_note           varchar(300),
    stock_deducted_qty      integer NOT NULL DEFAULT 0 CHECK (stock_deducted_qty >= 0),
    digital_delivery_snapshot jsonb,
    sort_order              integer NOT NULL DEFAULT 0,
    created_at              timestamptz NOT NULL DEFAULT now(),
    updated_at              timestamptz NOT NULL DEFAULT now(),
    line_cogs_paise         bigint GENERATED ALWAYS AS (
                                CASE WHEN cost_price_paise IS NULL THEN NULL
                                     ELSE ROUND(qty * cost_price_paise)::bigint END
                            ) VIRTUAL,
    CONSTRAINT order_items_unique_id UNIQUE (merchant_id, id),
    CONSTRAINT order_items_order_fk
        FOREIGN KEY (merchant_id, order_id)
        REFERENCES orders (merchant_id, id)
        ON DELETE CASCADE,
    CONSTRAINT order_items_catalog_fk
        FOREIGN KEY (merchant_id, catalog_item_id)
        REFERENCES catalog_items (merchant_id, id)
        ON DELETE SET NULL (catalog_item_id),
    CONSTRAINT order_items_variant_fk
        FOREIGN KEY (merchant_id, variant_id)
        REFERENCES catalog_item_variants (merchant_id, id)
        ON DELETE SET NULL (variant_id)
);

CREATE INDEX order_items_order_idx
    ON order_items (merchant_id, order_id, sort_order, id);

CREATE TABLE order_bookings (
    id              uuid PRIMARY KEY DEFAULT uuidv7(),
    merchant_id     uuid NOT NULL,
    order_id        uuid NOT NULL,
    order_item_id   uuid,
    catalog_item_id uuid,
    variant_id      uuid,
    scheduling_mode text NOT NULL
                    CHECK (scheduling_mode IN ('preferred_time', 'exact_slot', 'fixed_schedule', 'date_range')),
    starts_at       timestamptz,
    ends_at         timestamptz,
    preferred_label varchar(160),
    schedule_label  varchar(160),
    booking_status  text NOT NULL DEFAULT 'soft_held'
                    CHECK (booking_status IN ('soft_held', 'confirmed', 'completed', 'released')),
    created_at      timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now(),
    slot_range      tstzrange GENERATED ALWAYS AS (
                        CASE WHEN starts_at IS NOT NULL AND ends_at IS NOT NULL
                             THEN tstzrange(starts_at, ends_at, '[)') ELSE NULL END
                    ) STORED,
    CONSTRAINT order_bookings_order_fk
        FOREIGN KEY (merchant_id, order_id)
        REFERENCES orders (merchant_id, id)
        ON DELETE CASCADE,
    CONSTRAINT order_bookings_order_item_fk
        FOREIGN KEY (merchant_id, order_item_id)
        REFERENCES order_items (merchant_id, id)
        ON DELETE CASCADE,
    CONSTRAINT order_bookings_catalog_fk
        FOREIGN KEY (merchant_id, catalog_item_id)
        REFERENCES catalog_items (merchant_id, id)
        ON DELETE SET NULL (catalog_item_id),
    CONSTRAINT order_bookings_variant_fk
        FOREIGN KEY (merchant_id, variant_id)
        REFERENCES catalog_item_variants (merchant_id, id)
        ON DELETE SET NULL (variant_id),
    CONSTRAINT order_bookings_exact_window
        CHECK (scheduling_mode NOT IN ('exact_slot', 'date_range') OR (starts_at IS NOT NULL AND ends_at IS NOT NULL)),
    CONSTRAINT order_bookings_window_order
        CHECK (starts_at IS NULL OR ends_at IS NULL OR ends_at > starts_at)
);

CREATE INDEX order_bookings_active_slot_gist
    ON order_bookings USING gist (merchant_id, catalog_item_id, slot_range)
    WHERE scheduling_mode = 'exact_slot'
      AND booking_status IN ('soft_held', 'confirmed')
      AND slot_range IS NOT NULL;
CREATE INDEX order_bookings_day_view_idx
    ON order_bookings (merchant_id, starts_at)
    WHERE booking_status IN ('soft_held', 'confirmed');

CREATE TABLE order_payments (
    id                 uuid PRIMARY KEY DEFAULT uuidv7(),
    merchant_id        uuid NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
    order_id           uuid NOT NULL,
    direction          text NOT NULL DEFAULT 'inflow' CHECK (direction IN ('inflow', 'refund')),
    status             text NOT NULL DEFAULT 'verified'
                       CHECK (status IN ('claimed', 'verified', 'rejected', 'voided')),
    amount_paise       bigint NOT NULL CHECK (amount_paise > 0),
    payment_mode       text NOT NULL CHECK (payment_mode IN ('upi', 'cash', 'bank_transfer', 'card', 'other')),
    utr_reference      varchar(120),
    claimed_by_customer boolean NOT NULL DEFAULT false,
    ledger_entry_id    uuid,
    occurred_at        timestamptz NOT NULL DEFAULT now(),
    verified_by        uuid REFERENCES users(id) ON DELETE SET NULL,
    verified_at        timestamptz,
    rejected_reason    varchar(160),
    voided_by          uuid REFERENCES users(id) ON DELETE SET NULL,
    voided_at          timestamptz,
    note               varchar(240),
    created_by         uuid REFERENCES users(id) ON DELETE SET NULL,
    created_at         timestamptz NOT NULL DEFAULT now(),
    updated_at         timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT order_payments_order_fk
        FOREIGN KEY (merchant_id, order_id)
        REFERENCES orders (merchant_id, id)
        ON DELETE RESTRICT,
    CONSTRAINT order_payments_ledger_fk
        FOREIGN KEY (merchant_id, ledger_entry_id)
        REFERENCES customer_ledger_entries (merchant_id, id)
        ON DELETE RESTRICT,
    CONSTRAINT order_payments_refund_not_customer
        CHECK (direction <> 'refund' OR claimed_by_customer = false),
    CONSTRAINT order_payments_verified_at
        CHECK (status <> 'verified' OR verified_at IS NOT NULL)
);

CREATE UNIQUE INDEX order_payments_ledger_uq
    ON order_payments (merchant_id, ledger_entry_id)
    WHERE ledger_entry_id IS NOT NULL;
CREATE INDEX order_payments_pending_claims_idx
    ON order_payments (merchant_id, created_at DESC)
    WHERE status = 'claimed';
CREATE INDEX order_payments_order_idx
    ON order_payments (merchant_id, order_id, created_at DESC);
CREATE INDEX order_payments_cashflow_idx
    ON order_payments (merchant_id, direction, occurred_at DESC)
    WHERE status = 'verified';

CREATE TABLE recurring_plans (
    id                  uuid PRIMARY KEY DEFAULT uuidv7(),
    merchant_id         uuid NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
    customer_id         uuid NOT NULL,
    origin_order_id     uuid,
    catalog_item_id     uuid,
    variant_id          uuid,
    title               varchar(160) NOT NULL,
    schedule_label      varchar(160),
    billing_cycle       text NOT NULL
                        CHECK (billing_cycle IN ('daily', 'weekly', 'monthly', 'quarterly', 'yearly')),
    qty                 numeric(10, 2) NOT NULL DEFAULT 1 CHECK (qty > 0),
    unit_price_paise    bigint NOT NULL CHECK (unit_price_paise >= 0),
    tax_rate_bps        integer NOT NULL DEFAULT 0 CHECK (tax_rate_bps BETWEEN 0 AND 10000),
    hsn_sac_code        varchar(16),
    is_tax_inclusive    boolean NOT NULL DEFAULT true,
    next_due_date       date NOT NULL,
    status              text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'ended')),
    last_billed_order_id uuid,
    last_billed_at      timestamptz,
    ended_at            timestamptz,
    note                varchar(240),
    created_by          uuid REFERENCES users(id) ON DELETE SET NULL,
    created_at          timestamptz NOT NULL DEFAULT now(),
    updated_at          timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT recurring_plans_unique_id UNIQUE (merchant_id, id),
    CONSTRAINT recurring_plans_customer_fk
        FOREIGN KEY (merchant_id, customer_id)
        REFERENCES customers (merchant_id, id)
        ON DELETE RESTRICT,
    CONSTRAINT recurring_plans_origin_order_fk
        FOREIGN KEY (merchant_id, origin_order_id)
        REFERENCES orders (merchant_id, id)
        ON DELETE SET NULL (origin_order_id),
    CONSTRAINT recurring_plans_catalog_fk
        FOREIGN KEY (merchant_id, catalog_item_id)
        REFERENCES catalog_items (merchant_id, id)
        ON DELETE SET NULL (catalog_item_id),
    CONSTRAINT recurring_plans_variant_fk
        FOREIGN KEY (merchant_id, variant_id)
        REFERENCES catalog_item_variants (merchant_id, id)
        ON DELETE SET NULL (variant_id),
    CONSTRAINT recurring_plans_last_order_fk
        FOREIGN KEY (merchant_id, last_billed_order_id)
        REFERENCES orders (merchant_id, id)
        ON DELETE SET NULL (last_billed_order_id)
);

CREATE INDEX recurring_plans_due_idx
    ON recurring_plans (merchant_id, next_due_date ASC)
    WHERE status = 'active';
CREATE INDEX recurring_plans_customer_idx
    ON recurring_plans (merchant_id, customer_id, status);

-- ---------------------------------------------------------------------------
-- Post-invoice immutability.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.orders_invoice_lock()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF OLD.invoice_number IS NOT NULL THEN
        IF (to_jsonb(OLD)
                - 'order_status'
                - 'payment_status'
                - 'paid_paise'
                - 'internal_note'
                - 'status_reason'
                - 'completed_at'
                - 'canceled_at'
                - 'updated_at'
                - 'balance_due_paise')
           IS DISTINCT FROM
           (to_jsonb(NEW)
                - 'order_status'
                - 'payment_status'
                - 'paid_paise'
                - 'internal_note'
                - 'status_reason'
                - 'completed_at'
                - 'canceled_at'
                - 'updated_at'
                - 'balance_due_paise') THEN
            RAISE EXCEPTION 'INVOICE_LOCKED';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER orders_invoice_immutable
    BEFORE UPDATE ON orders
    FOR EACH ROW EXECUTE FUNCTION app.orders_invoice_lock();

CREATE OR REPLACE FUNCTION app.order_items_invoice_lock()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    locked_invoice varchar(40);
    target_merchant uuid;
    target_order uuid;
BEGIN
    target_merchant := COALESCE(NEW.merchant_id, OLD.merchant_id);
    target_order := COALESCE(NEW.order_id, OLD.order_id);

    SELECT invoice_number INTO locked_invoice
    FROM orders
    WHERE merchant_id = target_merchant AND id = target_order;

    IF locked_invoice IS NOT NULL THEN
        RAISE EXCEPTION 'INVOICE_LOCKED';
    END IF;

    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER order_items_invoice_immutable
    BEFORE INSERT OR UPDATE OR DELETE ON order_items
    FOR EACH ROW EXECUTE FUNCTION app.order_items_invoice_lock();

CREATE TRIGGER orders_set_updated_at
    BEFORE UPDATE ON orders
    FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER order_items_set_updated_at
    BEFORE UPDATE ON order_items
    FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER order_bookings_set_updated_at
    BEFORE UPDATE ON order_bookings
    FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER order_payments_set_updated_at
    BEFORE UPDATE ON order_payments
    FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER recurring_plans_set_updated_at
    BEFORE UPDATE ON recurring_plans
    FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
