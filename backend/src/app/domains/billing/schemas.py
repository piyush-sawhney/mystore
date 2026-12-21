from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field

PaymentPurpose = Literal["plan_upgrade", "plan_renewal", "extra_seat_topup"]


class CheckoutRequest(BaseModel):
    plan_code: Literal["base_qtr_v1", "base_yr_v1"]
    billing_interval: Literal["quarterly", "yearly"]
    payment_purpose: PaymentPurpose = "plan_upgrade"
    extra_seats_delta: int = Field(default=0, ge=0, le=22)
    storage_packs_delta: int = Field(default=0, ge=0, le=100)


class SeatScheduleRequest(BaseModel):
    extra_staff_seats: int = Field(ge=0, le=22)


class SeatTopupRequest(BaseModel):
    extra_seats_delta: int = Field(ge=1, le=22)


class ReferralCookieRequest(BaseModel):
    slug: str = Field(min_length=1, max_length=50)


class CheckoutVerifyRequest(BaseModel):
    razorpay_order_id: str = Field(min_length=3, max_length=64)
    razorpay_payment_id: str = Field(min_length=3, max_length=64)
    razorpay_signature: str = Field(min_length=16, max_length=256)


class AutopayVerifyRequest(BaseModel):
    razorpay_subscription_id: str = Field(min_length=3, max_length=64)
    razorpay_payment_id: str = Field(min_length=3, max_length=64)
    razorpay_signature: str = Field(min_length=16, max_length=256)


class CheckoutResponse(BaseModel):
    payment_id: uuid.UUID
    razorpay_order_id: str
    razorpay_key_id: str | None
    provider: str
    amount_paise: int
    currency: str = "INR"
    gross_amount_paise: int
    taxable_amount_paise: int
    gst_rate_bps: int
    cgst_paise: int
    sgst_paise: int
    igst_paise: int
    prefill: dict[str, Any]
    notes: dict[str, Any]


class PaymentOut(BaseModel):
    id: uuid.UUID
    payment_purpose: str
    target_plan_code: str
    target_interval: str
    status: str
    gross_amount_paise: int
    taxable_amount_paise: int
    cgst_paise: int
    sgst_paise: int
    igst_paise: int
    platform_invoice_number: str | None
    razorpay_order_id: str | None
    razorpay_payment_id: str | None
    payment_method: str | None
    period_granted_start: datetime | None
    period_granted_end: datetime | None
    captured_at: datetime | None
    created_at: datetime
