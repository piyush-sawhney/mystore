"""Entitlement ladder: comp, paid, trial, grace and free fallback."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest

from app.domains.billing.entitlements import (
    PLAN_DEFAULTS,
    check_item_cap,
    check_monthly_cap,
    plan_upgrade_required,
    require_feature,
    resolve_effective_entitlements,
    seat_paused_error,
)
from app.errors import AppError

NOW = datetime(2026, 6, 1, 0, 0, tzinfo=UTC)


def _sub(**overrides: object) -> dict[str, object]:
    base: dict[str, object] = {"plan_code": "solo", "status": "active"}
    base.update(overrides)
    return base


def test_comp_grant_wins_over_everything() -> None:
    ent = resolve_effective_entitlements(
        _sub(
            plan_code="trial_90d",
            comp_until=NOW + timedelta(days=10),
            comp_plan_code="shop_pro",
            current_period_end=NOW + timedelta(days=1),
        ),
        NOW,
    )
    assert ent.effective_plan == "shop_pro"
    assert ent.days_remaining == 10  # noqa: PLR2004


def test_comp_without_explicit_plan_defaults_to_solo() -> None:
    ent = resolve_effective_entitlements(
        _sub(plan_code="trial_90d", comp_until=NOW + timedelta(days=5)), NOW
    )
    assert ent.effective_plan == "solo"


def test_paid_period_wins_over_trial() -> None:
    ent = resolve_effective_entitlements(
        _sub(current_period_end=NOW + timedelta(days=20)), NOW
    )
    assert ent.effective_plan == "solo"
    assert ent.days_remaining == 20  # noqa: PLR2004


def test_trial_is_trial_90d() -> None:
    ent = resolve_effective_entitlements(
        _sub(
            plan_code="trial_90d",
            status="trialing",
            trial_ends_at=NOW + timedelta(days=50),
        ),
        NOW,
    )
    assert ent.effective_plan == "trial_90d"
    assert ent.limits["gst_invoicing"] is False
    assert ent.limits["max_staff"] == 3  # noqa: PLR2004


def test_grace_period_keeps_paid_features() -> None:
    ent = resolve_effective_entitlements(
        _sub(status="past_due", grace_until=NOW + timedelta(days=3)), NOW
    )
    assert ent.in_grace_period is True
    assert ent.effective_plan == "solo"


def test_expired_subscription_falls_back_to_free_basic() -> None:
    ent = resolve_effective_entitlements(
        _sub(status="expired", current_period_end=NOW - timedelta(days=1)), NOW
    )
    assert ent.effective_plan == "free_basic"
    assert ent.limits == PLAN_DEFAULTS["free_basic"]


def test_shop_pro_extra_seats_add_to_max_staff() -> None:
    ent = resolve_effective_entitlements(
        _sub(
            plan_code="shop_pro",
            current_period_end=NOW + timedelta(days=20),
            extra_staff_seats=2,
        ),
        NOW,
    )
    assert ent.max_active_seats == 5  # noqa: PLR2004
    assert ent.extra_staff_seats == 2  # noqa: PLR2004


def test_admin_limit_override_beats_seat_math() -> None:
    ent = resolve_effective_entitlements(
        _sub(
            plan_code="shop_pro",
            current_period_end=NOW + timedelta(days=20),
            extra_staff_seats=4,
            plan_limits={"max_staff": 10},
        ),
        NOW,
    )
    assert ent.max_active_seats == 10  # noqa: PLR2004


def test_extra_seats_only_count_on_paid_plans() -> None:
    ent = resolve_effective_entitlements(
        _sub(
            plan_code="free_basic",
            status="downgraded",
            extra_staff_seats=5,
        ),
        NOW,
    )
    assert ent.effective_plan == "free_basic"
    assert ent.extra_staff_seats == 0
    assert ent.max_active_seats == 1


def test_seats_paused_when_team_exceeds_plan() -> None:
    ent = resolve_effective_entitlements(
        _sub(plan_code="free_basic", status="downgraded"), NOW, active_seats_count=3
    )
    assert ent.seats_paused is True


@pytest.mark.parametrize(
    ("feature", "plan"),
    [
        ("gst_invoicing", "free_basic"),
        ("cost_price", "free_basic"),
        ("recurring_bills", "free_basic"),
        ("money_tasks", "free_basic"),
        ("message_templates_edit", "free_basic"),
    ],
)
def test_locked_features_raise_upgrade_errors(feature: str, plan: str) -> None:
    ent = resolve_effective_entitlements(_sub(plan_code=plan, status="downgraded"), NOW)
    with pytest.raises(AppError) as exc:
        require_feature(ent, feature)
    assert exc.value.status_code == 402  # noqa: PLR2004
    assert exc.value.code == "PLAN_UPGRADE_REQUIRED"


def test_new_catalog_structure_locked_on_free_basic() -> None:
    ent = resolve_effective_entitlements(_sub(plan_code="free_basic", status="downgraded"), NOW)
    with pytest.raises(AppError):
        require_feature(ent, "new_catalog_structure")


def test_paid_plan_passes_feature_gate() -> None:
    ent = resolve_effective_entitlements(
        _sub(plan_code="shop_pro", current_period_end=NOW + timedelta(days=10)), NOW
    )
    require_feature(ent, "gst_invoicing")
    require_feature(ent, "cost_price")


def test_monthly_and_item_caps() -> None:
    ent = resolve_effective_entitlements(_sub(plan_code="free_basic", status="downgraded"), NOW)
    check_monthly_cap(ent, "max_manual_orders_mo", 14)
    with pytest.raises(AppError):
        check_monthly_cap(ent, "max_manual_orders_mo", 15)
    check_item_cap(ent, 9)
    with pytest.raises(AppError):
        check_item_cap(ent, 10)


def test_error_builders_carry_plan_metadata() -> None:
    upgrade = plan_upgrade_required("GST", "shop_pro")
    assert upgrade.code == "PLAN_UPGRADE_REQUIRED"
    assert upgrade.extra["required_plan"] == "shop_pro"
    seat = seat_paused_error()
    assert seat.status_code == 403  # noqa: PLR2004
    assert seat.code == "SEAT_PAUSED_PLAN_REQUIRED"
