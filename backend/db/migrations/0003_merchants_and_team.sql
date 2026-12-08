-- 0003_merchants_and_team.sql
-- Tenant anchor, slug history, team membership/invites, storefront, finance, subscriptions.

CREATE TABLE merchants (
    id                      uuid PRIMARY KEY DEFAULT uuidv7(),
    slug                    text NOT NULL,
    slug_changed_at         timestamptz,
    display_name            text NOT NULL,
    status                  text NOT NULL DEFAULT 'active'
                            CHECK (status IN ('active', 'paused', 'suspended')),
    currency                char(3) NOT NULL DEFAULT 'INR',
    timezone                text NOT NULL DEFAULT 'Asia/Kolkata',
    feature_flags           jsonb NOT NULL DEFAULT
                            '{"stock": false, "slots": false, "khata": true, "expenses": false, "gst": false}',
    settings                jsonb NOT NULL DEFAULT '{}',
    referred_by_merchant_id uuid REFERENCES merchants(id) ON DELETE SET NULL,
    created_at              timestamptz NOT NULL DEFAULT now(),
    updated_at              timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT merchants_slug_format
        CHECK (slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$' AND char_length(slug) BETWEEN 3 AND 50),
    CONSTRAINT merchants_currency_iso
        CHECK (currency ~ '^[A-Z]{3}$')
);

CREATE UNIQUE INDEX merchants_slug_uq ON merchants (slug);
CREATE INDEX merchants_referred_by_idx
    ON merchants (referred_by_merchant_id)
    WHERE referred_by_merchant_id IS NOT NULL;

CREATE TABLE merchant_slug_history (
    slug        text PRIMARY KEY,
    merchant_id uuid NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
    replaced_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT merchant_slug_history_format
        CHECK (slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$')
);

CREATE INDEX merchant_slug_history_merchant_idx
    ON merchant_slug_history (merchant_id, replaced_at DESC);

CREATE TABLE merchant_members (
    id                  uuid PRIMARY KEY DEFAULT uuidv7(),
    merchant_id         uuid NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
    user_id             uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role                text NOT NULL CHECK (role IN ('owner', 'manager', 'staff')),
    is_active           boolean NOT NULL DEFAULT true,
    invited_by          uuid REFERENCES users(id) ON DELETE SET NULL,
    joined_at           timestamptz NOT NULL DEFAULT now(),
    deactivated_at      timestamptz,
    deactivated_by      uuid REFERENCES users(id) ON DELETE SET NULL,
    notification_prefs  jsonb NOT NULL DEFAULT
                        '{"new_order": true, "payment_claim": true, "task_reminder": true, "recurring_due": true, "staff_joined": true}',
    created_at          timestamptz NOT NULL DEFAULT now(),
    updated_at          timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT merchant_members_unique_member UNIQUE (merchant_id, user_id),
    CONSTRAINT merchant_members_active_deactivated
        CHECK ((is_active = false) = (deactivated_at IS NOT NULL))
);

CREATE INDEX merchant_members_active_role_idx
    ON merchant_members (merchant_id, role)
    WHERE is_active = true;
CREATE INDEX merchant_members_user_active_idx
    ON merchant_members (user_id)
    WHERE is_active = true;

CREATE TABLE merchant_invites (
    id                  uuid PRIMARY KEY DEFAULT uuidv7(),
    merchant_id         uuid NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
    token_hash          char(64) NOT NULL UNIQUE,
    role                text NOT NULL CHECK (role IN ('owner', 'manager', 'staff')),
    invitee_label       varchar(80),
    restricted_email    text,
    status              text NOT NULL DEFAULT 'pending'
                        CHECK (status IN ('pending', 'accepted', 'revoked', 'expired')),
    expires_at          timestamptz NOT NULL DEFAULT (now() + interval '72 hours'),
    created_by          uuid REFERENCES users(id) ON DELETE SET NULL,
    accepted_by         uuid REFERENCES users(id) ON DELETE SET NULL,
    accepted_at         timestamptz,
    revoked_by          uuid REFERENCES users(id) ON DELETE SET NULL,
    revoked_at          timestamptz,
    created_at          timestamptz NOT NULL DEFAULT now(),
    updated_at          timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT merchant_invites_owner_restricted
        CHECK (role <> 'owner' OR restricted_email IS NOT NULL),
    CONSTRAINT merchant_invites_email_lower
        CHECK (restricted_email IS NULL OR restricted_email = lower(btrim(restricted_email))),
    CONSTRAINT merchant_invites_accepted
        CHECK ((status = 'accepted') = (accepted_at IS NOT NULL AND accepted_by IS NOT NULL)),
    CONSTRAINT merchant_invites_revoked
        CHECK ((status = 'revoked') = (revoked_at IS NOT NULL)),
    CONSTRAINT merchant_invites_expiry CHECK (expires_at > created_at)
);

CREATE INDEX merchant_invites_pending_idx
    ON merchant_invites (merchant_id, created_at DESC)
    WHERE status = 'pending';
CREATE INDEX merchant_invites_expiry_idx
    ON merchant_invites (expires_at)
    WHERE status = 'pending';

CREATE TABLE merchant_storefronts (
    merchant_id         uuid PRIMARY KEY REFERENCES merchants(id) ON DELETE CASCADE,
    is_live             boolean NOT NULL DEFAULT true,
    accepting_orders    boolean NOT NULL DEFAULT true,
    contact_name        text,
    tagline             varchar(160),
    logo_key            text,
    pinned_notice       varchar(160),
    whatsapp_number     text NOT NULL,
    whatsapp_verified_at timestamptz,
    location_label      text,
    full_address        text,
    maps_url            text,
    show_full_address   boolean NOT NULL DEFAULT false,
    fulfillment_modes   text[] NOT NULL DEFAULT '{}',
    service_area        varchar(100),
    order_notes         jsonb NOT NULL DEFAULT '[]',
    links               jsonb NOT NULL DEFAULT '[]',
    weekly_hours        jsonb,
    away_until          timestamptz,
    away_note           varchar(160),
    updated_at          timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT merchant_storefronts_whatsapp_e164
        CHECK (whatsapp_number ~ '^\+[1-9][0-9]{6,14}$'),
    CONSTRAINT merchant_storefronts_modes
        CHECK (fulfillment_modes <@ ARRAY['at_my_place', 'at_your_place', 'online_remote']::text[])
);

CREATE TABLE merchant_finance_profiles (
    merchant_id         uuid PRIMARY KEY REFERENCES merchants(id) ON DELETE CASCADE,
    upi_id              text,
    upi_payee_name      text,
    legal_name          text,
    billing_address     text,
    gst_enabled         boolean NOT NULL DEFAULT false,
    gstin               char(15),
    state_code          char(2),
    invoice_prefix      varchar(16) NOT NULL DEFAULT 'INV',
    next_invoice_seq    integer NOT NULL DEFAULT 1 CHECK (next_invoice_seq >= 1),
    next_order_seq      integer NOT NULL DEFAULT 1 CHECK (next_order_seq >= 1),
    updated_at          timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT merchant_finance_gstin_format
        CHECK (gstin IS NULL OR gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$'),
    CONSTRAINT merchant_finance_state_code
        CHECK (state_code IS NULL OR state_code ~ '^[0-9]{2}$'),
    CONSTRAINT merchant_finance_gst_complete
        CHECK (gst_enabled = false OR (gstin IS NOT NULL AND legal_name IS NOT NULL AND state_code IS NOT NULL))
);

CREATE TABLE merchant_subscriptions (
    merchant_id                 uuid PRIMARY KEY REFERENCES merchants(id) ON DELETE CASCADE,
    plan_code                   text NOT NULL DEFAULT 'trial_90d'
                                CHECK (plan_code IN ('trial_90d', 'free_basic', 'solo', 'shop_pro')),
    billing_interval            text NOT NULL DEFAULT 'free'
                                CHECK (billing_interval IN ('free', 'quarterly', 'yearly')),
    status                      text NOT NULL DEFAULT 'trialing'
                                CHECK (status IN ('trialing', 'active', 'grace_period', 'downgraded', 'canceled')),
    plan_price_paise            bigint NOT NULL DEFAULT 0 CHECK (plan_price_paise >= 0),
    extra_staff_seats           integer NOT NULL DEFAULT 0 CHECK (extra_staff_seats BETWEEN 0 AND 22),
    scheduled_extra_staff_seats integer
                                CHECK (scheduled_extra_staff_seats IS NULL OR scheduled_extra_staff_seats BETWEEN 0 AND 22),
    trial_starts_at             timestamptz NOT NULL DEFAULT now(),
    trial_ends_at               timestamptz NOT NULL DEFAULT (now() + interval '90 days'),
    current_period_start        timestamptz,
    current_period_end          timestamptz,
    grace_until                 timestamptz,
    comp_until                  timestamptz,
    comp_plan_code              text CHECK (comp_plan_code IS NULL OR comp_plan_code IN ('solo', 'shop_pro')),
    autopay_enabled             boolean NOT NULL DEFAULT false,
    razorpay_customer_id        varchar(64),
    razorpay_subscription_id    varchar(64) UNIQUE,
    provider                    text,
    provider_sub_id             text UNIQUE,
    plan_limits                 jsonb NOT NULL DEFAULT '{}',
    override_notes              varchar(240),
    last_renewal_nudge_at       timestamptz,
    created_at                  timestamptz NOT NULL DEFAULT now(),
    updated_at                  timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT merchant_subscriptions_extra_seats_only_shop_pro
        CHECK (plan_code = 'shop_pro' OR extra_staff_seats = 0)
);

CREATE INDEX merchant_subscriptions_renewal_idx
    ON merchant_subscriptions (COALESCE(current_period_end, trial_ends_at) ASC)
    WHERE status IN ('trialing', 'active', 'grace_period');

-- ---------------------------------------------------------------------------
-- Slug exclusivity: a slug lives in EITHER merchants.slug OR history, never both.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.enforce_slug_exclusivity()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF TG_TABLE_NAME = 'merchants' THEN
        IF EXISTS (
            SELECT 1 FROM merchant_slug_history h
            WHERE h.slug = NEW.slug AND h.merchant_id <> NEW.id
        ) THEN
            RAISE EXCEPTION 'SLUG_TAKEN';
        END IF;
        -- Reclaiming one of this merchant's own historical slugs.
        DELETE FROM merchant_slug_history h
        WHERE h.slug = NEW.slug AND h.merchant_id = NEW.id;
    ELSIF TG_TABLE_NAME = 'merchant_slug_history' THEN
        IF EXISTS (
            SELECT 1 FROM merchants m
            WHERE m.slug = NEW.slug AND m.id <> NEW.merchant_id
        ) THEN
            RAISE EXCEPTION 'SLUG_ALREADY_ACTIVE';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER merchants_slug_exclusivity
    BEFORE INSERT OR UPDATE OF slug ON merchants
    FOR EACH ROW EXECUTE FUNCTION app.enforce_slug_exclusivity();

CREATE TRIGGER merchant_slug_history_exclusivity
    BEFORE INSERT OR UPDATE OF slug ON merchant_slug_history
    FOR EACH ROW EXECUTE FUNCTION app.enforce_slug_exclusivity();

-- ---------------------------------------------------------------------------
-- Last-owner invariant. Cascade-safe on merchant deletion.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.prevent_last_owner_loss()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    other_owners integer;
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF OLD.role = 'owner' AND OLD.is_active THEN
            IF NOT EXISTS (SELECT 1 FROM merchants WHERE id = OLD.merchant_id) THEN
                RETURN OLD;
            END IF;
            PERFORM 1 FROM merchants WHERE id = OLD.merchant_id FOR UPDATE;
            SELECT count(*) INTO other_owners
            FROM merchant_members
            WHERE merchant_id = OLD.merchant_id
              AND id <> OLD.id
              AND role = 'owner'
              AND is_active = true;
            IF other_owners = 0 THEN
                RAISE EXCEPTION 'LAST_OWNER_CANNOT_BE_REMOVED';
            END IF;
        END IF;
        RETURN OLD;
    END IF;

    IF OLD.role = 'owner' AND OLD.is_active
       AND (NEW.is_active = false OR NEW.role <> 'owner') THEN
        IF NOT EXISTS (SELECT 1 FROM merchants WHERE id = OLD.merchant_id) THEN
            RETURN NEW;
        END IF;
        PERFORM 1 FROM merchants WHERE id = OLD.merchant_id FOR UPDATE;
        SELECT count(*) INTO other_owners
        FROM merchant_members
        WHERE merchant_id = OLD.merchant_id
          AND id <> OLD.id
          AND role = 'owner'
          AND is_active = true;
        IF other_owners = 0 THEN
            RAISE EXCEPTION 'LAST_OWNER_CANNOT_BE_REMOVED';
        END IF;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER merchant_members_prevent_last_owner
    BEFORE UPDATE OR DELETE ON merchant_members
    FOR EACH ROW EXECUTE FUNCTION app.prevent_last_owner_loss();

CREATE TRIGGER merchants_set_updated_at
    BEFORE UPDATE ON merchants
    FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER merchant_members_set_updated_at
    BEFORE UPDATE ON merchant_members
    FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER merchant_invites_set_updated_at
    BEFORE UPDATE ON merchant_invites
    FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER merchant_storefronts_set_updated_at
    BEFORE UPDATE ON merchant_storefronts
    FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER merchant_finance_profiles_set_updated_at
    BEFORE UPDATE ON merchant_finance_profiles
    FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
CREATE TRIGGER merchant_subscriptions_set_updated_at
    BEFORE UPDATE ON merchant_subscriptions
    FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
