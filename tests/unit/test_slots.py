"""Pure weekly-hours parsing and slot serialisation."""

from __future__ import annotations

from datetime import UTC, datetime, time

from app.domains.catalog.slots import (
    Slot,
    TimeWindow,
    _parse_time,
    _parse_window,
    parse_weekly_hours,
)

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


def test_slot_serialises_isoformat() -> None:
    slot = Slot(
        starts_at=datetime(2026, 6, 1, 9, 0, tzinfo=UTC),
        ends_at=datetime(2026, 6, 1, 9, 30, tzinfo=UTC),
        remaining=2,
    )
    payload = slot.as_dict()
    assert payload["starts_at"].startswith("2026-06-01T09:00")
    assert payload["remaining"] == 2  # noqa: PLR2004


def test_session_end_excludes_the_buffer() -> None:
    from datetime import timedelta

    from app.domains.bookings.service import compute_available_slots

    slots = compute_available_slots(
        now=datetime(2026, 6, 1, 2, 0, tzinfo=UTC),  # 07:30 IST, before opening
        timezone="Asia/Kolkata",
        weekly_hours=HOURS,
        unit_duration_mins=45,
        buffer_mins=15,
        capacity=1,
        days=1,
        max_advance_days=5,
    )
    first = slots[0]
    # The blocked span keeps the buffer; the printed service ends at 45 min.
    assert first.ends_at - first.starts_at == timedelta(minutes=60)
    assert first.session_ends_at is not None
    assert first.session_ends_at - first.starts_at == timedelta(minutes=45)


def test_slot_dict_includes_session_end_only_when_known() -> None:
    start = datetime(2026, 6, 1, 9, 0, tzinfo=UTC)
    without = Slot(starts_at=start, ends_at=start, remaining=1).as_dict()
    assert "session_ends_at" not in without
    with_end = Slot(
        starts_at=start,
        ends_at=start,
        remaining=1,
        session_ends_at=start,
    ).as_dict()
    assert with_end["session_ends_at"].startswith("2026-06-01T09:00")
