from __future__ import annotations

import uuid
from datetime import datetime
from decimal import Decimal
from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator

ItemType = Literal["physical", "service", "digital", "custom"]
PricingMode = Literal["fixed", "starting_from", "on_request"]
BillingCycle = Literal["one_time", "daily", "weekly", "monthly", "quarterly", "yearly"]
SchedulingMode = Literal["none", "preferred_time", "exact_slot", "fixed_schedule", "date_range"]
Visibility = Literal["public", "internal", "archived"]
FulfillmentMode = Literal["at_my_place", "at_your_place", "online_remote"]


class Highlight(BaseModel):
    label: str = Field(min_length=1, max_length=60)
    value: str = Field(min_length=1, max_length=120)


class VariantAxis(BaseModel):
    name: str = Field(min_length=1, max_length=40)
    values: list[str] = Field(min_length=1, max_length=20)

    @field_validator("values")
    @classmethod
    def _values(cls, values: list[str]) -> list[str]:
        cleaned = [value.strip() for value in values if value.strip()]
        if not cleaned:
            raise ValueError("axis needs at least one value")
        return cleaned


class MediaInput(BaseModel):
    media_key: str = Field(min_length=1, max_length=512)
    og_thumb_key: str | None = Field(default=None, max_length=512)
    alt_text: str | None = Field(default=None, max_length=160)
    sort_order: int = 0


class VariantInput(BaseModel):
    option1: str = Field(min_length=1, max_length=80)
    option2: str | None = Field(default=None, max_length=80)
    option3: str | None = Field(default=None, max_length=80)
    label: str | None = Field(default=None, max_length=260)
    price_paise: int | None = Field(default=None, ge=0)
    compare_at_price_paise: int | None = Field(default=None, ge=0)
    cost_price_paise: int | None = Field(default=None, ge=0)
    duration_mins: int | None = Field(default=None, gt=0)
    billing_cycle: BillingCycle | None = None
    tax_rate_bps: int | None = Field(default=None, ge=0, le=10000)
    stock_qty: int | None = None
    low_stock_threshold: int | None = Field(default=None, ge=0)
    is_out_of_stock: bool = False
    media_id: uuid.UUID | None = None
    is_active: bool = True
    sort_order: int = 0


class ItemCreate(BaseModel):
    slug: str | None = Field(default=None, max_length=120)
    category_id: uuid.UUID | None = None
    name: str = Field(min_length=1, max_length=140)
    description: str | None = None
    highlights: list[Highlight] = Field(default_factory=list, max_length=8)
    customer_note_prompt: str | None = Field(default=None, max_length=160)
    tags: list[str] = Field(default_factory=list, max_length=8)
    visibility: Visibility = "public"
    is_featured: bool = False
    sort_order: int = 0

    item_type: ItemType = "physical"
    pricing_mode: PricingMode = "fixed"
    billing_cycle: BillingCycle = "one_time"
    scheduling_mode: SchedulingMode = "none"

    base_price_paise: int | None = Field(default=None, ge=0)
    compare_at_price_paise: int | None = Field(default=None, ge=0)
    cost_price_paise: int | None = Field(default=None, ge=0)
    unit_label: str | None = Field(default=None, max_length=40)
    min_order_qty: Decimal = Field(default=Decimal("1"), gt=0)
    max_order_qty: Decimal | None = Field(default=None, gt=0)
    qty_step: Decimal = Field(default=Decimal("1"), gt=0)

    track_stock: bool = False
    stock_qty: int | None = None
    low_stock_threshold: int | None = Field(default=None, ge=0)
    is_out_of_stock: bool = False
    fulfillment_modes: list[FulfillmentMode] | None = None

    duration_mins: int | None = Field(default=None, gt=0)
    buffer_mins: int = Field(default=0, ge=0)
    max_bookings_per_slot: int = Field(default=1, ge=1)
    schedule_label: str | None = Field(default=None, max_length=160)
    max_capacity: int | None = Field(default=None, ge=1)
    custom_hours: dict[str, Any] | list[dict[str, Any]] | None = None
    lead_time_mins: int | None = Field(default=None, ge=0)
    max_advance_days: int | None = Field(default=None, ge=1)

    digital_delivery_type: Literal["external_link", "hosted_file"] | None = None
    digital_delivery_url: str | None = None
    digital_file_key: str | None = None
    digital_instructions: str | None = None

    tax_rate_bps: int | None = Field(default=None, ge=0, le=10000)
    hsn_sac_code: str | None = Field(default=None, max_length=16)
    is_tax_inclusive: bool = True

    variant_options: list[VariantAxis] = Field(default_factory=list, max_length=3)
    variants: list[VariantInput] = Field(default_factory=list, max_length=100)
    media: list[MediaInput] = Field(default_factory=list, max_length=10)
    modifier_group_ids: list[uuid.UUID] = Field(default_factory=list, max_length=20)

    @field_validator("tags")
    @classmethod
    def _tags(cls, tags: list[str]) -> list[str]:
        return [tag.strip().lower() for tag in tags if tag.strip()]


class ItemUpdate(BaseModel):
    category_id: uuid.UUID | None = None
    name: str | None = Field(default=None, min_length=1, max_length=140)
    description: str | None = None
    highlights: list[Highlight] | None = Field(default=None, max_length=8)
    customer_note_prompt: str | None = Field(default=None, max_length=160)
    tags: list[str] | None = Field(default=None, max_length=8)
    visibility: Visibility | None = None
    is_featured: bool | None = None
    sort_order: int | None = None
    item_type: ItemType | None = None
    pricing_mode: PricingMode | None = None
    billing_cycle: BillingCycle | None = None
    scheduling_mode: SchedulingMode | None = None
    base_price_paise: int | None = Field(default=None, ge=0)
    compare_at_price_paise: int | None = Field(default=None, ge=0)
    cost_price_paise: int | None = Field(default=None, ge=0)
    unit_label: str | None = Field(default=None, max_length=40)
    min_order_qty: Decimal | None = Field(default=None, gt=0)
    max_order_qty: Decimal | None = Field(default=None, gt=0)
    qty_step: Decimal | None = Field(default=None, gt=0)
    track_stock: bool | None = None
    stock_qty: int | None = None
    low_stock_threshold: int | None = Field(default=None, ge=0)
    is_out_of_stock: bool | None = None
    fulfillment_modes: list[FulfillmentMode] | None = None
    duration_mins: int | None = Field(default=None, gt=0)
    buffer_mins: int | None = Field(default=None, ge=0)
    max_bookings_per_slot: int | None = Field(default=None, ge=1)
    schedule_label: str | None = Field(default=None, max_length=160)
    max_capacity: int | None = Field(default=None, ge=1)
    custom_hours: dict[str, Any] | list[dict[str, Any]] | None = None
    lead_time_mins: int | None = Field(default=None, ge=0)
    max_advance_days: int | None = Field(default=None, ge=1)
    digital_delivery_type: Literal["external_link", "hosted_file"] | None = None
    digital_delivery_url: str | None = None
    digital_file_key: str | None = None
    digital_instructions: str | None = None
    tax_rate_bps: int | None = Field(default=None, ge=0, le=10000)
    hsn_sac_code: str | None = Field(default=None, max_length=16)
    is_tax_inclusive: bool | None = None
    # Nested collections: omitted = untouched, [] = clear, list = replace.
    variant_options: list[VariantAxis] | None = Field(default=None, max_length=3)
    variants: list[VariantInput] | None = Field(default=None, max_length=100)
    media: list[MediaInput] | None = Field(default=None, max_length=10)
    modifier_group_ids: list[uuid.UUID] | None = Field(default=None, max_length=20)

    @field_validator("tags")
    @classmethod
    def _tags(cls, tags: list[str] | None) -> list[str] | None:
        if tags is None:
            return None
        return [tag.strip().lower() for tag in tags if tag.strip()]


class CategoryCreate(BaseModel):
    parent_id: uuid.UUID | None = None
    name: str = Field(min_length=1, max_length=80)
    slug: str | None = Field(default=None, max_length=100)
    description: str | None = Field(default=None, max_length=160)
    sort_order: int = 0
    is_active: bool = True


class CategoryUpdate(BaseModel):
    parent_id: uuid.UUID | None = None
    name: str | None = Field(default=None, min_length=1, max_length=80)
    description: str | None = Field(default=None, max_length=160)
    sort_order: int | None = None
    is_active: bool | None = None


class VariantReplaceRequest(BaseModel):
    variants: list[VariantInput] = Field(max_length=100)


class MediaCreateRequest(BaseModel):
    media_key: str = Field(min_length=1, max_length=512)
    alt_text: str | None = Field(default=None, max_length=160)
    sort_order: int = 0


class StockAdjustRequest(BaseModel):
    delta_qty: int
    reason: Literal[
        "initial_stock", "restock", "manual_adjustment"
    ] = "manual_adjustment"
    variant_id: uuid.UUID | None = None
    note: str | None = Field(default=None, max_length=200)

    @field_validator("delta_qty")
    @classmethod
    def _nonzero(cls, value: int) -> int:
        if value == 0:
            raise ValueError("delta_qty must be non-zero")
        return value


class BlockedTimeCreate(BaseModel):
    starts_at: datetime
    ends_at: datetime
    reason: str | None = Field(default=None, max_length=160)

    @field_validator("ends_at")
    @classmethod
    def _window(cls, value: datetime, info: Any) -> datetime:
        starts = info.data.get("starts_at")
        if starts is not None and value <= starts:
            raise ValueError("ends_at must be after starts_at")
        return value


class PresignRequest(BaseModel):
    content_type: Literal["image/webp", "image/jpeg"] = "image/webp"
    content_length: int = Field(gt=0, le=200 * 1024)
    item_id: uuid.UUID | None = None


class ModifierOptionInput(BaseModel):
    label: str = Field(min_length=1, max_length=80)
    price_delta_paise: int = Field(default=0, ge=0)
    is_active: bool = True
    sort_order: int = 0


class ModifierGroupCreate(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    selection_type: Literal["single", "multiple"] = "multiple"
    is_required: bool = False
    min_select: int = Field(default=0, ge=0)
    max_select: int | None = Field(default=None, ge=0)
    options: list[ModifierOptionInput] = Field(default_factory=list, max_length=30)


class ModifierGroupUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=80)
    selection_type: Literal["single", "multiple"] | None = None
    is_required: bool | None = None
    min_select: int | None = Field(default=None, ge=0)
    max_select: int | None = Field(default=None, ge=0)
    is_active: bool | None = None
    # When present the group's option list is replaced wholesale.
    options: list[ModifierOptionInput] | None = Field(default=None, max_length=30)
