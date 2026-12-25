"""3-knob entitlement ladder: comp, paid, trial, grace and free fallback."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest

from app.domains.billing.entitlements import (
    BASE_PLANS,
    MICRO_FREE_PLAN,
    TRIAL_PLAN,
    check_item_cap,
    check_quarterly_cap,
    check_quarterly_order_limit,
    check_storage_cap,
    plan_upgrade_required,
    require_feature,
    resolve_effective_entitlements,
    seat_paused_error,
)
from app.errors import AppError

NOW = datetime(2026, 6, 1, 0, 0, tzinfo=UTC)


def _sub(**overrides: object) -> dict[str, object]:
    base: dict[str, object] = {"plan_code": "base_qtr_v1", "billing_interval": "quarterly", "status": "active"}
    base.update(overrides)
    return base


def test_comp_grant_wins_over_everything() -> None:
    ent = resolve_effective_entitlements(
        _sub(
            plan_code=TRIAL_PLAN,
            comp_until=NOW + timedelta(days=10),
            current_period_end=NOW + timedelta(days=1),
        ),
        NOW,
    )
    assert ent.effective_plan == "base"
    assert ent.days_remaining == 10


def test_paid_period_wins_over_trial() -> None:
    ent = resolve_effective_entitlements(
        _sub(current_period_end=NOW + timedelta(days=20)), NOW
    )
    assert ent.effective_plan == "base"
    assert ent.days_remaining == 20


def test_trial_has_one_seat_one_gb_and_no_order_cap() -> None:
    ent = resolve_effective_entitlements(
        _sub(
            plan_code=TRIAL_PLAN,
            billing_interval="free",
            status="trialing",
            trial_ends_at=NOW + timedelta(days=50),
        ),
        NOW,
    )
    assert ent.effective_plan == TRIAL_PLAN
    assert ent.max_active_seats == 1
    assert ent.max_storage_bytes == 1024 * 1024 * 1024
    assert ent.quarterly_order_cap is None
    assert ent.limits["gst_invoicing"] is True
    assert ent.limits["cost_price"] is True


def test_grace_period_keeps_paid_limits() -> None:
    ent = resolve_effective_entitlements(
        _sub(status="grace_period", grace_until=NOW + timedelta(days=3)), NOW
    )
    assert ent.in_grace_period is True
    assert ent.effective_plan == "base"


def test_expired_subscription_falls_back_to_micro_free() -> None:
    ent = resolve_effective_entitlements(
        _sub(status="downgraded", current_period_end=NOW - timedelta(days=1)), NOW
    )
    assert ent.effective_plan == MICRO_FREE_PLAN
    assert ent.quarterly_order_cap == 10
    assert ent.max_storage_bytes == 25 * 1024 * 1024
    assert ent.max_active_seats == 1
    # Every product feature stays unlocked on the free plan.
    assert ent.limits["gst_invoicing"] is True
    assert ent.limits["recurring_bills"] is True


def test_paid_extra_seats_and_storage_add_to_knobs() -> None:
    ent = resolve_effective_entitlements(
        _sub(
            current_period_end=NOW + timedelta(days=20),
            extra_staff_seats=2,
            extra_storage_packs=3,
        ),
        NOW,
    )
    assert ent.max_active_seats == 3
    assert ent.max_storage_bytes == (1024 + 3 * 2048) * 1024 * 1024
    assert ent.extra_staff_seats == 2


def test_admin_limit_override_beats_seat_math() -> None:
    ent = resolve_effective_entitlements(
        _sub(
            current_period_end=NOW + timedelta(days=20),
            extra_staff_seats=4,
            plan_limits={"max_staff": 10},
        ),
        NOW,
    )
    assert ent.max_active_seats == 10


def test_purchased_extra_seats_persist_on_free_plan() -> None:
    ent = resolve_effective_entitlements(
        _sub(
            plan_code=MICRO_FREE_PLAN,
            billing_interval="free",
            status="downgraded",
            extra_staff_seats=5,
        ),
        NOW,
    )
    assert ent.effective_plan == MICRO_FREE_PLAN
    # Paid add-on seats survive a downgrade; the plan itself includes one seat.
    assert ent.max_active_seats == 6


def test_seats_paused_when_team_exceeds_plan() -> None:
    ent = resolve_effective_entitlements(
        _sub(plan_code=MICRO_FREE_PLAN, billing_interval="free", status="downgraded"),
        NOW,
        active_seats_count=3,
    )
    assert ent.seats_paused is True


@pytest.mark.parametrize(
    "feature",
    ["gst_invoicing", "cost_price", "recurring_bills", "money_tasks", "message_templates_edit"],
)
def test_all_features_are_unlocked_on_every_plan(feature: str) -> None:
    for plan in (TRIAL_PLAN, MICRO_FREE_PLAN, *sorted(BASE_PLANS)):
        ent = resolve_effective_entitlements(_sub(plan_code=plan), NOW)
        require_feature(ent, feature)  # must never raise


def test_quarterly_order_cap_uses_the_new_error_code() -> None:
    ent = resolve_effective_entitlements(
        _sub(plan_code=MICRO_FREE_PLAN, billing_interval="free", status="downgraded"),
        NOW,
        quarterly_accepted_orders=10,
    )
    with pytest.raises(AppError) as exc:
        check_quarterly_order_limit(ent)
    assert exc.value.status_code == 402
    assert exc.value.code == "QUARTERLY_ORDER_LIMIT_REACHED"

    check_quarterly_cap(ent, "max_manual_orders_mo", 999)  # not a knob any more
    check_item_cap(ent, 10_000)  # item counts are not a knob


def test_storage_cap() -> None:
    ent = resolve_effective_entitlements(
        _sub(plan_code=MICRO_FREE_PLAN, billing_interval="free", status="downgraded"),
        NOW,
        storage_bytes_used=25 * 1024 * 1024,
    )
    with pytest.raises(AppError) as exc:
        check_storage_cap(ent)
    assert exc.value.code == "STORAGE_QUOTA_EXCEEDED"


def test_error_builders_carry_metadata() -> None:
    upgrade = plan_upgrade_required("GST", "base")
    assert upgrade.code == "PLAN_UPGRADE_REQUIRED"
    assert upgrade.extra["required_plan"] == "base"
    seat = seat_paused_error()
    assert seat.status_code == 403
    assert seat.code == "SEAT_PAUSED_PLAN_REQUIRED"
