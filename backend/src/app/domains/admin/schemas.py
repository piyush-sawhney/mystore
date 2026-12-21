from __future__ import annotations

import uuid
from datetime import datetime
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
        allowed = {
            "max_staff",
            "max_items",
            "max_images_per_item",
            "max_manual_orders_mo",
            "max_monthly_confirmed_orders",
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
        return value


class AdminManualPayment(BaseModel):
    amount_paise: int = Field(gt=0, le=50_000_000)
    plan_code: Literal["base_qtr_v1", "base_yr_v1"]
    billing_interval: Literal["quarterly", "yearly"]
    utr: str = Field(min_length=4, max_length=40)
    note: str | None = Field(default=None, max_length=240)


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
    orders_confirmed_total: int = 0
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
