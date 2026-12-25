from __future__ import annotations

import uuid
from datetime import date, datetime
from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator


class AdminMerchantUpdate(BaseModel):
    comp_until: datetime | None = None
    comp_plan_code: str | None = Field(default=None, pattern="^(base_qtr_v1|base_yr_v1)$")
    plan_limits: dict[str, Any] | None = None
    override_notes: str | None = Field(default=None, max_length=2000)

    @field_validator("plan_limits")
    @classmethod
    def _known_limits(cls, value: dict[str, Any] | None) -> dict[str, Any] | None:
        if value is None:
            return None
        # entitlements.py forces every product feature on after overrides, so
        # accepting these would silently do nothing.
        forced = {
            "gst_invoicing",
            "cost_price",
            "message_templates_edit",
            "recurring_bills",
            "money_tasks",
        }
        blocked = set(value) & forced
        if blocked:
            raise ValueError(
                "these features are included on every plan and cannot be overridden: "
                + ", ".join(sorted(blocked))
            )
        allowed = {
            "max_staff",
            "max_items",
            "max_images_per_item",
            "max_manual_orders_mo",
            "max_quarterly_accepted_orders",
            "max_khata_debits_mo",
            "history_window_days",
            "r2_storage_mb",
            "gst_invoicing",
            "cost_price",
            "message_templates_edit",
            "recurring_bills",
            "money_tasks",
        }
        unknown = set(value) - allowed
        if unknown:
            raise ValueError(f"unknown limit keys: {', '.join(sorted(unknown))}")
        integer_limits = {
            "max_staff",
            "max_items",
            "max_images_per_item",
            "max_manual_orders_mo",
            "max_quarterly_accepted_orders",
            "max_khata_debits_mo",
            "history_window_days",
            "r2_storage_mb",
        }
        for key in integer_limits & set(value):
            limit = value[key]
            if isinstance(limit, bool) or not isinstance(limit, int) or limit < 0:
                raise ValueError(f"{key} must be a non-negative whole number")
        return value


class AdminManualPayment(BaseModel):
    amount_paise: int = Field(gt=0, le=50_000_000)
    plan_code: Literal["base_qtr_v1", "base_yr_v1"]
    billing_interval: Literal["quarterly", "yearly"]
    utr: str = Field(min_length=4, max_length=40)
    note: str | None = Field(default=None, max_length=240)


class AdminExtendSubscription(BaseModel):
    days: int = Field(ge=1, le=3650)


class AdminSetSeats(BaseModel):
    seats: int = Field(ge=0, le=22)


class AdminSetStorage(BaseModel):
    packs: int = Field(ge=0, le=100)


class AdminSetStatus(BaseModel):
    status: Literal["active", "suspended"]
    reason: str | None = Field(default=None, max_length=240)


class AdminPlatformStats(BaseModel):
    shops_total: int
    shops_active: int
    shops_suspended: int
    shops_new_30d: int
    trial_shops: int
    micro_shops: int
    base_qtr_shops: int
    base_yr_shops: int
    paying_shops: int
    trialing_shops: int
    grace_period_shops: int
    trials_ending_7d: int
    orders_total: int
    gmv_total_paise: int
    active_items: int
    revenue_30d_paise: int
    revenue_total_paise: int


class AdminDailyPoint(BaseModel):
    day: date
    new_shops: int
    revenue_paise: int
    orders: int


class AdminMerchantSummary(BaseModel):
    id: uuid.UUID
    slug: str
    display_name: str
    status: str
    currency: str
    timezone: str
    created_at: datetime
    updated_at: datetime
    plan_code: str | None = None
    billing_interval: str | None = None
    subscription_status: str | None = None
    trial_ends_at: datetime | None = None
    current_period_end: datetime | None = None
    comp_until: datetime | None = None
    comp_plan_code: str | None = None
    orders_accepted_total: int = 0
    gmv_paise_total: int = 0
    active_items: int = 0
    manual_orders_this_month: int = 0
    khata_debits_this_month: int = 0
    last_order_at: datetime | None = None


class AdminMerchantList(BaseModel):
    items: list[dict[str, Any]]
    total: int
    limit: int
    offset: int


class AdminAuditList(BaseModel):
    items: list[dict[str, Any]]
    total: int
    limit: int
    offset: int
