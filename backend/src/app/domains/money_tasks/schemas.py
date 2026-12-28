from __future__ import annotations

import uuid
from datetime import date, datetime
from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator, model_validator

from app.security import validate_gstin

EntryType = Literal["expense", "other_income"]
AccountingKind = Literal["operating", "inventory_purchase", "non_operating"]
PaymentMode = Literal["upi", "cash", "bank_transfer", "card", "other"]
RepeatCycle = Literal["none", "daily", "weekly", "monthly", "quarterly", "yearly"]
TaskPriority = Literal["normal", "high"]
TaskStatus = Literal["open", "completed", "canceled"]


class MoneyCategoryCreate(BaseModel):
    entry_type: EntryType
    name: str = Field(min_length=1, max_length=80)
    accounting_kind: AccountingKind = "operating"
    sort_order: int = 0
    is_active: bool = True

    @field_validator("name")
    @classmethod
    def _name(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("name is required")
        return cleaned

    @model_validator(mode="after")
    def _income_not_inventory(self) -> MoneyCategoryCreate:
        if self.entry_type == "other_income" and self.accounting_kind == "inventory_purchase":
            raise ValueError("other income cannot be an inventory purchase")
        return self


class MoneyCategoryUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=80)
    accounting_kind: AccountingKind | None = None
    sort_order: int | None = None
    is_active: bool | None = None


class MoneyEntryCreate(BaseModel):
    entry_type: EntryType
    category_id: uuid.UUID | None = None
    amount_paise: int = Field(gt=0)
    payment_mode: PaymentMode
    party_name: str | None = Field(default=None, max_length=120)
    bill_ref: str | None = Field(default=None, max_length=80)
    party_gstin: str | None = None
    gst_amount_paise: int | None = Field(default=None, ge=0)
    occurred_at: datetime | None = None
    note: str | None = Field(default=None, max_length=300)
    order_id: uuid.UUID | None = None
    customer_id: uuid.UUID | None = None

    @field_validator("party_gstin")
    @classmethod
    def _gstin(cls, value: str | None) -> str | None:
        return validate_gstin(value) if value else None

    @model_validator(mode="after")
    def _gst_le_amount(self) -> MoneyEntryCreate:
        if self.gst_amount_paise is not None and self.gst_amount_paise > self.amount_paise:
            raise ValueError("gst_amount_paise cannot exceed amount_paise")
        return self

    @model_validator(mode="after")
    def _links_are_expenses_only(self) -> MoneyEntryCreate:
        if self.entry_type != "expense" and (
            self.order_id is not None or self.customer_id is not None
        ):
            raise ValueError("only expenses can be linked to an order or customer")
        return self


class MoneyEntryVoid(BaseModel):
    reason: str = Field(min_length=1, max_length=160)


class TaskCreate(BaseModel):
    title: str = Field(min_length=1, max_length=180)
    notes: str | None = None
    priority: TaskPriority = "normal"
    due_date: date | None = None
    remind_at: datetime | None = None
    repeat_cycle: RepeatCycle = "none"
    customer_id: uuid.UUID | None = None
    order_id: uuid.UUID | None = None
    assigned_to_user_id: uuid.UUID | None = None

    @field_validator("title")
    @classmethod
    def _title(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("title is required")
        return cleaned

    @model_validator(mode="after")
    def _repeat_needs_due(self) -> TaskCreate:
        if self.repeat_cycle != "none" and self.due_date is None:
            raise ValueError("due_date is required for a repeating task")
        return self


class TaskUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=180)
    notes: str | None = None
    priority: TaskPriority | None = None
    due_date: date | None = None
    remind_at: datetime | None = None
    repeat_cycle: RepeatCycle | None = None
    customer_id: uuid.UUID | None = None
    order_id: uuid.UUID | None = None
    assigned_to_user_id: uuid.UUID | None = None


class TaskSnooze(BaseModel):
    due_date: date
    remind_at: datetime | None = None


class TaskCancel(BaseModel):
    reason: str | None = Field(default=None, max_length=160)


class MoneyEntryOut(BaseModel):
    id: uuid.UUID
    entry_type: str
    category_id: uuid.UUID | None
    amount_paise: int
    payment_mode: str
    party_name: str | None
    bill_ref: str | None
    party_gstin: str | None
    gst_amount_paise: int | None
    occurred_at: datetime
    note: str | None
    status: str
    voided_at: datetime | None
    void_reason: str | None
    created_at: datetime
    updated_at: datetime
    category_name: str | None = None
    accounting_kind: str | None = None
    order_id: uuid.UUID | None = None
    order_number: str | None = None
    order_status: str | None = None
    customer_id: uuid.UUID | None = None
    customer_name: str | None = None


class MoneyListResponse(BaseModel):
    items: list[dict[str, Any]]
    total: int
    limit: int
    offset: int


class TaskOut(BaseModel):
    id: uuid.UUID
    title: str
    notes: str | None
    status: str
    priority: str
    due_date: date | None
    remind_at: datetime | None
    reminder_sent_at: datetime | None
    repeat_cycle: str
    repeat_series_id: uuid.UUID | None
    customer_id: uuid.UUID | None
    order_id: uuid.UUID | None
    assigned_to_user_id: uuid.UUID | None
    completed_at: datetime | None
    created_at: datetime
    updated_at: datetime
