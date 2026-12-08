"""Pure weekly-hours parsing and on-the-fly slot availability."""

from __future__ import annotations

from datetime import UTC, date, datetime, time

from app.domains.catalog.slots import (
    Slot,
    TimeWindow,
    _parse_time,
    _parse_window,
    generate_available_slots,
    parse_weekly_hours,
)

NOW = datetime(2026, 6, 1, 0, 0, tzinfo=UTC)  # Monday 05:30 IST
MONDAY = date(2026, 6, 1)
HOURS = {"mon": {"open": "09:00", "close": "12:00"}}


def test_parse_time_accepts_common_formats() -> None:
    assert _parse_time("09:30") == time(9, 30)
    assert _parse_time("09:30:15") == time(9, 30, 15)
    assert _parse_time("9:30 AM") == time(9, 30)
    assert _parse_time(time(7, 0)) == time(7, 0)
    assert _parse_time("nonsense") is None
    assert _parse_time(None) is None


def test_parse_window_shapes() -> None:
    assert _parse_window({"open": "09:00", "close": "17:00"}) == TimeWindow(time(9), time(17))
    assert _parse_window("09:00-17:00") == TimeWindow(time(9), time(17))
    assert _parse_window(["09:00", "17:00"]) == TimeWindow(time(9), time(17))
    assert _parse_window({"open": "17:00", "close": "09:00"}) is None


def test_parse_weekly_hours_mapping_shape() -> None:
    parsed = parse_weekly_hours(HOURS)
    assert parsed[0] == [TimeWindow(time(9), time(12))]
    assert parsed.get(1, []) == []


def test_parse_weekly_hours_list_and_wrapper_shapes() -> None:
    wrapped = parse_weekly_hours(
        {"windows": [{"day": "monday", "open": "09:00", "close": "17:00"}]}
    )
    assert wrapped[0] == [TimeWindow(time(9), time(17))]

    numeric = parse_weekly_hours({"0": "09:00-10:00", "5": ["10:00", "11:00"]})
    assert numeric[0] == [TimeWindow(time(9), time(10))]
    assert numeric[5] == [TimeWindow(time(10), time(11))]


def test_parse_weekly_hours_ignores_garbage() -> None:
    assert parse_weekly_hours(None) == {}
    assert parse_weekly_hours({"funday": "09:00-10:00"}) == {}
    assert parse_weekly_hours({"mon": {"open": "12:00", "close": "09:00"}}) == {}


def test_full_day_generates_back_to_back_slots() -> None:
    slots = generate_available_slots(
        now=NOW,
        timezone="Asia/Kolkata",
        weekly_hours=HOURS,
        duration_mins=30,
        start_date=MONDAY,
        days=0,
    )
    assert len(slots) == 6  # noqa: PLR2004
    assert slots[0].starts_at.hour == 9  # noqa: PLR2004
    assert slots[-1].ends_at.hour == 12  # noqa: PLR2004
    assert all(slot.remaining == 1 for slot in slots)


def test_buffer_pushes_slots_apart() -> None:
    slots = generate_available_slots(
        now=NOW,
        timezone="Asia/Kolkata",
        weekly_hours=HOURS,
        duration_mins=30,
        buffer_mins=15,
        start_date=MONDAY,
        days=0,
    )
    assert len(slots) == 4  # noqa: PLR2004


def test_invalid_duration_and_empty_hours() -> None:
    assert (
        generate_available_slots(
            now=NOW,
            timezone="Asia/Kolkata",
            weekly_hours=HOURS,
            duration_mins=0,
            start_date=MONDAY,
            days=0,
        )
        == []
    )
    assert (
        generate_available_slots(
            now=NOW,
            timezone="Asia/Kolkata",
            weekly_hours={},
            duration_mins=30,
            start_date=MONDAY,
            days=0,
        )
        == []
    )


def test_lead_time_filters_early_slots() -> None:
    slots = generate_available_slots(
        now=datetime(2026, 6, 1, 4, 0, tzinfo=UTC),  # 09:30 IST
        timezone="Asia/Kolkata",
        weekly_hours=HOURS,
        duration_mins=30,
        start_date=MONDAY,
        days=0,
    )
    assert slots[0].starts_at.hour == 9  # noqa: PLR2004
    assert slots[0].starts_at.minute == 30  # noqa: PLR2004


def test_bookings_reduce_remaining_and_skip_when_full() -> None:
    booking = (
        datetime(2026, 6, 1, 3, 30, tzinfo=UTC),
        datetime(2026, 6, 1, 4, 0, tzinfo=UTC),
    )
    single = generate_available_slots(
        now=NOW,
        timezone="Asia/Kolkata",
        weekly_hours=HOURS,
        duration_mins=30,
        start_date=MONDAY,
        days=0,
        bookings=[booking],
    )
    assert len(single) == 5  # noqa: PLR2004

    shared = generate_available_slots(
        now=NOW,
        timezone="Asia/Kolkata",
        weekly_hours=HOURS,
        duration_mins=30,
        max_bookings_per_slot=2,
        start_date=MONDAY,
        days=0,
        bookings=[booking],
    )
    assert len(shared) == 6  # noqa: PLR2004
    assert shared[0].remaining == 1  # noqa: PLR2004


def test_blocked_times_are_excluded() -> None:
    slots = generate_available_slots(
        now=NOW,
        timezone="Asia/Kolkata",
        weekly_hours=HOURS,
        duration_mins=30,
        start_date=MONDAY,
        days=0,
        blocked_times=[
            (
                datetime(2026, 6, 1, 5, 30, tzinfo=UTC),
                datetime(2026, 6, 1, 6, 30, tzinfo=UTC),
            )
        ],
    )
    assert len(slots) == 4  # noqa: PLR2004


def test_away_until_delays_earliest_slot() -> None:
    slots = generate_available_slots(
        now=NOW,
        timezone="Asia/Kolkata",
        weekly_hours=HOURS,
        duration_mins=30,
        start_date=MONDAY,
        days=0,
        away_until=datetime(2026, 6, 1, 4, 0, tzinfo=UTC),
    )
    assert slots[0].starts_at.hour == 9  # noqa: PLR2004
    assert slots[0].starts_at.minute == 30  # noqa: PLR2004


def test_slot_serialises_isoformat() -> None:
    slot = Slot(
        starts_at=datetime(2026, 6, 1, 9, 0, tzinfo=UTC),
        ends_at=datetime(2026, 6, 1, 9, 30, tzinfo=UTC),
        remaining=2,
    )
    payload = slot.as_dict()
    assert payload["starts_at"].startswith("2026-06-01T09:00")
    assert payload["remaining"] == 2  # noqa: PLR2004
