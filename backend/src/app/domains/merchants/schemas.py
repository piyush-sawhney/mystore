from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, EmailStr, Field, field_validator, model_validator

from app.security import normalize_phone, validate_gstin, validate_state_code


class OnboardingRequest(BaseModel):
    display_name: str = Field(min_length=1, max_length=120)
    whatsapp_number: str
    slug: str | None = Field(default=None, min_length=3, max_length=50)
    # What the shop sells. These set the merchant feature flags that gate
    # Schedule, booking and plan UI.
    offers: Literal["products", "products_services", "services"] | None = None
    # Capabilities independent of what the shop sells. Subscriptions work for
    # products and services; appointments are service-only. Neither means
    # simple one-time selling.
    subscriptions: bool | None = None
    appointments: bool | None = None
    # Deprecated: older clients split subscriptions by what was sold. Kept so
    # existing payloads still map to the same flags when the canonical fields
    # above are absent.
    service_modes: list[Literal["slots", "plans"]] | None = None
    product_modes: list[Literal["plans"]] | None = None
    # Whether the business needs to store customer addresses. Off hides the
    # address fields on customer forms and storefront checkout.
    collect_customer_address: bool | None = None
    # Whether the business bills other businesses. On captures customer
    # GSTIN/legal name for GST bills; the onboarding default is off.
    collect_customer_gst: bool | None = None
    # Legacy single question: maps to the slots flag.
    accepts_bookings: bool | None = None
    weekly_hours: dict[str, Any] | list[dict[str, Any]] | None = None

    @field_validator("whatsapp_number")
    @classmethod
    def _whatsapp(cls, value: str) -> str:
        return normalize_phone(value)

    @model_validator(mode="after")
    def _appointments_need_services(self) -> OnboardingRequest:
        if self.appointments and self.offers not in ("services", "products_services"):
            raise ValueError("Appointments are only available when the shop offers services.")
        return self


class OnboardingResponse(BaseModel):
    merchant_id: uuid.UUID
    slug: str
    display_name: str
    role: str = "owner"
    storefront: dict[str, Any]
    entitlements: dict[str, Any]


class SlugUpdateRequest(BaseModel):
    slug: str = Field(min_length=3, max_length=50)

    @field_validator("slug")
    @classmethod
    def _slug(cls, value: str) -> str:
        lowered = value.strip().lower()
        import re

        if not re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", lowered):
            raise ValueError("slug must be lowercase letters, digits and single hyphens")
        return lowered


class StorefrontUpdate(BaseModel):
    # is_live is the one shop open/closed toggle: closed shops show a closed
    # notice and stop new orders (see orders.submit_public_order).
    is_live: bool | None = None
    contact_name: str | None = Field(default=None, max_length=120)
    tagline: str | None = Field(default=None, max_length=160)
    description: str | None = None
    logo_key: str | None = None
    icon_192_key: str | None = None
    icon_512_key: str | None = None
    icon_maskable_key: str | None = None
    banner_key: str | None = None
    pinned_notice: str | None = Field(default=None, max_length=160)
    shop_notice: str | None = Field(default=None, max_length=140)
    storefront_layout: Literal["list", "grid"] | None = None
    storefront_accent: Literal["teal", "terracotta", "forest", "indigo", "maroon"] | None = None
    whatsapp_number: str | None = None
    location_label: str | None = Field(default=None, max_length=120)
    full_address: str | None = None
    maps_url: str | None = None
    show_full_address: bool | None = None
    address_display: Literal["full", "locality", "none"] | None = None
    show_hours: bool | None = None
    show_upi_qr: bool | None = None
    fulfillment_modes: list[Literal["at_my_place", "at_your_place", "online_remote"]] | None = None
    service_area: str | None = Field(default=None, max_length=100)
    order_notes: list[str] | None = None
    links: list[dict[str, str]] | None = None
    weekly_hours: dict[str, Any] | list[dict[str, Any]] | None = None
    away_until: datetime | None = None
    away_note: str | None = Field(default=None, max_length=160)

    @field_validator("whatsapp_number")
    @classmethod
    def _whatsapp(cls, value: str | None) -> str | None:
        return normalize_phone(value) if value else None

    @field_validator("order_notes")
    @classmethod
    def _notes(cls, value: list[str] | None) -> list[str] | None:
        if value is not None and len(value) > 5:
            raise ValueError("at most 5 order notes")
        return value

    @field_validator("links")
    @classmethod
    def _links(cls, value: list[dict[str, str]] | None) -> list[dict[str, str]] | None:
        if value is not None and len(value) > 5:
            raise ValueError("at most 5 links")
        return value


class FinanceUpdate(BaseModel):
    upi_id: str | None = Field(default=None, max_length=120)
    upi_payee_name: str | None = Field(default=None, max_length=160)
    legal_name: str | None = Field(default=None, max_length=160)
    billing_address: str | None = None
    gst_enabled: bool | None = None
    gstin: str | None = None
    state_code: str | None = None
    invoice_prefix: str | None = Field(default=None, max_length=16)

    @field_validator("gstin")
    @classmethod
    def _gstin(cls, value: str | None) -> str | None:
        return validate_gstin(value) if value else None

    @field_validator("state_code")
    @classmethod
    def _state(cls, value: str | None) -> str | None:
        return validate_state_code(value) if value else None


class MerchantUpdate(BaseModel):
    display_name: str | None = Field(default=None, min_length=1, max_length=120)
    timezone: str | None = Field(default=None, max_length=64)
    feature_flags: dict[str, Any] | None = None
    settings: dict[str, Any] | None = None
    google_review_url: str | None = Field(default=None, max_length=500)
    daily_summary_push_enabled: bool | None = None


class SettingsUpdate(BaseModel):
    merchant: MerchantUpdate | None = None
    storefront: StorefrontUpdate | None = None
    finance: FinanceUpdate | None = None
    message_templates: dict[str, str] | None = None


class StorefrontAppearanceUpdate(BaseModel):
    display_name: str | None = Field(default=None, min_length=1, max_length=120)
    tagline: str | None = Field(default=None, max_length=160)
    shop_notice: str | None = Field(default=None, max_length=140)
    storefront_layout: Literal["list", "grid"] | None = None
    storefront_accent: Literal["teal", "terracotta", "forest", "indigo", "maroon"] | None = None
    banner_key: str | None = None
    logo_key: str | None = None


class InviteCreate(BaseModel):
    role: Literal["owner", "manager", "staff"]
    invitee_label: str | None = Field(default=None, max_length=80)
    restricted_email: EmailStr | None = None


class InviteCreated(BaseModel):
    invite_id: uuid.UUID
    role: str
    expires_at: datetime
    invite_url: str
    whatsapp_share_url: str
    raw_token: str


class MemberOut(BaseModel):
    user_id: uuid.UUID
    full_name: str
    email: str | None
    role: str
    is_active: bool
    joined_at: datetime
    deactivated_at: datetime | None


class InviteOut(BaseModel):
    id: uuid.UUID
    role: str
    invitee_label: str | None
    restricted_email: str | None
    status: str
    expires_at: datetime
    created_at: datetime


class TeamResponse(BaseModel):
    members: list[MemberOut]
    invites: list[InviteOut]
    active_seats: int
    max_active_seats: int


class MemberRoleUpdate(BaseModel):
    role: Literal["owner", "manager", "staff"]


class InvitePreview(BaseModel):
    merchant_display_name: str
    merchant_logo_key: str | None
    role: str
    expires_at: datetime | None
    requires_email_match: bool


class InviteAcceptResponse(BaseModel):
    merchant_id: uuid.UUID
    slug: str
    display_name: str
    role: str
    message: str


class MessageResponse(BaseModel):
    message: str


class UpiStepupRequest(BaseModel):
    """Fresh re-verification before a payout UPI change (password or TOTP)."""

    password: str | None = Field(default=None, max_length=128)
    totp_code: str | None = Field(default=None, max_length=20)


class UpiStepupResponse(BaseModel):
    stepup_token: str
    expires_in: int


class UpiStepupPasskeyOptionsResponse(BaseModel):
    challenge_id: uuid.UUID
    options: dict[str, Any]


class UpiStepupPasskeyVerifyRequest(BaseModel):
    challenge_id: uuid.UUID
    credential: dict[str, Any]


class UpiChangeRequest(BaseModel):
    upi_id: str = Field(min_length=3, max_length=120)
    upi_payee_name: str | None = Field(default=None, max_length=160)
    # Required only when an active UPI ID already exists (edits); first-time
    # setup needs no step-up.
    stepup_token: str | None = Field(default=None, max_length=4000)


class UpiChangeResponse(BaseModel):
    status: str  # "active" (first set) or "pending" (24h cooling-off)
    activates_at: datetime | None = None
    active_upi_masked: str | None = None
    pending_upi_masked: str | None = None


class UpiLockRequest(BaseModel):
    locked: bool
    # Required to unlock; locking never needs proof.
    stepup_token: str | None = Field(default=None, max_length=4000)


class UpiCancelTokenRequest(BaseModel):
    token: str = Field(min_length=10, max_length=200)


class SettingsResponse(BaseModel):
    merchant: dict[str, Any]
    storefront: dict[str, Any] | None
    finance: dict[str, Any] | None
    message_template_overrides: dict[str, str]
    entitlements: dict[str, Any]
    permissions: list[str]
    push_public_key: str | None = None
