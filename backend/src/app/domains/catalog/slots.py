from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from typing import Any
from zoneinfo import ZoneInfo

_DAY_ALIASES = {
    "mon": 0, "monday": 0,
    "tue": 1, "tues": 1, "tuesday": 1,
    "wed": 2, "wednesday": 2,
    "thu": 3, "thur": 3, "thurs": 3, "thursday": 3,
    "fri": 4, "friday": 4,
    "sat": 5, "saturday": 5,
    "sun": 6, "sunday": 6,
}


@dataclass(slots=True, frozen=True)
class TimeWindow:
    start: time
    end: time


@dataclass(slots=True, frozen=True)
class Slot:
    starts_at: datetime
    ends_at: datetime
    remaining: int = 1

    def as_dict(self) -> dict[str, Any]:
        return {
            "starts_at": self.starts_at.isoformat(),
            "ends_at": self.ends_at.isoformat(),
            "remaining": self.remaining,
        }


def _parse_time(value: Any) -> time | None:
    if isinstance(value, time):
        return value
    if not isinstance(value, str):
        return None
    text = value.strip()
    for fmt in ("%H:%M", "%H:%M:%S", "%I:%M %p", "%I %p"):
        try:
            return datetime.strptime(text.upper(), fmt).time()
        except ValueError:
            continue
    return None


def _parse_window(value: Any) -> TimeWindow | None:
    if isinstance(value, dict):
        start = _parse_time(value.get("start", value.get("open")))
        end = _parse_time(value.get("end", value.get("close")))
        if start and end and end > start:
            return TimeWindow(start, end)
    if isinstance(value, str) and "-" in value:
        left, _, right = value.partition("-")
        start, end = _parse_time(left), _parse_time(right)
        if start and end and end > start:
            return TimeWindow(start, end)
    if isinstance(value, (list, tuple)) and len(value) == 2:
        start, end = _parse_time(value[0]), _parse_time(value[1])
        if start and end and end > start:
            return TimeWindow(start, end)
    return None


def parse_weekly_hours(raw: Any) -> dict[int, list[TimeWindow]]:
    """Accept the flexible shapes the UI may store.

    Supports `{"mon": {"open": "09:00", "close": "18:00"}}`, day arrays,
    `{"windows": [...]}` wrappers, and numeric day keys 0..6.
    """

    if not isinstance(raw, dict):
        return {}
    if isinstance(raw.get("windows"), list):
        raw = raw["windows"]

    result: dict[int, list[TimeWindow]] = {}
    if isinstance(raw, list):
        for entry in raw:
            if not isinstance(entry, dict):
                continue
            day_value = entry.get("day")
            day = _day_index(day_value)
            if day is None:
                continue
            window = _parse_window(entry)
            if window:
                result.setdefault(day, []).append(window)
        return result

    for key, value in raw.items():
        day = _day_index(key)
        if day is None:
            continue
        windows: list[TimeWindow] = []
        if isinstance(value, dict) and isinstance(value.get("windows"), list):
            for item in value["windows"]:
                window = _parse_window(item)
                if window:
                    windows.append(window)
        elif isinstance(value, list) and value and isinstance(value[0], (dict, list, str)):
            # A bare ``["10:00", "11:00"]`` is a single time window, while a
            # list of dicts/tuples/strings such as ``["09:00-10:00", ...]`` is
            # a collection of windows.
            pair = _parse_window(value)
            if pair is not None:
                windows.append(pair)
            else:
                for item in value:
                    window = _parse_window(item)
                    if window:
                        windows.append(window)
        else:
            window = _parse_window(value)
            if window:
                windows.append(window)
        if windows:
            result[day] = sorted(windows, key=lambda item: item.start)
    return result


def _day_index(value: Any) -> int | None:
    if isinstance(value, int) and 0 <= value <= 6:
        return value
    if isinstance(value, str):
        lowered = value.strip().lower()
        if lowered.isdigit() and 0 <= int(lowered) <= 6:
            return int(lowered)
        return _DAY_ALIASES.get(lowered)
    return None


def generate_available_slots(
    *,
    now: datetime,
    timezone: str,
    weekly_hours: Any,
    duration_mins: int,
    buffer_mins: int = 0,
    max_bookings_per_slot: int = 1,
    lead_time_mins: int = 0,
    max_advance_days: int = 30,
    away_until: datetime | None = None,
    blocked_times: list[tuple[datetime, datetime]] | None = None,
    bookings: list[tuple[datetime, datetime]] | None = None,
    start_date: date | None = None,
    days: int = 14,
) -> list[Slot]:
    """Pure on-the-fly `exact_slot` availability engine (no pre-generated rows)."""

    if duration_mins <= 0:
        return []
    tz = ZoneInfo(timezone)
    now = now.astimezone(tz) if now.tzinfo else now.replace(tzinfo=UTC).astimezone(tz)
    earliest = now + timedelta(minutes=max(lead_time_mins, 0))
    latest = now + timedelta(days=max(max_advance_days, 1))
    if away_until is not None:
        away = away_until.astimezone(tz) if away_until.tzinfo else away_until.replace(tzinfo=UTC)
        earliest = max(earliest, away)
    if earliest >= latest:
        return []

    windows = parse_weekly_hours(weekly_hours)
    if not windows:
        return []

    blocked = [
        (start.astimezone(tz), end.astimezone(tz))
        for start, end in (blocked_times or [])
    ]
    booked = [
        (start.astimezone(tz), end.astimezone(tz))
        for start, end in (bookings or [])
    ]

    step = timedelta(minutes=duration_mins + max(buffer_mins, 0))
    slot_duration = timedelta(minutes=duration_mins)
    horizon_days = max(1, min(days, max_advance_days or days))
    first_day = start_date or earliest.date()
    results: list[Slot] = []

    for offset in range(horizon_days + 1):
        day = first_day + timedelta(days=offset)
        for window in windows.get(day.weekday(), []):
            window_start = datetime.combine(day, window.start, tzinfo=tz)
            window_end = datetime.combine(day, window.end, tzinfo=tz)
            cursor = window_start
            while cursor + slot_duration <= window_end:
                slot_start = cursor
                slot_end = cursor + slot_duration
                cursor = slot_start + step

                if slot_end <= earliest or slot_start >= latest:
                    continue
                if any(
                    slot_start < block_end and slot_end > block_start
                    for block_start, block_end in blocked
                ):
                    continue
                overlap = sum(
                    1
                    for booking_start, booking_end in booked
                    if slot_start < booking_end and slot_end > booking_start
                )
                remaining = max_bookings_per_slot - overlap
                if remaining <= 0:
                    continue
                results.append(Slot(starts_at=slot_start, ends_at=slot_end, remaining=remaining))

    results.sort(key=lambda slot: slot.starts_at)
    return results
