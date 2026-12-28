"""Canonical 5-domain RBAC matrix (41 keys across 5 tables) and DTO firewalls."""

from __future__ import annotations

from app.middleware.rbac import (
    PERMISSIONS,
    ROLE_LABELS,
    ROLE_PERMISSIONS,
    can_see_full_customer_ledger,
    has_permission,
    max_history_days,
    missing_permission,
    permissions_for,
    redact_item_for_role,
    redact_mapping,
    redact_money_entry_for_role,
    redact_order_item_for_role,
    redact_variant_for_role,
    role_label,
)

ALL = frozenset(PERMISSIONS)
OWNER = permissions_for("owner")
MANAGER = permissions_for("manager")
STAFF = permissions_for("staff")

MANAGER_DENIED = {
    "merchant.core.write",
    "merchant.slug.write",
    "finance_profile.write",
    "subscription.manage",
    "team.leadership.manage",
    "money.profit.read",
    "money.non_operating.manage",
}


def test_registry_has_exactly_41_unique_keys() -> None:
    # Prompt 6/8's five permission tables list 9 + 7 + 7 + 10 + 8 = 41 keys.
    # (The "32 canonical keys" phrase in their deliverables section is stale.)
    assert len(PERMISSIONS) == 41  # noqa: PLR2004
    assert len(set(PERMISSIONS)) == 41  # noqa: PLR2004


def test_every_permission_belongs_to_owner() -> None:
    assert OWNER == ALL


def test_manager_is_owner_minus_the_owner_only_keys() -> None:
    assert MANAGER == ALL - MANAGER_DENIED
    assert len(MANAGER) == 34  # noqa: PLR2004
    for permission in MANAGER_DENIED:
        assert not has_permission("manager", permission)


def test_staff_is_a_narrow_subset_of_manager() -> None:
    assert STAFF <= MANAGER
    assert len(STAFF) == 14  # noqa: PLR2004
    assert "catalog.cost_price.read" not in STAFF
    assert "money.profit.read" not in STAFF
    assert "team.staff.manage" not in STAFF


def test_staff_can_do_the_daily_floor_work() -> None:
    for permission in (
        "orders.create_and_progress",
        "orders.payment.verify",
        "khata.payment.collect",
        "customers.write",
        "tasks.own.manage",
    ):
        assert has_permission("staff", permission)


def test_unknown_role_gets_nothing() -> None:
    assert permissions_for("intern") == frozenset()
    assert not has_permission("intern", "workspace.access")
    assert missing_permission(frozenset(), "workspace.access")


def test_role_permissions_keys_are_roles() -> None:
    assert set(ROLE_PERMISSIONS) == {"owner", "manager", "staff"}
    assert all(permissions <= ALL for permissions in ROLE_PERMISSIONS.values())


def test_role_labels_cover_every_role() -> None:
    assert set(ROLE_LABELS) == {"owner", "manager", "staff"}
    assert role_label("owner") == "Owner"
    assert role_label("manager") == "Manager"
    assert role_label("staff") == "Staff"
    # Unknown roles fall back to a capitalised version, never a raw lowercase key.
    assert role_label("intern") == "Intern"


def test_item_firewall_hides_cost_only_without_permission() -> None:
    item = {
        "id": "itm_1",
        "name": "Kurta",
        "base_price_paise": 49900,
        "cost_price_paise": 21000,
        "digital_delivery_url": "https://files.example/x.zip",
        "digital_file_key": "r2/key.zip",
        "digital_instructions": "open me",
    }
    owner_view = redact_item_for_role(item, OWNER)
    staff_view = redact_item_for_role(item, STAFF)

    assert owner_view["cost_price_paise"] == 21000  # noqa: PLR2004
    assert "cost_price_paise" not in staff_view
    # Digital assets never leak from a catalog DTO.
    for view in (owner_view, staff_view):
        assert "digital_delivery_url" not in view
        assert "digital_file_key" not in view
        assert "digital_instructions" not in view
    assert staff_view["base_price_paise"] == 49900  # noqa: PLR2004


def test_variant_and_order_item_firewalls() -> None:
    variant = {"label": "M", "price_paise": 100, "cost_price_paise": 60}
    order_item = {"qty": 1, "cost_price_paise": 60, "line_cogs_paise": 60, "name": "Kurta"}

    assert redact_variant_for_role(variant, OWNER)["cost_price_paise"] == 60  # noqa: PLR2004
    assert "cost_price_paise" not in redact_variant_for_role(variant, STAFF)
    assert "cost_price_paise" not in redact_order_item_for_role(order_item, STAFF)
    assert "line_cogs_paise" not in redact_order_item_for_role(order_item, STAFF)
    assert redact_order_item_for_role(order_item, MANAGER)["line_cogs_paise"] == 60  # noqa: PLR2004


def test_non_operating_money_entries_hidden_from_staff() -> None:
    drawing = {
        "amount_paise": 500000,
        "note": "Owner drawing",
        "party_name": "Self",
        "accounting_kind": "non_operating",
    }
    operating = {
        "amount_paise": 12000,
        "note": "Milk",
        "party_name": "Dairy",
        "accounting_kind": "operating",
    }
    staff_view = redact_money_entry_for_role(drawing, STAFF)
    assert set(staff_view) == {"accounting_kind"}
    assert redact_money_entry_for_role(operating, STAFF)["amount_paise"] == 12000  # noqa: PLR2004
    assert redact_money_entry_for_role(drawing, OWNER)["amount_paise"] == 500000  # noqa: PLR2004


def test_redact_mapping_keeps_other_fields() -> None:
    assert redact_mapping({"a": 1, "b": 2}, ("b",)) == {"a": 1}


def test_ledger_and_history_helpers() -> None:
    assert can_see_full_customer_ledger(STAFF) is True
    assert can_see_full_customer_ledger(frozenset()) is False
    assert max_history_days({"history_window_days": 90}) == 90  # noqa: PLR2004
    assert max_history_days({"history_window_days": None}) is None
