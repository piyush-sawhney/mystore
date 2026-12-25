"""Admin request guards: what the console may and may not override."""

from __future__ import annotations

import pytest
from pydantic import ValidationError

from app.domains.admin.schemas import AdminMerchantUpdate


@pytest.mark.parametrize(
    "key",
    ["gst_invoicing", "cost_price", "message_templates_edit", "recurring_bills", "money_tasks"],
)
def test_feature_overrides_are_rejected(key: str) -> None:
    # Every feature is on for every plan; accepting these would silently no-op.
    with pytest.raises(ValidationError, match="included on every plan"):
        AdminMerchantUpdate(plan_limits={key: True})


def test_real_limits_are_accepted() -> None:
    payload = AdminMerchantUpdate(
        plan_limits={
            "max_staff": 5,
            "r2_storage_mb": 2048,
            "max_quarterly_accepted_orders": 100,
            "history_window_days": 365,
        }
    )
    assert payload.plan_limits is not None
    assert payload.plan_limits["max_staff"] == 5


def test_unknown_limit_keys_are_rejected() -> None:
    with pytest.raises(ValidationError, match="unknown limit keys"):
        AdminMerchantUpdate(plan_limits={"not_a_knob": 1})


@pytest.mark.parametrize("key", ["max_staff", "r2_storage_mb", "history_window_days"])
@pytest.mark.parametrize("value", [-1, True, "100", 1.5])
def test_limit_values_must_be_non_negative_integers(key: str, value: object) -> None:
    with pytest.raises(ValidationError):
        AdminMerchantUpdate(plan_limits={key: value})


def test_explicit_nulls_are_preserved_in_entitlement_updates() -> None:
    payload = AdminMerchantUpdate(comp_until=None, comp_plan_code=None, override_notes=None)
    dumped = payload.model_dump(exclude_unset=True)
    assert dumped == {
        "comp_until": None,
        "comp_plan_code": None,
        "override_notes": None,
    }
