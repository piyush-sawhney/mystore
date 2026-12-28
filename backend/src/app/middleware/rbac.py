from __future__ import annotations

from typing import Any, Final, Literal

Role = Literal["owner", "manager", "staff"]

# Canonical 5-domain permission registry (41 keys across the spec tables: 9+7+7+10+8).
PERMISSIONS: Final[tuple[str, ...]] = (
    # Domain 1 - merchant, storefront, finance & team.
    "workspace.access",
    "merchant.core.write",
    "merchant.slug.write",
    "storefront.write",
    "finance_profile.read",
    "finance_profile.write",
    "subscription.manage",
    "team.staff.manage",
    "team.leadership.manage",
    # Domain 2 - catalog, variants, stock & scheduling.
    "catalog.read",
    "catalog.write",
    "catalog.cost_price.read",
    "catalog.cost_price.write",
    "catalog.stock.restock",
    "catalog.stock.writeoff",
    "schedule.blocked_times.write",
    # Domain 3 - customers & Khata.
    "customers.read",
    "customers.write",
    "customers.merge_and_block",
    "khata.payment.collect",
    "khata.manual_entry.write",
    "khata.waiver_and_refund.write",
    "khata.entry.void",
    # Domain 4 - orders, bookings, payments, invoices & recurring.
    "orders.read",
    "orders.create_and_progress",
    "orders.edit_qty_notes",
    "orders.edit_pricing_discounts",
    "orders.cancel_accepted",
    "orders.payment.verify",
    "orders.payment.refund_void",
    "orders.invoice.finalize",
    "recurring_plans.bill",
    "recurring_plans.manage",
    # Domain 5 - money & tasks.
    "money.cashflow.read",
    "money.profit.read",
    "money.expense.create_operating",
    "money.ledger.read_operating",
    "money.ledger.manage_operating",
    "money.non_operating.manage",
    "tasks.own.manage",
    "tasks.team.manage",
)

Permission = str

_ALL: frozenset[Permission] = frozenset(PERMISSIONS)

_MANAGER_DENIED: frozenset[Permission] = frozenset(
    {
        "merchant.core.write",
        "merchant.slug.write",
        "finance_profile.write",
        "subscription.manage",
        "team.leadership.manage",
        "money.profit.read",
        "money.non_operating.manage",
    }
)

_STAFF_ALLOWED: frozenset[Permission] = frozenset(
    {
        "workspace.access",
        "catalog.read",
        "catalog.stock.restock",
        "customers.read",
        "customers.write",
        "khata.payment.collect",
        "orders.read",
        "orders.create_and_progress",
        "orders.edit_qty_notes",
        "orders.payment.verify",
        "orders.invoice.finalize",
        "recurring_plans.bill",
        "money.expense.create_operating",
        "tasks.own.manage",
    }
)

ROLE_PERMISSIONS: Final[dict[Role, frozenset[Permission]]] = {
    "owner": _ALL,
    "manager": _ALL - _MANAGER_DENIED,
    "staff": _STAFF_ALLOWED,
}

ROLE_LABELS: Final[dict[Role, str]] = {
    "owner": "Owner",
    "manager": "Manager",
    "staff": "Staff",
}


def permissions_for(role: str) -> frozenset[Permission]:
    return ROLE_PERMISSIONS.get(role, frozenset())  # type: ignore[arg-type]


def role_label(role: str) -> str:
    """Human-friendly role name used in invite messages and UI copy."""
    return ROLE_LABELS.get(role, role.title())  # type: ignore[arg-type]


def has_permission(role: str, permission: Permission) -> bool:
    return permission in permissions_for(role)


def missing_permission(permissions: frozenset[Permission], permission: Permission) -> bool:
    return permission not in permissions


# ---------------------------------------------------------------------------
# DTO firewalls.
# ---------------------------------------------------------------------------
_PRIVATE_ITEM_FIELDS: Final[tuple[str, ...]] = (
    "digital_delivery_url",
    "digital_file_key",
    "digital_instructions",
)

_PRIVATE_VARIANT_FIELDS: Final[tuple[str, ...]] = ("cost_price_paise",)


def redact_mapping(data: dict[str, Any], fields: tuple[str, ...]) -> dict[str, Any]:
    return {key: value for key, value in data.items() if key not in fields}


def redact_item_for_role(data: dict[str, Any], permissions: frozenset[Permission]) -> dict[str, Any]:
    fields: list[str] = list(_PRIVATE_ITEM_FIELDS)
    if "catalog.cost_price.read" not in permissions:
        fields.append("cost_price_paise")
    return redact_mapping(data, tuple(fields))


def redact_variant_for_role(
    data: dict[str, Any], permissions: frozenset[Permission]
) -> dict[str, Any]:
    if "catalog.cost_price.read" in permissions:
        return dict(data)
    return redact_mapping(data, _PRIVATE_VARIANT_FIELDS)


def redact_order_item_for_role(
    data: dict[str, Any], permissions: frozenset[Permission]
) -> dict[str, Any]:
    if "catalog.cost_price.read" in permissions:
        return dict(data)
    return redact_mapping(data, ("cost_price_paise", "line_cogs_paise"))


def redact_money_entry_for_role(
    data: dict[str, Any], permissions: frozenset[Permission]
) -> dict[str, Any]:
    if "money.non_operating.manage" in permissions or data.get("accounting_kind") != "non_operating":
        return dict(data)
    return redact_mapping(data, ("amount_paise", "note", "party_name"))


def can_see_full_customer_ledger(permissions: frozenset[Permission]) -> bool:
    return "customers.read" in permissions


def max_history_days(limits: dict[str, Any]) -> int | None:
    value = limits.get("history_window_days")
    return int(value) if value is not None else None
