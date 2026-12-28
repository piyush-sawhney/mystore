"""Strict-enough response contracts (Pydantic v2).

Models ignore unknown fields so additive API changes never break the suite,
while required fields catch removals/renames and type drift.
"""

from __future__ import annotations

from datetime import date, datetime
from typing import Any

import httpx
from pydantic import BaseModel, ConfigDict, ValidationError


class ApiModel(BaseModel):
    model_config = ConfigDict(extra="ignore")


def parse[T: BaseModel](model: type[T], response: httpx.Response) -> T:
    try:
        payload = response.json()
    except ValueError as exc:
        raise AssertionError(
            f"Expected JSON from {response.request.method} {response.request.url}, "
            f"got {response.text[:500]!r}"
        ) from exc
    try:
        return model.model_validate(payload)
    except ValidationError as exc:
        raise AssertionError(
            f"Response does not match {model.__name__}: {exc}\nbody: {payload}"
        ) from exc


class ProblemDetails(ApiModel):
    type: str
    title: str
    status: int
    detail: str
    code: str
    instance: str | None = None


class UserOut(ApiModel):
    id: str
    full_name: str
    email: str | None = None
    is_platform_admin: bool = False


class TokenResponse(ApiModel):
    access_token: str
    token_type: str
    expires_in: int
    user: UserOut


class MembershipOut(ApiModel):
    merchant_id: str
    slug: str
    display_name: str
    role: str
    status: str


class MeResponse(ApiModel):
    user: UserOut
    memberships: list[MembershipOut]


class MerchantOnboarding(ApiModel):
    merchant_id: str
    slug: str
    display_name: str
    role: str
    storefront: dict[str, Any]
    entitlements: dict[str, Any]


class InvitePreview(ApiModel):
    merchant_display_name: str
    role: str
    requires_email_match: bool
    expires_at: datetime | None = None


class InviteCreated(ApiModel):
    invite_id: str
    role: str
    raw_token: str
    invite_url: str
    whatsapp_share_url: str


class InviteAccept(ApiModel):
    merchant_id: str
    slug: str
    display_name: str
    role: str
    message: str


class MemberOut(ApiModel):
    user_id: str
    role: str
    is_active: bool


class TeamResponse(ApiModel):
    members: list[MemberOut]
    invites: list[dict[str, Any]]
    active_seats: int
    max_active_seats: int


class CustomerOut(ApiModel):
    id: str
    name: str
    phone: str | None = None
    balance_paise: int = 0
    is_blocked: bool = False
    tags: list[str] = []
    lifecycle_status: str = "active"


class CustomerList(ApiModel):
    items: list[CustomerOut]
    total: int
    summary: dict[str, Any] = {}


class LedgerEntryOut(ApiModel):
    id: str
    customer_id: str
    entry_type: str
    signed_amount_paise: int
    balance_after_paise: int


class LedgerStatement(ApiModel):
    customer: CustomerOut
    entries: list[LedgerEntryOut]
    total: int


class KhataSummary(ApiModel):
    total_receivable_paise: int
    total_advances_held_paise: int
    customers_with_dues_count: int
    customers_with_advances_count: int
    customers_count: int


class ItemOut(ApiModel):
    id: str
    slug: str
    name: str
    visibility: str
    base_price_paise: int | None = None
    stock_qty: int | None = None
    is_out_of_stock: bool = False
    variants: list[dict[str, Any]] = []
    media: list[dict[str, Any]] = []


class StorefrontBootstrap(ApiModel):
    merchant: dict[str, Any]
    storefront: dict[str, Any]
    categories: list[dict[str, Any]]
    featured: list[dict[str, Any]]
    items: list[dict[str, Any]]


class OrderOut(ApiModel):
    id: str
    order_number: str
    order_status: str
    payment_status: str
    grand_total_paise: int
    paid_paise: int = 0
    balance_due_paise: int = 0
    completed_at: str | None = None
    invoice_number: str | None = None
    items: list[dict[str, Any]] = []
    payments: list[dict[str, Any]] = []
    customer: dict[str, Any] | None = None


class PublicOrder(ApiModel):
    order_number: str
    public_token: str
    order_status: str
    payment_status: str
    grand_total_paise: int
    paid_paise: int
    balance_due_paise: int
    items: list[dict[str, Any]]
    payments: list[dict[str, Any]]
    merchant: dict[str, Any]
    upi_link: str | None = None
    invoice_number: str | None = None


class TaskOut(ApiModel):
    id: str
    title: str
    status: str
    due_date: date | None = None
    repeat_cycle: str = "none"


class Cashflow(ApiModel):
    total_cash_in_paise: int
    total_cash_out_paise: int
    net_cashflow_paise: int
    khata_net_collected_paise: int = 0
    walkin_net_collected_paise: int = 0
    other_income_paise: int = 0
    expenses_by_category: list[dict[str, Any]] = []


class SubscriptionOverview(ApiModel):
    subscription: dict[str, Any]
    entitlements: dict[str, Any]
    active_seats: int = 0
    plan: dict[str, Any] | None = None


class CheckoutResponse(ApiModel):
    payment_id: str
    razorpay_order_id: str
    razorpay_key_id: str | None = None
    provider: str
    amount_paise: int
    taxable_amount_paise: int
    cgst_paise: int
    sgst_paise: int
    igst_paise: int
    currency: str = "INR"


class MoneyEntryOut(ApiModel):
    id: str
    entry_type: str
    amount_paise: int
    status: str


def problem(response: httpx.Response) -> ProblemDetails:
    """Parse an RFC 9457 problem document and assert the media type."""
    content_type = response.headers.get("content-type", "")
    assert content_type.startswith("application/problem+json"), (
        f"Expected application/problem+json, got {content_type!r}: {response.text[:500]}"
    )
    return parse(ProblemDetails, response)
