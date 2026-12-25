from __future__ import annotations

from dataclasses import asdict, dataclass, field
from datetime import UTC, datetime
from typing import Any

from app.errors import AppError

MB = 1024 * 1024

TRIAL_PLAN = "trial_90_plus_90"
MICRO_FREE_PLAN = "micro_free"
BASE_PLANS = frozenset({"base_qtr_v1", "base_yr_v1"})

# Every product feature is unlocked for every plan. The only three knobs are
# quarterly accepted orders, media storage and team seats.
FEATURE_KEYS: tuple[str, ...] = (
    "gst_invoicing",
    "cost_price",
    "message_templates_edit",
    "recurring_bills",
    "money_tasks",
)


def _feature_limits() -> dict[str, Any]:
    return {
        "max_items": None,
        "max_images_per_item": None,
        "max_khata_debits_mo": None,
        "history_window_days": None,
        **dict.fromkeys(FEATURE_KEYS, True),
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
    quarterly_accepted_orders: int = 0
    storage_bytes_used: int = 0

    @property
    def is_micro_free(self) -> bool:
        """True only on the post-trial free plan."""
        return self.effective_plan == MICRO_FREE_PLAN

    @property
    def seats_paused(self) -> bool:
        return self.active_seats_count > self.max_active_seats

    @property
    def quarterly_order_cap(self) -> int | None:
        cap = self.limits.get("max_quarterly_accepted_orders")
        return int(cap) if cap is not None else None

    @property
    def max_storage_bytes(self) -> int:
        return int(self.limits.get("r2_storage_mb") or 0) * MB

    @property
    def quarterly_order_limit_reached(self) -> bool:
        cap = self.quarterly_order_cap
        return cap is not None and self.quarterly_accepted_orders >= cap

    @property
    def storage_quota_reached(self) -> bool:
        return self.max_storage_bytes > 0 and self.storage_bytes_used >= self.max_storage_bytes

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
    quarterly_accepted_orders: int = 0,
    storage_bytes_used: int = 0,
    micro_free_order_cap: int = 10,
    micro_free_storage_mb: int = 25,
) -> Entitlements:
    """Deterministic, cache-free 3-knob entitlement resolution.

    Ladder: comp grant, paid period, trial (with bonus days), 7-day grace,
    then the post-trial free plan. Downgrades never mutate merchant data.
    """
    now = now or datetime.now(UTC)
    plan_code = subscription.get("plan_code") or TRIAL_PLAN
    status = subscription.get("status") or "trialing"
    comp_until = _as_aware(subscription.get("comp_until"))
    current_period_end = _as_aware(subscription.get("current_period_end"))
    trial_ends_at = _as_aware(subscription.get("trial_ends_at"))
    grace_until = _as_aware(subscription.get("grace_until"))
    extra_seats = int(subscription.get("extra_staff_seats") or 0)
    extra_storage = int(subscription.get("extra_storage_packs") or 0)
    admin_limits = dict(subscription.get("plan_limits") or {})

    in_grace = False
    paid = plan_code in BASE_PLANS and current_period_end is not None and current_period_end > now
    trial = plan_code == TRIAL_PLAN and trial_ends_at is not None and trial_ends_at > now

    if comp_until is not None and comp_until > now:
        effective = "base"
        end_for_days = comp_until
    elif paid:
        effective = "base"
        end_for_days = current_period_end
    elif trial:
        effective = "trial"
        end_for_days = trial_ends_at
    elif grace_until is not None and grace_until > now:
        in_grace = True
        effective = "trial" if plan_code == TRIAL_PLAN else "base"
        end_for_days = grace_until
    else:
        effective = "micro_free"
        end_for_days = None

    if effective == "base":
        seats = 1 + extra_seats
        storage_mb = 1024 + extra_storage * 2048
        order_cap: int | None = None
    elif effective == "trial":
        seats = 1 + extra_seats
        storage_mb = 1024 + extra_storage * 2048
        order_cap = None
    else:
        seats = 1 + extra_seats
        storage_mb = micro_free_storage_mb + extra_storage * 2048
        order_cap = micro_free_order_cap

    limits = {
        **_feature_limits(),
        "max_staff": seats,
        "r2_storage_mb": storage_mb,
        "max_quarterly_accepted_orders": order_cap,
    }
    # Founder-admin overrides may change the three knobs, never feature access.
    limits.update(admin_limits)
    limits.update(dict.fromkeys(FEATURE_KEYS, True))

    effective_plan = {
        "base": "base",
        "trial": TRIAL_PLAN,
        "micro_free": MICRO_FREE_PLAN,
    }[effective]

    return Entitlements(
        effective_plan=effective_plan,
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
        quarterly_accepted_orders=quarterly_accepted_orders,
        storage_bytes_used=storage_bytes_used,
    )


def quarterly_order_limit_error() -> AppError:
    return AppError(
        402,
        "QUARTERLY_ORDER_LIMIT_REACHED",
        "Quarterly order limit reached",
        "You have used this quarter's accepted orders on the free plan. "
        "Upgrade to keep taking orders - your shop page stays open.",
        extra={"upgrade": "billing"},
    )


def storage_quota_error() -> AppError:
    return AppError(
        402,
        "STORAGE_QUOTA_EXCEEDED",
        "Media storage full",
        "You have reached your media storage. Upgrade or delete old photos - existing photos stay live.",
        extra={"upgrade": "billing"},
    )


def plan_upgrade_required(feature: str, required_plan: str = "base") -> AppError:
    return AppError(
        402,
        "PLAN_UPGRADE_REQUIRED",
        "Plan upgrade required",
        f"{feature} needs a paid plan.",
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
        "Subscription paused - ask the shop owner to renew.",
    )


def check_quarterly_order_limit(entitlements: Entitlements) -> None:
    if entitlements.quarterly_order_limit_reached:
        raise quarterly_order_limit_error()


def check_storage_cap(entitlements: Entitlements, *, reserved_bytes: int = 0) -> None:
    cap = entitlements.max_storage_bytes
    if cap > 0 and entitlements.storage_bytes_used + reserved_bytes >= cap:
        raise storage_quota_error()


def require_feature(
    entitlements: Entitlements, feature: str, *, required_plan: str = "base"
) -> None:
    """All product features are unlocked in the 3-knob model."""
    return None


def check_quarterly_cap(entitlements: Entitlements, key: str, used: int) -> None:
    """Only the quarterly accepted-orders knob is enforced now."""
    if key == "max_quarterly_accepted_orders":
        cap = entitlements.limits.get(key)
        if cap is not None and used >= int(cap):
            raise quarterly_order_limit_error()


def check_item_cap(entitlements: Entitlements, active_items: int) -> None:
    """Item counts are not a billing knob."""
    return None
