"""Pure booking math: variable duration, seats vs consecutive units, capacity."""

from __future__ import annotations

from datetime import datetime
from zoneinfo import ZoneInfo

from app.domains.bookings.service import (
    blocked_span,
    compute_available_slots,
    effective_duration_mins,
    peak_seats,
    rescheduled_service_end,
)

IST = ZoneInfo("Asia/Kolkata")
MONDAY_8AM = datetime(2026, 1, 5, 8, 0, tzinfo=IST)  # Monday
HOURS = {"mon": {"open": "09:00", "close": "13:00"}}


def _starts(**overrides):
    kwargs = {
        "now": MONDAY_8AM,
        "timezone": "Asia/Kolkata",
        "weekly_hours": HOURS,
        "unit_duration_mins": 60,
        "slot_step_minutes": 60,
        "capacity": 1,
        "max_advance_days": 1,
        "days": 1,
    }
    kwargs.update(overrides)
    return [slot.starts_at.strftime("%H:%M") for slot in compute_available_slots(**kwargs)]


def test_effective_duration_prefers_variant_and_adds_modifiers() -> None:
    assert effective_duration_mins(30, None) == 30
    assert effective_duration_mins(30, 60) == 60
    assert effective_duration_mins(30, 60, 15) == 75
    assert effective_duration_mins(None, None) == 0


def test_blocked_span_seats_vs_consecutive() -> None:
    assert blocked_span(unit_duration_mins=30, quantity=2, quantity_mode="seats") == (30, 2)
    assert blocked_span(
        unit_duration_mins=30, quantity=2, quantity_mode="consecutive_duration"
    ) == (60, 1)
    # Buffer applies once, never per booked unit.
    assert blocked_span(
        unit_duration_mins=30, buffer_mins=10, quantity=3, quantity_mode="consecutive_duration"
    ) == (100, 1)


def test_peak_seats_is_half_open_and_capped_by_window() -> None:
    ten = datetime(2026, 1, 5, 10, 0, tzinfo=IST)
    intervals = [
        (ten, ten.replace(hour=11), 1),
        (ten.replace(minute=30), ten.replace(hour=12), 2),
    ]
    assert peak_seats(intervals, ten, ten.replace(hour=11)) == 3
    # A window ending exactly when a booking starts never overlaps it.
    assert peak_seats(intervals, ten.replace(hour=9), ten) == 0


def test_slots_step_through_working_hours() -> None:
    assert _starts() == ["09:00", "10:00", "11:00", "12:00"]


def test_existing_booking_blocks_only_overlapping_starts() -> None:
    starts = _starts(
        bookings=[
            (
                MONDAY_8AM.replace(hour=9, minute=0),
                MONDAY_8AM.replace(hour=10, minute=0),
                1,
            )
        ]
    )
    assert starts == ["10:00", "11:00", "12:00"]


def test_capacity_two_allows_one_more_seat() -> None:
    starts = _starts(
        capacity=2,
        bookings=[
            (
                MONDAY_8AM.replace(hour=9, minute=0),
                MONDAY_8AM.replace(hour=10, minute=0),
                1,
            )
        ],
    )
    assert "09:00" in starts
    slots = compute_available_slots(
        now=MONDAY_8AM,
        timezone="Asia/Kolkata",
        weekly_hours=HOURS,
        unit_duration_mins=60,
        slot_step_minutes=60,
        capacity=2,
        bookings=[
            (
                MONDAY_8AM.replace(hour=9, minute=0),
                MONDAY_8AM.replace(hour=10, minute=0),
                1,
            )
        ],
        days=1,
        max_advance_days=1,
    )
    assert slots[0].remaining == 1


def test_consecutive_duration_consumes_length_not_seats() -> None:
    assert _starts(quantity=2, quantity_mode="consecutive_duration") == ["09:00", "10:00", "11:00"]
    assert _starts(quantity=2, quantity_mode="seats", capacity=1) == []


def test_blocked_time_and_away_until_remove_slots() -> None:
    blocked = _starts(
        blocked_times=[(MONDAY_8AM.replace(hour=10), MONDAY_8AM.replace(hour=11))]
    )
    assert blocked == ["09:00", "11:00", "12:00"]
    away = _starts(away_until=MONDAY_8AM.replace(hour=10, minute=30))
    assert away == ["11:00", "12:00"]


def test_lead_time_rounds_up_to_the_next_step() -> None:
    assert _starts(lead_time_mins=70) == ["10:00", "11:00", "12:00"]


def test_rescheduled_service_end_keeps_service_duration_and_buffer() -> None:
    old_start = MONDAY_8AM.replace(hour=9, minute=0)
    old_service_end = old_start.replace(minute=45)
    old_end = old_start.replace(hour=10, minute=0)  # 15-minute buffer
    new_start = MONDAY_8AM.replace(hour=13, minute=0)
    new_end = new_start.replace(hour=14, minute=0)

    assert rescheduled_service_end(
        old_starts_at=old_start,
        old_ends_at=old_end,
        old_service_ends_at=old_service_end,
        new_starts_at=new_start,
        new_ends_at=new_end,
    ) == new_start.replace(minute=45)


def test_rescheduled_service_end_falls_back_and_clamps_to_new_span() -> None:
    old_start = MONDAY_8AM.replace(hour=9, minute=0)
    old_end = old_start.replace(minute=45)
    new_start = MONDAY_8AM.replace(hour=9, minute=0)
    new_end = new_start.replace(minute=30)

    assert rescheduled_service_end(
        old_starts_at=old_start,
        old_ends_at=old_end,
        old_service_ends_at=None,
        new_starts_at=new_start,
        new_ends_at=new_end,
    ) == new_end
