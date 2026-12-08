-- 0007_money_and_tasks.sql
-- Expenses / other income, soft-void audit trail, tasks and repeating reminders.

CREATE TABLE money_categories (
    id              uuid PRIMARY KEY DEFAULT uuidv7(),
    merchant_id     uuid NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
    entry_type      text NOT NULL CHECK (entry_type IN ('expense', 'other_income')),
    name            varchar(80) NOT NULL,
    accounting_kind text NOT NULL DEFAULT 'operating'
                    CHECK (accounting_kind IN ('operating', 'inventory_purchase', 'non_operating')),
    sort_order      integer NOT NULL DEFAULT 0,
    is_active       boolean NOT NULL DEFAULT true,
    created_at      timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT money_categories_unique_id UNIQUE (merchant_id, id),
    CONSTRAINT money_categories_income_not_inventory
        CHECK (entry_type <> 'other_income' OR accounting_kind <> 'inventory_purchase')
);

CREATE UNIQUE INDEX money_categories_name_uq
    ON money_categories (merchant_id, entry_type, lower(btrim(name)));
CREATE INDEX money_categories_merchant_idx
    ON money_categories (merchant_id, entry_type, sort_order, id);

CREATE TABLE money_entries (
    id               uuid PRIMARY KEY DEFAULT uuidv7(),
    merchant_id      uuid NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
    entry_type       text NOT NULL CHECK (entry_type IN ('expense', 'other_income')),
    category_id      uuid,
    amount_paise     bigint NOT NULL CHECK (amount_paise > 0),
    payment_mode     text NOT NULL CHECK (payment_mode IN ('upi', 'cash', 'bank_transfer', 'card', 'other')),
    party_name       varchar(120),
    bill_ref         varchar(80),
    party_gstin      char(15),
    gst_amount_paise bigint CHECK (gst_amount_paise IS NULL OR (gst_amount_paise >= 0 AND gst_amount_paise <= amount_paise)),
    occurred_at      timestamptz NOT NULL DEFAULT now(),
    note             varchar(300),
    status           text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'voided')),
    voided_at        timestamptz,
    voided_by        uuid REFERENCES users(id) ON DELETE SET NULL,
    void_reason      varchar(160),
    created_by       uuid REFERENCES users(id) ON DELETE SET NULL,
    created_at       timestamptz NOT NULL DEFAULT now(),
    updated_at       timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT money_entries_category_fk
        FOREIGN KEY (merchant_id, category_id)
        REFERENCES money_categories (merchant_id, id)
        ON DELETE SET NULL (category_id),
    CONSTRAINT money_entries_party_gstin_format
        CHECK (party_gstin IS NULL OR party_gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$'),
    CONSTRAINT money_entries_void_pair
        CHECK ((status = 'voided') = (voided_at IS NOT NULL))
);

CREATE INDEX money_entries_report_idx
    ON money_entries (merchant_id, entry_type, occurred_at DESC)
    WHERE status = 'active';
CREATE INDEX money_entries_category_idx
    ON money_entries (merchant_id, category_id, occurred_at DESC)
    WHERE status = 'active';

CREATE OR REPLACE FUNCTION app.money_entries_category_type()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    category_type text;
BEGIN
    IF NEW.category_id IS NOT NULL THEN
        SELECT entry_type INTO category_type
        FROM money_categories
        WHERE merchant_id = NEW.merchant_id AND id = NEW.category_id;

        IF category_type IS NULL THEN
            RAISE EXCEPTION 'MONEY_CATEGORY_NOT_FOUND';
        END IF;
        IF category_type <> NEW.entry_type THEN
            RAISE EXCEPTION 'MONEY_CATEGORY_TYPE_MISMATCH';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION app.money_entries_post_void_immutable()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF OLD.status = 'voided' THEN
        IF (to_jsonb(OLD) - 'updated_at') IS DISTINCT FROM (to_jsonb(NEW) - 'updated_at') THEN
            RAISE EXCEPTION 'VOIDED_MONEY_ENTRY_IMMUTABLE';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER money_entries_category_type_trg
    BEFORE INSERT OR UPDATE OF category_id, entry_type ON money_entries
    FOR EACH ROW EXECUTE FUNCTION app.money_entries_category_type();

CREATE TRIGGER money_entries_post_void_trg
    BEFORE UPDATE ON money_entries
    FOR EACH ROW EXECUTE FUNCTION app.money_entries_post_void_immutable();

CREATE TABLE tasks (
    id                  uuid PRIMARY KEY DEFAULT uuidv7(),
    merchant_id         uuid NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
    title               varchar(180) NOT NULL,
    notes               text,
    status              text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'completed', 'canceled')),
    priority            text NOT NULL DEFAULT 'normal' CHECK (priority IN ('normal', 'high')),
    due_date            date,
    remind_at           timestamptz,
    reminder_sent_at    timestamptz,
    repeat_cycle        text NOT NULL DEFAULT 'none'
                        CHECK (repeat_cycle IN ('none', 'daily', 'weekly', 'monthly', 'quarterly', 'yearly')),
    repeat_series_id    uuid,
    customer_id         uuid,
    order_id            uuid,
    assigned_to_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
    completed_at        timestamptz,
    completed_by        uuid REFERENCES users(id) ON DELETE SET NULL,
    created_by          uuid REFERENCES users(id) ON DELETE SET NULL,
    created_at          timestamptz NOT NULL DEFAULT now(),
    updated_at          timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT tasks_repeat_due_date
        CHECK (repeat_cycle = 'none' OR due_date IS NOT NULL),
    CONSTRAINT tasks_completed_pair
        CHECK ((status = 'completed') = (completed_at IS NOT NULL)),
    CONSTRAINT tasks_customer_fk
        FOREIGN KEY (merchant_id, customer_id)
        REFERENCES customers (merchant_id, id)
        ON DELETE SET NULL (customer_id),
    CONSTRAINT tasks_order_fk
        FOREIGN KEY (merchant_id, order_id)
        REFERENCES orders (merchant_id, id)
        ON DELETE SET NULL (order_id)
);

CREATE INDEX tasks_today_queue_idx
    ON tasks (merchant_id, due_date ASC NULLS LAST, priority DESC)
    WHERE status = 'open';
CREATE INDEX tasks_staff_filter_idx
    ON tasks (merchant_id, assigned_to_user_id, due_date ASC)
    WHERE status = 'open' AND assigned_to_user_id IS NOT NULL;
CREATE INDEX tasks_customer_idx
    ON tasks (merchant_id, customer_id)
    WHERE customer_id IS NOT NULL;
CREATE INDEX tasks_order_idx
    ON tasks (merchant_id, order_id)
    WHERE order_id IS NOT NULL;
CREATE INDEX tasks_due_push_idx
    ON tasks (remind_at ASC)
    WHERE status = 'open' AND remind_at IS NOT NULL AND reminder_sent_at IS NULL;

CREATE TRIGGER money_categories_set_updated_at
    BEFORE UPDATE ON money_categories
    FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER money_entries_set_updated_at
    BEFORE UPDATE ON money_entries
    FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER tasks_set_updated_at
    BEFORE UPDATE ON tasks
    FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
