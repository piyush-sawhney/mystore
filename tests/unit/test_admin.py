"""Admin request guards: what the console may and may not override."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest
from pydantic import ValidationError

from app.domains.admin.schemas import (
    AdminAdjustCredit,
    AdminBlockItem,
    AdminChangePlan,
    AdminMerchantUpdate,
    AdminResetOverrides,
    AdminSetControl,
    AdminSetStatus,
    AdminUnblockItem,
)
from app.domains.admin.service import _csv_cell, _order_clause, _report_bounds
from app.errors import AppError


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


def test_change_plan_paid_requires_a_period() -> None:
    with pytest.raises(ValidationError, match="needs period_end or days"):
        AdminChangePlan(plan_code="base_qtr_v1", reason="support fix")


def test_change_plan_rejects_both_period_end_and_days() -> None:
    with pytest.raises(ValidationError, match="either period_end or days"):
        AdminChangePlan(
            plan_code="base_yr_v1",
            period_end=datetime.now(UTC) + timedelta(days=30),
            days=30,
            reason="support fix",
        )


def test_change_plan_trial_defaults_to_no_period_and_trims_reason() -> None:
    payload = AdminChangePlan(plan_code="trial_90_plus_90", reason="  reset trial  ")
    assert payload.period_end is None
    assert payload.days is None
    assert payload.reason == "reset trial"


@pytest.mark.parametrize("plan_code", ["trial_90_plus_90", "micro_free", "base_qtr_v1", "base_yr_v1"])
def test_change_plan_requires_a_real_reason(plan_code: str) -> None:
    with pytest.raises(ValidationError):
        AdminChangePlan(plan_code=plan_code, days=30, reason="  ")


def test_change_plan_days_bounds() -> None:
    assert AdminChangePlan(plan_code="base_qtr_v1", days=90, reason="x" * 3).days == 90
    with pytest.raises(ValidationError):
        AdminChangePlan(plan_code="base_qtr_v1", days=0, reason="support")


def test_reset_overrides_requires_reason() -> None:
    assert AdminResetOverrides(reason="clean up").reason == "clean up"
    with pytest.raises(ValidationError):
        AdminResetOverrides(reason="no")


def test_adjust_credit_rejects_zero_and_out_of_bounds() -> None:
    with pytest.raises(ValidationError, match="must not be 0"):
        AdminAdjustCredit(delta_paise=0, note="goodwill")
    with pytest.raises(ValidationError):
        AdminAdjustCredit(delta_paise=5_000_001, note="goodwill")
    with pytest.raises(ValidationError):
        AdminAdjustCredit(delta_paise=-5_000_001, note="goodwill")


def test_adjust_credit_accepts_negative_and_trims_note() -> None:
    payload = AdminAdjustCredit(delta_paise=-10100, note="  reversal  ")
    assert payload.delta_paise == -10100
    assert payload.note == "reversal"


def test_order_clause_direction_and_attention_override() -> None:
    assert _order_clause("name", None, None) == "m.display_name ASC, m.id ASC"
    assert _order_clause("name", "desc", None) == "m.display_name DESC, m.id ASC"
    assert _order_clause("gmv", "asc", None) == "u.gmv_paise_total ASC NULLS LAST, m.id DESC"
    assert _order_clause("newest", "asc", None) == "m.created_at ASC, m.id ASC"
    assert _order_clause("newest", None, "trial_ending") == (
        "s.trial_ends_at ASC NULLS LAST, m.id ASC"
    )
    assert _order_clause("orders", None, None) == (
        "COALESCE(u.orders_accepted_total, 0) DESC NULLS LAST, m.id DESC"
    )


def test_csv_cell_guards_formula_injection() -> None:
    assert _csv_cell(None) == ""
    assert _csv_cell("shop") == "shop"
    assert _csv_cell("=cmd()") == "'=cmd()"
    assert _csv_cell("@SUM(A1)") == "'@SUM(A1)"


def test_suspending_a_shop_requires_a_reason() -> None:
    with pytest.raises(ValidationError, match="suspending a shop needs a reason"):
        AdminSetStatus(status="suspended")
    with pytest.raises(ValidationError, match="suspending a shop needs a reason"):
        AdminSetStatus(status="suspended", reason="  ")
    payload = AdminSetStatus(status="suspended", reason="  illegal listings  ")
    assert payload.reason == "illegal listings"
    assert AdminSetStatus(status="active").reason is None


def test_platform_control_requires_a_trimmed_reason() -> None:
    payload = AdminSetControl(enabled=False, reason="  legal hold  ")
    assert payload.reason == "legal hold"
    with pytest.raises(ValidationError):
        AdminSetControl(enabled=False, reason="no")


def test_item_block_validation() -> None:
    payload = AdminBlockItem(
        reason_code="prescription_drugs",
        merchant_message="  This listing is not allowed.  ",
        internal_note="Notice 123",
    )
    assert payload.merchant_message.strip() == "This listing is not allowed."
    with pytest.raises(ValidationError):
        AdminBlockItem(reason_code="not_a_category", merchant_message="Blocked")
    with pytest.raises(ValidationError):
        AdminBlockItem(reason_code="weapons", merchant_message="  ")
    with pytest.raises(ValidationError):
        AdminUnblockItem(reason="no")


def test_report_bounds_default_and_validation() -> None:
    start, end = _report_bounds(None, None)
    assert end - start == timedelta(days=30)
    with pytest.raises(AppError) as caught:
        _report_bounds(
            datetime(2026, 1, 2, tzinfo=UTC), datetime(2026, 1, 1, tzinfo=UTC)
        )
    assert caught.value.code == "REPORT_RANGE_INVALID"
