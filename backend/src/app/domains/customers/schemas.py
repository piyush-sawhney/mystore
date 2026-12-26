from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, EmailStr, Field, field_validator

from app.security import normalize_phone, validate_gstin, validate_state_code

LedgerKind = Literal[
    "you_gave",
    "you_got",
    "waiver",
    "refund",
    "opening_balance",
    "manual_credit",
]

PaymentMode = Literal["upi", "cash", "bank_transfer", "card", "other"]


def _normalize_tags(tags: list[str] | None) -> list[str] | None:
    if tags is None:
        return None
    cleaned: list[str] = []
    for tag in tags:
        lowered = tag.strip().lower()
        if lowered and lowered not in cleaned:
            cleaned.append(lowered)
    if len(cleaned) > 8:
        raise ValueError("at most 8 tags")
    return cleaned


class CustomerCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    phone: str | None = None
    email: EmailStr | None = None
    address: str | None = None
    address_line1: str | None = Field(default=None, max_length=160)
    address_line2: str | None = Field(default=None, max_length=160)
    locality: str | None = Field(default=None, max_length=120)
    city: str | None = Field(default=None, max_length=120)
    state: str | None = Field(default=None, max_length=120)
    country: str | None = Field(default="India", max_length=80)
    pincode: str | None = Field(default=None, max_length=12)
    notes: str | None = None
    tags: list[str] = Field(default_factory=list)
    company_name: str | None = Field(default=None, max_length=160)
    legal_name: str | None = Field(default=None, max_length=160)
    gstin: str | None = None
    state_code: str | None = None
    lifecycle_status: Literal["lead", "active", "archived"] = "active"

    @field_validator("phone")
    @classmethod
    def _phone(cls, value: str | None) -> str | None:
        return normalize_phone(value) if value else None

    @field_validator("email")
    @classmethod
    def _email(cls, value: EmailStr | None) -> str | None:
        return str(value).strip().lower() if value else None

    @field_validator("gstin")
    @classmethod
    def _gstin(cls, value: str | None) -> str | None:
        return validate_gstin(value) if value else None

    @field_validator("state_code")
    @classmethod
    def _state(cls, value: str | None) -> str | None:
        return validate_state_code(value) if value else None

    @field_validator("tags")
    @classmethod
    def _tags(cls, value: list[str]) -> list[str]:
        return _normalize_tags(value) or []


class BulkCustomerCreate(BaseModel):
    customers: list[CustomerCreate] = Field(min_length=1, max_length=200)


class BulkSkipped(BaseModel):
    name: str
    phone: str | None = None
    reason: str


class CustomerUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    phone: str | None = None
    email: EmailStr | None = None
    address: str | None = None
    address_line1: str | None = Field(default=None, max_length=160)
    address_line2: str | None = Field(default=None, max_length=160)
    locality: str | None = Field(default=None, max_length=120)
    city: str | None = Field(default=None, max_length=120)
    state: str | None = Field(default=None, max_length=120)
    country: str | None = Field(default=None, max_length=80)
    pincode: str | None = Field(default=None, max_length=12)
    notes: str | None = None
    tags: list[str] | None = Field(default=None, max_length=8)
    company_name: str | None = Field(default=None, max_length=160)
    legal_name: str | None = Field(default=None, max_length=160)
    gstin: str | None = None
    state_code: str | None = None
    lifecycle_status: Literal["lead", "active", "archived"] | None = None

    @field_validator("phone")
    @classmethod
    def _phone(cls, value: str | None) -> str | None:
        return normalize_phone(value) if value else None

    @field_validator("email")
    @classmethod
    def _email(cls, value: EmailStr | None) -> str | None:
        return str(value).strip().lower() if value else None

    @field_validator("gstin")
    @classmethod
    def _gstin(cls, value: str | None) -> str | None:
        return validate_gstin(value) if value else None

    @field_validator("state_code")
    @classmethod
    def _state(cls, value: str | None) -> str | None:
        return validate_state_code(value) if value else None

    @field_validator("tags")
    @classmethod
    def _tags(cls, value: list[str] | None) -> list[str] | None:
        return _normalize_tags(value)


class CustomerOut(BaseModel):
    id: uuid.UUID
    name: str
    phone: str | None
    email: str | None
    address: str | None
    address_line1: str | None
    address_line2: str | None
    locality: str | None
    city: str | None
    state: str | None
    country: str | None
    pincode: str | None
    notes: str | None
    tags: list[str]
    lifecycle_status: str
    company_name: str | None
    legal_name: str | None
    gstin: str | None
    state_code: str | None
    balance_paise: int
    last_activity_at: datetime
    is_blocked: bool
    blocked_reason: str | None = None
    blocked_at: datetime | None = None
    merged_into_customer_id: uuid.UUID | None
    created_at: datetime
    updated_at: datetime


class BulkCustomerCreateResponse(BaseModel):
    created: list[CustomerOut]
    skipped: list[BulkSkipped]


class CustomerListResponse(BaseModel):
    items: list[CustomerOut]
    total: int
    limit: int
    offset: int
    summary: dict[str, Any]


class LedgerPostRequest(BaseModel):
    kind: LedgerKind
    amount_paise: int = Field(gt=0)
    direction: Literal["debit", "credit"] | None = None
    payment_mode: PaymentMode | None = None
    payment_reference: str | None = Field(default=None, max_length=120)
    reference_order_id: uuid.UUID | None = None
    occurred_at: datetime | None = None
    note: str | None = Field(default=None, max_length=240)

    @field_validator("payment_mode")
    @classmethod
    def _mode(cls, value: str | None) -> str | None:
        return value


class LedgerEntryOut(BaseModel):
    id: uuid.UUID
    customer_id: uuid.UUID
    entry_type: str
    signed_amount_paise: int
    balance_after_paise: int
    payment_mode: str | None
    payment_reference: str | None
    reference_order_id: uuid.UUID | None
    reversal_of_entry_id: uuid.UUID | None
    voided_by_entry_id: uuid.UUID | None
    merge_counterpart_entry_id: uuid.UUID | None
    occurred_at: datetime
    note: str | None
    created_by: uuid.UUID | None
    created_at: datetime


class LedgerStatementResponse(BaseModel):
    customer: CustomerOut
    entries: list[LedgerEntryOut]
    total: int
    limit: int
    offset: int


class VoidRequest(BaseModel):
    note: str = Field(min_length=1, max_length=240)


class MergeRequest(BaseModel):
    source_customer_id: uuid.UUID
    target_customer_id: uuid.UUID
    override_blocked: bool = False


class MergeResponse(BaseModel):
    target_customer_id: uuid.UUID
    merged_entries: int
    source_balance_paise: int
    message: str


class BlockRequest(BaseModel):
    reason: str | None = Field(default=None, max_length=160)
    blocked: bool = True


class KhataSummary(BaseModel):
    total_receivable_paise: int
    total_advances_held_paise: int
    customers_with_dues_count: int
    customers_with_advances_count: int
    customers_count: int


class ReminderResponse(BaseModel):
    customer_id: uuid.UUID
    whatsapp_url: str
    upi_link: str | None
    message: str


class CustomerOrderOut(BaseModel):
    id: uuid.UUID
    order_number: str
    order_status: str
    payment_status: str
    grand_total_paise: int
    paid_paise: int
    balance_due_paise: int
    created_at: datetime


class CustomerOrderStats(BaseModel):
    order_count: int
    total_value_paise: int
    paid_paise: int
    last_order_at: datetime | None


class CustomerOrdersResponse(BaseModel):
    items: list[CustomerOrderOut]
    total: int
    stats: CustomerOrderStats
