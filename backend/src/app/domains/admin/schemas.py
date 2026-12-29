from __future__ import annotations

import uuid
from datetime import date, datetime
from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator, model_validator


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

    @model_validator(mode="after")
    def _suspension_reason(self) -> AdminSetStatus:
        if self.status == "suspended":
            reason = (self.reason or "").strip()
            if len(reason) < 3:
                raise ValueError("suspending a shop needs a reason of at least 3 characters")
            self.reason = reason
        elif self.reason is not None:
            self.reason = self.reason.strip() or None
        return self


class AdminSetControl(BaseModel):
    enabled: bool
    reason: str = Field(min_length=3, max_length=240)

    @field_validator("reason")
    @classmethod
    def _trim_reason(cls, value: str) -> str:
        trimmed = value.strip()
        if len(trimmed) < 3:
            raise ValueError("reason must be at least 3 characters")
        return trimmed


class AdminBlockItem(BaseModel):
    reason_code: Literal[
        "prescription_drugs",
        "narcotics",
        "weapons",
        "sexual_content",
        "vulgarity",
        "counterfeit_or_fraud",
        "wildlife",
        "other",
    ]
    merchant_message: str = Field(min_length=3, max_length=240)
    internal_note: str | None = Field(default=None, max_length=2000)


class AdminUnblockItem(BaseModel):
    reason: str = Field(min_length=3, max_length=240)

    @field_validator("reason")
    @classmethod
    def _trim_reason(cls, value: str) -> str:
        trimmed = value.strip()
        if len(trimmed) < 3:
            raise ValueError("reason must be at least 3 characters")
        return trimmed


class AdminChangePlan(BaseModel):
    """Direct plan override. Does not create an invoice - that is manual payment."""

    plan_code: Literal["trial_90_plus_90", "micro_free", "base_qtr_v1", "base_yr_v1"]
    period_end: datetime | None = None
    days: int | None = Field(default=None, ge=1, le=3650)
    reason: str = Field(min_length=3, max_length=240)

    @field_validator("reason")
    @classmethod
    def _trim_reason(cls, value: str) -> str:
        trimmed = value.strip()
        if len(trimmed) < 3:
            raise ValueError("reason must be at least 3 characters")
        return trimmed

    @model_validator(mode="after")
    def _period_rules(self) -> AdminChangePlan:
        if self.period_end is not None and self.days is not None:
            raise ValueError("give either period_end or days, not both")
        if (
            self.plan_code in ("base_qtr_v1", "base_yr_v1")
            and self.period_end is None
            and self.days is None
        ):
            raise ValueError("a paid plan needs period_end or days")
        return self


class AdminResetOverrides(BaseModel):
    reason: str = Field(min_length=3, max_length=240)

    @field_validator("reason")
    @classmethod
    def _trim_reason(cls, value: str) -> str:
        trimmed = value.strip()
        if len(trimmed) < 3:
            raise ValueError("reason must be at least 3 characters")
        return trimmed


class AdminAdjustCredit(BaseModel):
    delta_paise: int = Field(ge=-5_000_000, le=5_000_000)
    note: str = Field(min_length=3, max_length=240)

    @field_validator("delta_paise")
    @classmethod
    def _non_zero(cls, value: int) -> int:
        if value == 0:
            raise ValueError("delta_paise must not be 0")
        return value

    @field_validator("note")
    @classmethod
    def _trim_note(cls, value: str) -> str:
        trimmed = value.strip()
        if len(trimmed) < 3:
            raise ValueError("note must be at least 3 characters")
        return trimmed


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
    mrr_paise: int
    renewals_ending_7d: int
    near_cap_shops: int
    dormant_shops: int
    shops_new_7d: int
    shops_new_90d: int
    trials_ending_24h: int
    trials_ending_30d: int
    comped_shops: int
    overridden_shops: int
    active_shops_7d: int
    active_shops_30d: int
    storage_used_bytes_total: int
    snapshot_last_updated_at: datetime | None = None
    stale_snapshot_shops: int
    arr_paise: int
    revenue_this_month_paise: int
    manual_revenue_30d_paise: int
    online_revenue_30d_paise: int
    refunded_amount_paise: int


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
    quarterly_accepted_orders: int = 0
    revenue_collected_paise: int = 0
    gmv_paise_total: int = 0
    active_items: int = 0
    manual_orders_this_month: int = 0
    khata_debits_this_month: int = 0
    last_order_at: datetime | None = None
    extra_staff_seats: int = 0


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


class AdminSecurityPosture(BaseModel):
    app_env: str
    admin_host_configured: bool
    admin_host: str | None = None
    network_allowlist_configured: bool
    network_allowlist_count: int
    admin_rate_limit_per_minute: int
    auth_rate_limit_enabled: bool
    mfa_secret_key_configured: bool


class AdminAccount(BaseModel):
    id: uuid.UUID
    email: str | None = None
    status: str
    mfa_enabled: bool
    created_at: datetime
    last_admin_action_at: datetime | None = None
    is_you: bool = False


class AdminAuthCounts(BaseModel):
    logins: int
    login_failures: int
    mfa_verifies: int
    mfa_failures: int
    registrations: int
    password_resets: int
    passkey_events: int
    session_revocations: int
    rate_limited: int
    admin_access_denied: int


class AdminAuthMetrics(BaseModel):
    last_24h: AdminAuthCounts
    last_7d: AdminAuthCounts
    last_30d: AdminAuthCounts


class AdminTopIp(BaseModel):
    ip_address: str | None = None
    failures: int


class AdminAuthEvent(BaseModel):
    id: uuid.UUID
    event: str
    ip_address: str | None = None
    user_agent: str | None = None
    email_hash_prefix: str | None = None
    metadata: dict[str, Any] = Field(default_factory=dict)
    created_at: datetime


class AdminSecurityOverview(BaseModel):
    posture: AdminSecurityPosture
    admins: list[AdminAccount]
    metrics: AdminAuthMetrics
    top_failed_ips: list[AdminTopIp]
    recent_events: list[AdminAuthEvent]
    failed_logins_last_hour: int
    burst_warning: bool


class AdminAuthEventList(BaseModel):
    items: list[AdminAuthEvent]
    total: int
    limit: int
    offset: int
