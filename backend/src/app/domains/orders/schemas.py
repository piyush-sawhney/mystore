from __future__ import annotations

import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator

FulfillmentMode = Literal["at_my_place", "at_your_place", "online_remote"]
DiscountType = Literal["none", "flat", "percent"]
PaymentMode = Literal["upi", "cash", "bank_transfer", "card", "other"]
TimingMode = Literal["none", "date_window", "exact_slot"]
PreferredWindow = Literal["morning", "afternoon", "evening", "anytime"]


class OrderActivityResponse(BaseModel):
    latest_storefront_order_id: uuid.UUID | None


class ModifierSelection(BaseModel):
    option_id: uuid.UUID | None = None
    group_name: str | None = Field(default=None, max_length=80)
    option_label: str | None = Field(default=None, max_length=80)
    price_delta_paise: int = Field(default=0, ge=0)


class LineInput(BaseModel):
    catalog_item_id: uuid.UUID | None = None
    variant_id: uuid.UUID | None = None
    name: str | None = Field(default=None, max_length=160)
    item_type: Literal["physical", "service", "digital", "custom"] = "physical"
    qty: Decimal = Field(gt=0)
    unit_price_paise: int | None = Field(default=None, ge=0)
    line_discount_paise: int = Field(default=0, ge=0)
    selected_modifiers: list[ModifierSelection] = Field(default_factory=list, max_length=20)
    customer_note: str | None = Field(default=None, max_length=300)
    timing_mode: TimingMode = "none"
    preferred_label: str | None = Field(default=None, max_length=160)
    preferred_date: date | None = None
    preferred_window: PreferredWindow | None = None
    starts_at: datetime | None = None
    ends_at: datetime | None = None
    schedule_label: str | None = Field(default=None, max_length=160)
    # Only used for custom lines (catalog lines re-resolve tax from the item).
    tax_rate_bps: int | None = Field(default=None, ge=0, le=10000)
    hsn_sac_code: str | None = Field(default=None, max_length=16)

    @field_validator("ends_at")
    @classmethod
    def _window(cls, value: datetime | None, info: Any) -> datetime | None:
        starts = info.data.get("starts_at")
        if value is not None and starts is not None and value <= starts:
            raise ValueError("ends_at must be after starts_at")
        return value


class ExtraChargeInput(BaseModel):
    label: str = Field(min_length=1, max_length=80)
    charge_type: Literal[
        "delivery", "packaging", "service_fee", "security_deposit", "custom", "other"
    ] = "other"
    amount_paise: int = Field(ge=0)
    is_taxable: bool = True
    tax_rate_bps: int = Field(default=0, ge=0, le=10000)
    is_tax_inclusive: bool = True
    hsn_sac_code: str | None = Field(default=None, max_length=16)

    @field_validator("is_taxable")
    @classmethod
    def _deposit_not_taxable(cls, value: bool, info: Any) -> bool:
        if info.data.get("charge_type") == "security_deposit":
            return False
        return value


class OrderCreate(BaseModel):
    customer_id: uuid.UUID | None = None
    buyer_name: str | None = Field(default=None, max_length=120)
    buyer_phone: str | None = None
    buyer_address: str | None = None
    buyer_company_name: str | None = Field(default=None, max_length=160)
    buyer_legal_name: str | None = Field(default=None, max_length=160)
    buyer_gstin: str | None = None
    buyer_state_code: str | None = None
    fulfillment_mode: FulfillmentMode | None = None
    fulfillment_date: date | None = None
    discount_type: DiscountType = "none"
    discount_value: int = Field(default=0, ge=0)
    discount_label: str | None = Field(default=None, max_length=80)
    round_off_paise: int | None = Field(default=None, ge=-9999, le=9999)
    extra_charges: list[ExtraChargeInput] = Field(default_factory=list, max_length=10)
    lines: list[LineInput] = Field(min_length=1, max_length=100)
    customer_note: str | None = Field(default=None, max_length=500)
    accepted: bool = True

    @field_validator("discount_value")
    @classmethod
    def _percent_cap(cls, value: int, info: Any) -> int:
        # `percent` discounts are basis points (0..10000); `flat` is paise.
        if info.data.get("discount_type") == "percent" and value > 10000:
            raise ValueError("percent discount_value is in basis points (max 10000)")
        return value

    @field_validator("buyer_phone")
    @classmethod
    def _phone(cls, value: str | None) -> str | None:
        from app.security import normalize_phone

        return normalize_phone(value) if value else None

    @field_validator("buyer_gstin")
    @classmethod
    def _gstin(cls, value: str | None) -> str | None:
        from app.security import validate_gstin

        return validate_gstin(value) if value else None

    @field_validator("buyer_state_code")
    @classmethod
    def _state(cls, value: str | None) -> str | None:
        from app.security import validate_state_code

        return validate_state_code(value) if value else None


class OrderUpdate(BaseModel):
    buyer_name: str | None = Field(default=None, max_length=120)
    buyer_phone: str | None = None

    @field_validator("buyer_phone")
    @classmethod
    def _phone(cls, value: str | None) -> str | None:
        from app.security import normalize_phone

        return normalize_phone(value) if value else None
    buyer_address: str | None = None
    buyer_company_name: str | None = Field(default=None, max_length=160)
    buyer_legal_name: str | None = Field(default=None, max_length=160)
    buyer_gstin: str | None = None
    buyer_state_code: str | None = None
    fulfillment_mode: FulfillmentMode | None = None
    fulfillment_date: date | None = None
    discount_type: DiscountType | None = None
    discount_value: int | None = Field(default=None, ge=0)
    discount_label: str | None = Field(default=None, max_length=80)
    round_off_paise: int | None = Field(default=None, ge=-9999, le=9999)
    extra_charges: list[ExtraChargeInput] | None = Field(default=None, max_length=10)
    lines: list[LineInput] | None = Field(default=None, max_length=100)
    customer_note: str | None = Field(default=None, max_length=500)

    @field_validator("discount_value")
    @classmethod
    def _percent_cap(cls, value: int | None, info: Any) -> int | None:
        if (
            value is not None
            and info.data.get("discount_type") == "percent"
            and value > 10000
        ):
            raise ValueError("percent discount_value is in basis points (max 10000)")
        return value


class OrderPreviewIssue(BaseModel):
    code: str
    title: str
    message: str
    line_index: int | None = None


class OrderPreviewResponse(BaseModel):
    totals: dict[str, Any] | None = None
    has_unfinalized_pricing: bool = False
    issues: list[OrderPreviewIssue] = Field(default_factory=list)
    gst_enabled: bool = False
    accepted: bool = True
    lines: list[dict[str, Any]] = Field(default_factory=list)


class PaymentCreate(BaseModel):
    direction: Literal["inflow", "refund"] = "inflow"
    amount_paise: int = Field(gt=0)
    payment_mode: PaymentMode
    utr_reference: str | None = Field(default=None, max_length=120)
    occurred_at: datetime | None = None
    note: str | None = Field(default=None, max_length=240)
    verified: bool = True


class PaymentUpdate(BaseModel):
    amount_paise: int | None = Field(default=None, gt=0)
    payment_mode: PaymentMode | None = None
    utr_reference: str | None = Field(default=None, max_length=120)
    occurred_at: datetime | None = None
    note: str | None = Field(default=None, max_length=240)


class PaymentVerify(BaseModel):
    utr_reference: str | None = Field(default=None, max_length=120)
    note: str | None = Field(default=None, max_length=240)


class PaymentReject(BaseModel):
    reason: str = Field(min_length=1, max_length=160)


class PaymentVoid(BaseModel):
    reason: str = Field(min_length=1, max_length=240)


class FinalizedItemPrice(BaseModel):
    order_item_id: uuid.UUID
    unit_price_paise: int = Field(ge=0)


class OrderActionRequest(BaseModel):
    reason: str | None = Field(default=None, max_length=200)
    finalized_item_prices: list[FinalizedItemPrice] = Field(
        default_factory=list, max_length=100
    )
    cancel_invoice: bool | None = None


class FinalizeInvoiceRequest(BaseModel):
    is_gst_invoice: bool = False


class BillToKhataRequest(BaseModel):
    amount_paise: int | None = Field(default=None, gt=0)
    note: str | None = Field(default=None, max_length=240)


class PublicLineInput(BaseModel):
    item_id: uuid.UUID
    variant_id: uuid.UUID | None = None
    qty: Decimal = Field(gt=0)
    selected_modifier_option_ids: list[uuid.UUID] = Field(default_factory=list, max_length=20)
    customer_note: str | None = Field(default=None, max_length=300)
    timing_mode: TimingMode = "none"
    preferred_label: str | None = Field(default=None, max_length=160)
    preferred_date: date | None = None
    preferred_window: PreferredWindow | None = None
    starts_at: datetime | None = None
    ends_at: datetime | None = None


class PublicOrderCreate(BaseModel):
    buyer_name: str = Field(min_length=1, max_length=120)
    buyer_phone: str = Field(min_length=6, max_length=20)
    buyer_address: str | None = None
    fulfillment_mode: FulfillmentMode | None = None
    customer_note: str | None = Field(default=None, max_length=500)
    lines: list[PublicLineInput] = Field(min_length=1, max_length=50)

    @field_validator("buyer_phone")
    @classmethod
    def _phone(cls, value: str) -> str:
        from app.security import normalize_phone

        return normalize_phone(value)


class PublicClaimCreate(BaseModel):
    amount_paise: int = Field(gt=0)
    payment_mode: Literal["upi", "cash", "bank_transfer", "card", "other"] = "upi"
    utr_reference: str | None = Field(default=None, max_length=120)
    note: str | None = Field(default=None, max_length=240)


# ---------------------------------------------------------------------------
# Recurring plans.
# ---------------------------------------------------------------------------
class RecurringPlanCreate(BaseModel):
    customer_id: uuid.UUID
    catalog_item_id: uuid.UUID | None = None
    variant_id: uuid.UUID | None = None
    origin_order_id: uuid.UUID | None = None
    title: str = Field(min_length=1, max_length=160)
    schedule_label: str | None = Field(default=None, max_length=160)
    recurring_interval: Literal["daily", "weekly", "monthly", "quarterly", "yearly"]
    qty: Decimal = Field(default=Decimal("1"), gt=0)
    unit_price_paise: int | None = Field(default=None, ge=0)
    tax_rate_bps: int = Field(default=0, ge=0, le=10000)
    hsn_sac_code: str | None = Field(default=None, max_length=16)
    is_tax_inclusive: bool = True
    next_due_date: datetime | None = None
    note: str | None = Field(default=None, max_length=240)


class RecurringPlanUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=160)
    schedule_label: str | None = Field(default=None, max_length=160)
    qty: Decimal | None = Field(default=None, gt=0)
    unit_price_paise: int | None = Field(default=None, ge=0)
    next_due_date: datetime | None = None
    status: Literal["active", "paused", "ended"] | None = None
    note: str | None = Field(default=None, max_length=240)
