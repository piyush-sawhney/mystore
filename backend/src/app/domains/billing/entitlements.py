from __future__ import annotations

from dataclasses import asdict, dataclass, field
from datetime import UTC, datetime
from typing import Any

from app.errors import AppError

PLAN_DEFAULTS: dict[str, dict[str, Any]] = {
    "trial_90d": {
        "max_staff": 3,
        "max_items": None,
        "max_images_per_item": 5,
        "max_manual_orders_mo": None,
        "max_khata_debits_mo": None,
        "history_window_days": None,
        "r2_storage_mb": 250,
        "gst_invoicing": False,
        "cost_price": False,
        "message_templates_edit": True,
        "recurring_bills": True,
        "money_tasks": True,
    },
    "free_basic": {
        "max_staff": 1,
        "max_items": 10,
        "max_images_per_item": 2,
        "max_manual_orders_mo": 15,
        "max_khata_debits_mo": 15,
        "history_window_days": 90,
        "r2_storage_mb": 0,
        "gst_invoicing": False,
        "cost_price": False,
        "message_templates_edit": False,
        "recurring_bills": False,
        "money_tasks": False,
    },
    "solo": {
        "max_staff": 1,
        "max_items": None,
        "max_images_per_item": 5,
        "max_manual_orders_mo": None,
        "max_khata_debits_mo": None,
        "history_window_days": None,
        "r2_storage_mb": 250,
        "gst_invoicing": False,
        "cost_price": False,
        "message_templates_edit": True,
        "recurring_bills": True,
        "money_tasks": True,
    },
    "shop_pro": {
        "max_staff": 3,
        "max_items": None,
        "max_images_per_item": 8,
        "max_manual_orders_mo": None,
        "max_khata_debits_mo": None,
        "history_window_days": None,
        "r2_storage_mb": 1024,
        "gst_invoicing": True,
        "cost_price": True,
        "message_templates_edit": True,
        "recurring_bills": True,
        "money_tasks": True,
    },
}


@dataclass(slots=True, frozen=True)
class Entitlements:
    effective_plan: str
    status: str
    in_grace_period: bool
    days_remaining: int
    trial_ends_at: datetime | None
    current_period_end: datetime | None
    max_active_seats: int
    limits: dict[str, Any] = field(default_factory=dict)
    plan_price_paise: int = 0
    extra_staff_seats: int = 0
    scheduled_extra_staff_seats: int | None = None
    autopay_enabled: bool = False
    active_seats_count: int = 0

    @property
    def is_free_basic(self) -> bool:
        return self.effective_plan == "free_basic"

    @property
    def seats_paused(self) -> bool:
        return self.active_seats_count > self.max_active_seats

    def as_dict(self) -> dict[str, Any]:
        return asdict(self)


def _as_aware(value: datetime | Any) -> datetime | None:
    if value is None:
        return None
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=UTC)
    return None


def _remaining_days(end: datetime | None, now: datetime) -> int:
    if end is None:
        return 0
    return max(0, (end - now).days)


def resolve_effective_entitlements(
    subscription: dict[str, Any],
    now: datetime | None = None,
    *,
    active_seats_count: int = 0,
) -> Entitlements:
    """Deterministic, cache-free entitlement resolution.

    Mirrors the spec's Day-98 grandfather & freeze ladder: comp grant, paid
    period, trial, 7-day grace, then `free_basic`.
    """

    now = now or datetime.now(UTC)
    plan_code = subscription.get("plan_code") or "trial_90d"
    status = subscription.get("status") or "trialing"
    comp_until = _as_aware(subscription.get("comp_until"))
    current_period_end = _as_aware(subscription.get("current_period_end"))
    trial_ends_at = _as_aware(subscription.get("trial_ends_at"))
    grace_until = _as_aware(subscription.get("grace_until"))
    extra_seats = int(subscription.get("extra_staff_seats") or 0)
    admin_limits = dict(subscription.get("plan_limits") or {})

    in_grace = False
    effective = "free_basic"
    end_for_days = current_period_end

    if comp_until is not None and comp_until > now:
        effective = subscription.get("comp_plan_code") or (
            plan_code if plan_code in ("solo", "shop_pro") else "solo"
        )
        end_for_days = comp_until
    elif plan_code in ("solo", "shop_pro") and current_period_end and current_period_end > now:
        effective = plan_code
    elif plan_code == "trial_90d" and trial_ends_at and trial_ends_at > now:
        effective = "trial_90d"
        end_for_days = trial_ends_at
    elif grace_until is not None and grace_until > now:
        in_grace = True
        effective = plan_code if plan_code in ("solo", "shop_pro", "trial_90d") else "solo"
        end_for_days = grace_until

    limits = dict(PLAN_DEFAULTS.get(effective, PLAN_DEFAULTS["free_basic"]))
    limits.update(admin_limits)

    if effective == "shop_pro":
        max_staff = 3 + extra_seats
        override = admin_limits.get("max_staff")
        limits["max_staff"] = int(override) if override is not None else max_staff
    else:
        limits["max_staff"] = int(limits.get("max_staff", 1))
        if effective != "trial_90d":
            extra_seats = 0

    if effective == "free_basic":
        status = "downgraded" if status in ("downgraded", "expired", "canceled") else status

    return Entitlements(
        effective_plan=effective,
        status=status,
        in_grace_period=in_grace,
        days_remaining=_remaining_days(end_for_days, now),
        trial_ends_at=trial_ends_at,
        current_period_end=current_period_end,
        max_active_seats=int(limits.get("max_staff", 1)),
        limits=limits,
        plan_price_paise=int(subscription.get("plan_price_paise") or 0),
        extra_staff_seats=extra_seats,
        scheduled_extra_staff_seats=subscription.get("scheduled_extra_staff_seats"),
        autopay_enabled=bool(subscription.get("autopay_enabled")),
        active_seats_count=active_seats_count,
    )


def plan_upgrade_required(feature: str, required_plan: str = "solo") -> AppError:
    return AppError(
        402,
        "PLAN_UPGRADE_REQUIRED",
        "Plan upgrade required",
        f"{feature} needs the {required_plan} plan.",
        extra={"required_plan": required_plan},
    )


def plan_limit_reached(limit_key: str, limit_value: Any) -> AppError:
    return AppError(
        402,
        "PLAN_LIMIT_REACHED",
        "Plan limit reached",
        f"You have reached the {limit_key} limit for this plan.",
        extra={"limit": limit_key, "value": limit_value},
    )


def seat_paused_error() -> AppError:
    return AppError(
        403,
        "SEAT_PAUSED_PLAN_REQUIRED",
        "Team seat paused",
        "Your shop's team plan needs renewal — ask the owner to reactivate Shop Pro.",
    )


def require_feature(entitlements: Entitlements, feature: str, *, required_plan: str = "solo") -> None:
    limits = entitlements.limits
    if feature == "message_templates_edit" and not limits.get("message_templates_edit"):
        raise plan_upgrade_required("Editing message templates", required_plan)
    if feature == "new_catalog_structure" and entitlements.effective_plan == "free_basic":
        raise plan_upgrade_required("Adding categories, variants, modifiers or media", required_plan)
    if feature == "new_media" and entitlements.effective_plan == "free_basic":
        raise plan_upgrade_required("New image uploads", required_plan)
    if feature == "recurring_bills" and not limits.get("recurring_bills"):
        raise plan_upgrade_required("Recurring bills", required_plan)
    if feature == "money_tasks" and not limits.get("money_tasks"):
        raise plan_upgrade_required("Money & tasks", required_plan)
    if feature == "gst_invoicing" and not limits.get("gst_invoicing"):
        raise plan_upgrade_required("GST invoicing", "shop_pro")
    if feature == "cost_price" and not limits.get("cost_price"):
        raise plan_upgrade_required("Buying cost & profit", "shop_pro")


def check_monthly_cap(entitlements: Entitlements, key: str, used: int) -> None:
    cap = entitlements.limits.get(key)
    if cap is not None and used >= int(cap):
        raise plan_limit_reached(key, cap)


def check_item_cap(entitlements: Entitlements, active_items: int) -> None:
    cap = entitlements.limits.get("max_items")
    if cap is not None and active_items >= int(cap):
        raise plan_limit_reached("max_items", cap)
