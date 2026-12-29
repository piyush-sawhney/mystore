"""Generic booking layer: dynamic slots, variable duration, shared capacity.

The existing `slot_bookings` ledger is the source of truth for appointments;
`booking_resources` adds schedule/capacity pools on top. Nothing here
pre-generates empty slot rows: availability is swept on demand from working
hours minus active bookings and blocked windows.
"""

from __future__ import annotations

import uuid
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from typing import Any
from zoneinfo import ZoneInfo

from psycopg import AsyncConnection
from psycopg.errors import UniqueViolation

from app.db.context import public_storefront_transaction
from app.domains.catalog.slots import Slot, parse_weekly_hours
from app.errors import AppError
from app.security import new_uuid7

_ZERO_UUID = uuid.UUID(int=0)


# ---------------------------------------------------------------------------
# Pure math (unit tested without a database).
# ---------------------------------------------------------------------------
def effective_duration_mins(
    item_duration: int | None,
    variant_duration: int | None,
    modifier_extra_mins: int = 0,
) -> int:
    """COALESCE(variant, item) + sum(add-on extras)."""
    base = variant_duration if variant_duration is not None else item_duration
    return max(0, int(base or 0)) + max(0, int(modifier_extra_mins or 0))


def blocked_span(
    *,
    unit_duration_mins: int,
    buffer_mins: int = 0,
    quantity: int | Decimal = 1,
    quantity_mode: str = "seats",
) -> tuple[int, int]:
    """Return (blocked_minutes, seats_needed) for one order line.

    seats: quantity books concurrent spots in the same window.
    consecutive_duration: quantity books back-to-back units, one seat.
    The buffer applies once after the whole service, never per unit.
    """
    qty = max(1, int(quantity))
    unit = max(0, int(unit_duration_mins))
    buffer = max(0, int(buffer_mins))
    if quantity_mode == "consecutive_duration":
        return unit * qty + buffer, 1
    return unit + buffer, qty


def peak_seats(
    intervals: list[tuple[datetime, datetime, int]],
    window_start: datetime,
    window_end: datetime,
) -> int:
    """Highest concurrent seats inside [window_start, window_end)."""
    events: list[tuple[datetime, int]] = []
    for start, end, seats in intervals:
        low = max(start, window_start)
        high = min(end, window_end)
        if low >= high:
            continue
        events.append((low, max(0, int(seats))))
        events.append((high, -max(0, int(seats))))
    # At the same instant an ending interval frees seats before a new one
    # takes them, so half-open ranges never double count.
    events.sort(key=lambda entry: (entry[0], entry[1]))
    running = peak = 0
    for _, delta in events:
        running += delta
        peak = max(peak, running)
    return peak


def _round_up_to_step(moment: datetime, anchor: datetime, step: timedelta) -> datetime:
    if moment <= anchor:
        return anchor
    delta = moment - anchor
    steps = -(-delta // step)  # ceil division
    return anchor + steps * step


def rescheduled_service_end(
    *,
    old_starts_at: datetime,
    old_ends_at: datetime,
    old_service_ends_at: datetime | None,
    new_starts_at: datetime,
    new_ends_at: datetime,
) -> datetime:
    """Keep the real service duration when a booking moves.

    The blocked span includes the cleanup buffer, so moving only ``ends_at``
    would otherwise leave ``service_ends_at`` pointing at the old time. The
    service duration is taken from the old row and clamped to the new blocked
    span.
    """

    old_service_end = old_service_ends_at or old_ends_at
    service_span = old_service_end - old_starts_at
    if service_span <= timedelta(0):
        service_span = old_ends_at - old_starts_at
    candidate = new_starts_at + service_span
    if candidate <= new_starts_at:
        candidate = new_ends_at
    return min(candidate, new_ends_at)


def compute_available_slots(
    *,
    now: datetime,
    timezone: str,
    weekly_hours: Any,
    unit_duration_mins: int,
    buffer_mins: int = 0,
    quantity: int | Decimal = 1,
    quantity_mode: str = "seats",
    capacity: int = 1,
    slot_step_minutes: int = 15,
    lead_time_mins: int = 0,
    max_advance_days: int = 60,
    away_until: datetime | None = None,
    blocked_times: list[tuple[datetime, datetime]] | None = None,
    bookings: list[tuple[datetime, datetime, int]] | None = None,
    start_date: date | None = None,
    days: int = 14,
) -> list[Slot]:
    """Sweep working windows for bookable starts (no pre-generated rows)."""
    span_mins, seats_needed = blocked_span(
        unit_duration_mins=unit_duration_mins,
        buffer_mins=buffer_mins,
        quantity=quantity,
        quantity_mode=quantity_mode,
    )
    if span_mins <= 0:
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

    blocked = [(start.astimezone(tz), end.astimezone(tz)) for start, end in (blocked_times or [])]
    booked = [
        (start.astimezone(tz), end.astimezone(tz), max(1, int(seats)))
        for start, end, seats in (bookings or [])
    ]
    span = timedelta(minutes=span_mins)
    service_span = timedelta(minutes=max(0, span_mins - max(int(buffer_mins), 0)))
    step = timedelta(minutes=max(1, slot_step_minutes))
    horizon = max(1, min(days, max_advance_days or days))
    first_day = start_date or earliest.date()

    results: list[Slot] = []
    for offset in range(horizon + 1):
        day = first_day + timedelta(days=offset)
        for window in windows.get(day.weekday(), []):
            window_start = datetime.combine(day, window.start, tzinfo=tz)
            window_end = datetime.combine(day, window.end, tzinfo=tz)
            cursor = _round_up_to_step(max(window_start, earliest), window_start, step)
            while cursor + span <= window_end:
                slot_start = cursor
                slot_end = slot_start + span
                cursor += step
                if slot_start >= latest:
                    continue
                if any(
                    slot_start < block_end and slot_end > block_start
                    for block_start, block_end in blocked
                ):
                    continue
                remaining = capacity - peak_seats(booked, slot_start, slot_end)
                if remaining < seats_needed:
                    continue
                results.append(
                    Slot(
                        starts_at=slot_start,
                        ends_at=slot_end,
                        remaining=remaining,
                        session_ends_at=slot_start + service_span,
                    )
                )

    results.sort(key=lambda slot: slot.starts_at)
    return results


# ---------------------------------------------------------------------------
# Resource pools.
# ---------------------------------------------------------------------------
async def ensure_default_resource(
    conn: AsyncConnection, merchant_id: uuid.UUID, *, create: bool = True
) -> dict[str, Any]:
    """The invisible solo pool: created on first exact-slot save, never shown."""
    row = await (
        await conn.execute(
            "SELECT * FROM booking_resources WHERE merchant_id = %s AND is_active = true "
            "ORDER BY created_at ASC, id ASC LIMIT 1",
            (merchant_id,),
        )
    ).fetchone()
    if row is not None:
        return dict(row)
    if not create:
        # Public read paths must never write; a shop with no pool simply has
        # no resource-scoped bookings yet.
        return {
            "id": None,
            "merchant_id": merchant_id,
            "name": "Main Schedule",
            "max_capacity": 1,
            "slot_step_minutes": 15,
            "weekly_hours_override": None,
            "is_active": True,
        }
    try:
        row = await (
            await conn.execute(
                "INSERT INTO booking_resources (id, merchant_id, name) "
                "VALUES (%s, %s, 'Main Schedule') "
                "ON CONFLICT (merchant_id, name) DO NOTHING RETURNING *",
                (new_uuid7(), merchant_id),
            )
        ).fetchone()
    except UniqueViolation:
        row = None
    if row is None:
        row = await (
            await conn.execute(
                "SELECT * FROM booking_resources WHERE merchant_id = %s "
                "ORDER BY created_at ASC, id ASC LIMIT 1",
                (merchant_id,),
            )
        ).fetchone()
    return dict(row)


async def _lock_resource(
    conn: AsyncConnection,
    merchant_id: uuid.UUID,
    resource_id: uuid.UUID | None,
    *,
    create: bool = False,
) -> dict[str, Any]:
    if resource_id is None:
        resource = await ensure_default_resource(conn, merchant_id, create=create)
        resource_id = resource["id"]
    if resource_id is None:
        raise AppError(
            409,
            "RESOURCE_UNAVAILABLE",
            "Schedule unavailable",
            "This shop has no schedule set up yet.",
        )
    row = await (
        await conn.execute(
            "SELECT * FROM booking_resources WHERE merchant_id = %s AND id = %s "
            "AND is_active = true",
            (merchant_id, resource_id),
        )
    ).fetchone()
    if row is None:
        raise AppError(
            409, "RESOURCE_UNAVAILABLE", "Schedule unavailable", "Pick another schedule."
        )
    # Advisory locks work in public RLS contexts too (FOR UPDATE would need an
    # UPDATE policy). One transaction per resource pool serializes capacity.
    await conn.execute(
        "SELECT pg_advisory_xact_lock(hashtext(%s))",
        (f"booking-resource:{resource_id}",),
    )
    row = await (
        await conn.execute(
            "SELECT * FROM booking_resources WHERE merchant_id = %s AND id = %s",
            (merchant_id, resource_id),
        )
    ).fetchone()
    return dict(row)


async def list_resources(conn: AsyncConnection, merchant_id: uuid.UUID) -> list[dict[str, Any]]:
    rows = await (
        await conn.execute(
            "SELECT * FROM booking_resources WHERE merchant_id = %s ORDER BY created_at, id",
            (merchant_id,),
        )
    ).fetchall()
    return [dict(row) for row in rows]


# ---------------------------------------------------------------------------
# Atomic capacity checks.
# ---------------------------------------------------------------------------
async def _active_intervals(
    conn: AsyncConnection,
    merchant_id: uuid.UUID,
    resource_id: uuid.UUID,
    starts_at: datetime,
    ends_at: datetime,
    *,
    exclude_booking_id: uuid.UUID | None = None,
) -> list[tuple[datetime, datetime, int]]:
    rows = await (
        await conn.execute(
            """
            SELECT starts_at, ends_at, seats_booked
              FROM slot_bookings
             WHERE merchant_id = %s AND resource_id = %s
               AND timing_mode = 'exact_slot'
               AND booking_status IN ('soft_held', 'confirmed')
               AND slot_range && tstzrange(%s, %s, '[)')
               AND id <> %s
            """,
            (merchant_id, resource_id, starts_at, ends_at, exclude_booking_id or _ZERO_UUID),
        )
    ).fetchall()
    return [(row["starts_at"], row["ends_at"], int(row["seats_booked"])) for row in rows]


async def _assert_no_block(
    conn: AsyncConnection,
    merchant_id: uuid.UUID,
    resource_id: uuid.UUID,
    starts_at: datetime,
    ends_at: datetime,
) -> None:
    row = await (
        await conn.execute(
            """
            SELECT 1 FROM merchant_blocked_times
             WHERE merchant_id = %s
               AND (resource_id IS NULL OR resource_id = %s)
               AND blocked_range && tstzrange(%s, %s, '[)')
             LIMIT 1
            """,
            (merchant_id, resource_id, starts_at, ends_at),
        )
    ).fetchone()
    if row is not None:
        raise AppError(
            409,
            "SLOT_UNAVAILABLE",
            "Slot unavailable",
            "That time is blocked or already full. Pick another.",
        )


async def book_slot_atomic(
    conn: AsyncConnection,
    *,
    merchant_id: uuid.UUID,
    order_id: uuid.UUID,
    order_item_id: uuid.UUID,
    catalog_item_id: uuid.UUID | None,
    variant_id: uuid.UUID | None,
    starts_at: datetime,
    ends_at: datetime,
    seats_needed: int = 1,
    confirmed: bool = False,
    resource_id: uuid.UUID | None = None,
    service_ends_at: datetime | None = None,
) -> uuid.UUID:
    if ends_at <= starts_at:
        raise AppError(422, "SLOT_INVALID", "Invalid slot", "Choose a valid time.")
    resource = await _lock_resource(conn, merchant_id, resource_id)
    await _assert_no_block(conn, merchant_id, resource["id"], starts_at, ends_at)
    intervals = await _active_intervals(conn, merchant_id, resource["id"], starts_at, ends_at)
    if (
        peak_seats(intervals, starts_at, ends_at) + max(1, int(seats_needed))
        > int(resource["max_capacity"])
    ):
        raise AppError(
            409,
            "SLOT_UNAVAILABLE",
            "Slot just filled",
            "Someone else grabbed this slot. Pick another time.",
        )
    row = await (
        await conn.execute(
            """
            INSERT INTO slot_bookings
                (merchant_id, order_id, order_item_id, catalog_item_id, variant_id,
                 resource_id, seats_booked, timing_mode, starts_at, ends_at,
                 booking_status, service_ends_at)
            VALUES (%s, %s, %s, %s, %s, %s, %s, 'exact_slot', %s, %s, %s, %s)
            RETURNING id
            """,
            (
                merchant_id,
                order_id,
                order_item_id,
                catalog_item_id,
                variant_id,
                resource["id"],
                max(1, int(seats_needed)),
                starts_at,
                ends_at,
                "confirmed" if confirmed else "soft_held",
                service_ends_at,
            ),
        )
    ).fetchone()
    return row["id"]


async def assert_requested_slot(
    conn: AsyncConnection,
    *,
    merchant_id: uuid.UUID,
    item: dict[str, Any],
    starts_at: datetime,
    timezone: str,
    now: datetime | None = None,
) -> None:
    """Reject times the slot picker would never offer.

    `book_slot_atomic` already guards blocked windows and capacity races; this
    check adds opening hours, step alignment, lead time, max advance and away
    mode so a crafted request cannot book 3 am.
    """
    resource: dict[str, Any] | None = None
    if item.get("resource_id"):
        row = await (
            await conn.execute(
                "SELECT * FROM booking_resources WHERE merchant_id = %s AND id = %s",
                (merchant_id, item["resource_id"]),
            )
        ).fetchone()
        if row is None or not row["is_active"]:
            raise AppError(
                409,
                "RESOURCE_UNAVAILABLE",
                "Schedule unavailable",
                "This appointment book is no longer accepting bookings.",
            )
        resource = dict(row)
    else:
        resource = await ensure_default_resource(conn, merchant_id, create=False)
    if resource.get("id") is None:
        raise AppError(
            409, "SLOT_UNAVAILABLE", "Schedule unavailable", "Set up your schedule first."
        )

    storefront = await (
        await conn.execute(
            "SELECT weekly_hours, away_until FROM merchant_storefronts WHERE merchant_id = %s",
            (merchant_id,),
        )
    ).fetchone()

    tz = ZoneInfo(timezone)
    local_start = starts_at.astimezone(tz)
    day = local_start.date()
    day_start = datetime.combine(day, datetime.min.time(), tzinfo=tz)
    horizon_end = day_start + timedelta(days=1)
    booking_rows = await (
        await conn.execute(
            """
            SELECT starts_at, ends_at, seats_booked
              FROM slot_bookings
             WHERE merchant_id = %s AND resource_id = %s
               AND timing_mode = 'exact_slot'
               AND booking_status IN ('soft_held', 'confirmed')
               AND starts_at < %s AND ends_at > %s
            """,
            (merchant_id, resource["id"], horizon_end, day_start),
        )
    ).fetchall()
    block_rows = await (
        await conn.execute(
            """
            SELECT starts_at, ends_at FROM merchant_blocked_times
             WHERE merchant_id = %s
               AND (resource_id IS NULL OR resource_id = %s)
               AND starts_at < %s AND ends_at > %s
            """,
            (merchant_id, resource["id"], horizon_end, day_start),
        )
    ).fetchall()

    slots = compute_available_slots(
        now=now or datetime.now(UTC),
        timezone=timezone,
        weekly_hours=resource.get("weekly_hours_override")
        or (storefront["weekly_hours"] if storefront else None),
        unit_duration_mins=int(item.get("duration_mins_snapshot") or 0),
        buffer_mins=int(item.get("buffer_mins") or 0),
        quantity=item.get("qty") or 1,
        quantity_mode=item.get("quantity_mode") or "seats",
        capacity=int(resource["max_capacity"]),
        slot_step_minutes=int(resource["slot_step_minutes"]),
        lead_time_mins=int(item.get("lead_time_mins") or 0),
        max_advance_days=int(item.get("max_advance_days") or 60),
        away_until=storefront["away_until"] if storefront else None,
        blocked_times=[(row["starts_at"], row["ends_at"]) for row in block_rows],
        bookings=[
            (row["starts_at"], row["ends_at"], int(row["seats_booked"]))
            for row in booking_rows
        ],
        start_date=day,
        days=1,
    )
    if not any(slot.starts_at == local_start for slot in slots):
        raise AppError(
            409,
            "SLOT_UNAVAILABLE",
            "Slot unavailable",
            "That time is outside opening hours or already taken. Pick another.",
        )


async def reactivate_order_slots(
    conn: AsyncConnection,
    *,
    merchant_id: uuid.UUID,
    order_id: uuid.UUID,
    confirmed: bool,
) -> int:
    """Re-acquire released slots for a restored order.

    Exact-slot rows are checked against the current resource capacity before
    they become active again, so restoring an order can never double-book a
    slot that was taken while it was cancelled.
    """
    rows = await (
        await conn.execute(
            """
            SELECT id, resource_id, timing_mode, starts_at, ends_at, seats_booked
              FROM slot_bookings
             WHERE merchant_id = %s AND order_id = %s
               AND booking_status = 'released'
             ORDER BY resource_id NULLS FIRST, starts_at NULLS FIRST, id
            """,
            (merchant_id, order_id),
        )
    ).fetchall()
    status = "confirmed" if confirmed else "soft_held"
    for row in rows:
        if (
            row["timing_mode"] == "exact_slot"
            and row["starts_at"] is not None
            and row["ends_at"] is not None
        ):
            resource = await _lock_resource(conn, merchant_id, row["resource_id"])
            await _assert_no_block(
                conn, merchant_id, resource["id"], row["starts_at"], row["ends_at"]
            )
            intervals = await _active_intervals(
                conn,
                merchant_id,
                resource["id"],
                row["starts_at"],
                row["ends_at"],
                exclude_booking_id=row["id"],
            )
            if (
                peak_seats(intervals, row["starts_at"], row["ends_at"])
                + max(1, int(row["seats_booked"]))
                > int(resource["max_capacity"])
            ):
                raise AppError(
                    409,
                    "SLOT_UNAVAILABLE",
                    "Slot no longer available",
                    "The booking slot for this order was taken. Free the slot and try again.",
                )
            await conn.execute(
                """
                UPDATE slot_bookings
                   SET booking_status = %s,
                       resource_id = COALESCE(resource_id, %s)
                 WHERE id = %s
                """,
                (status, resource["id"], row["id"]),
            )
        else:
            await conn.execute(
                "UPDATE slot_bookings SET booking_status = %s WHERE id = %s",
                (status, row["id"]),
            )
    return len(rows)


async def _assert_reschedule_fits_schedule(
    conn: AsyncConnection,
    *,
    merchant_id: uuid.UUID,
    booking: dict[str, Any],
    resource: dict[str, Any],
    starts_at: datetime,
    ends_at: datetime,
    service_ends_at: datetime,
) -> None:
    """Apply the same opening-hours/step/lead/away rules as a fresh booking."""

    merchant = await (
        await conn.execute("SELECT timezone FROM merchants WHERE id = %s", (merchant_id,))
    ).fetchone()
    timezone = (merchant["timezone"] if merchant else None) or "Asia/Kolkata"
    tz = ZoneInfo(timezone)
    local_start = starts_at.astimezone(tz)
    day = local_start.date()
    day_start = datetime.combine(day, datetime.min.time(), tzinfo=tz)
    horizon_end = day_start + timedelta(days=1)

    storefront = await (
        await conn.execute(
            "SELECT weekly_hours, away_until FROM merchant_storefronts WHERE merchant_id = %s",
            (merchant_id,),
        )
    ).fetchone()
    item = None
    if booking.get("catalog_item_id"):
        item = await (
            await conn.execute(
                "SELECT lead_time_mins, max_advance_days FROM catalog_items "
                "WHERE merchant_id = %s AND id = %s",
                (merchant_id, booking["catalog_item_id"]),
            )
        ).fetchone()

    booking_rows = await (
        await conn.execute(
            """
            SELECT starts_at, ends_at, seats_booked
              FROM slot_bookings
             WHERE merchant_id = %s AND resource_id = %s
               AND timing_mode = 'exact_slot'
               AND booking_status IN ('soft_held', 'confirmed')
               AND starts_at < %s AND ends_at > %s
               AND id <> %s
            """,
            (merchant_id, resource["id"], horizon_end, day_start, booking["id"]),
        )
    ).fetchall()
    block_rows = await (
        await conn.execute(
            """
            SELECT starts_at, ends_at FROM merchant_blocked_times
             WHERE merchant_id = %s
               AND (resource_id IS NULL OR resource_id = %s)
               AND starts_at < %s AND ends_at > %s
            """,
            (merchant_id, resource["id"], horizon_end, day_start),
        )
    ).fetchall()

    service_mins = max(1, int((service_ends_at - starts_at).total_seconds() // 60))
    buffer_mins = max(0, int((ends_at - service_ends_at).total_seconds() // 60))
    slots = compute_available_slots(
        now=datetime.now(UTC),
        timezone=timezone,
        weekly_hours=resource.get("weekly_hours_override")
        or (storefront["weekly_hours"] if storefront else None),
        unit_duration_mins=service_mins,
        buffer_mins=buffer_mins,
        quantity=max(1, int(booking["seats_booked"] or 1)),
        quantity_mode="seats",
        capacity=int(resource["max_capacity"]),
        slot_step_minutes=int(resource["slot_step_minutes"]),
        lead_time_mins=int((item or {}).get("lead_time_mins") or 0),
        max_advance_days=int((item or {}).get("max_advance_days") or 60),
        away_until=storefront["away_until"] if storefront else None,
        blocked_times=[(row["starts_at"], row["ends_at"]) for row in block_rows],
        bookings=[
            (row["starts_at"], row["ends_at"], int(row["seats_booked"]))
            for row in booking_rows
        ],
        start_date=day,
        days=1,
    )
    if not any(slot.starts_at == local_start for slot in slots):
        raise AppError(
            409,
            "SLOT_UNAVAILABLE",
            "Slot unavailable",
            "That time is outside opening hours or already taken. Pick another.",
        )


async def reschedule_slot_atomic(
    conn: AsyncConnection,
    *,
    merchant_id: uuid.UUID,
    booking_id: uuid.UUID,
    starts_at: datetime,
    ends_at: datetime,
    service_ends_at: datetime | None = None,
) -> dict[str, Any]:
    booking = await (
        await conn.execute(
            "SELECT * FROM slot_bookings WHERE merchant_id = %s AND id = %s FOR UPDATE",
            (merchant_id, booking_id),
        )
    ).fetchone()
    if booking is None:
        raise AppError(404, "BOOKING_NOT_FOUND", "Booking not found", "It may have been removed.")
    if booking["timing_mode"] != "exact_slot":
        raise AppError(422, "BOOKING_NOT_RESCHEDULABLE", "No time slot", "This line has no slot.")
    if booking["booking_status"] not in ("soft_held", "confirmed"):
        raise AppError(
            409,
            "BOOKING_NOT_ACTIVE",
            "Booking is not active",
            "This appointment was released. Create a new booking instead.",
        )
    if ends_at <= starts_at:
        raise AppError(422, "SLOT_INVALID", "Invalid slot", "Choose a valid time.")
    if service_ends_at is not None and not (starts_at < service_ends_at <= ends_at):
        raise AppError(422, "SLOT_INVALID", "Invalid slot", "Choose a valid time.")
    resolved_service_end = service_ends_at or rescheduled_service_end(
        old_starts_at=booking["starts_at"],
        old_ends_at=booking["ends_at"],
        old_service_ends_at=booking.get("service_ends_at"),
        new_starts_at=starts_at,
        new_ends_at=ends_at,
    )
    resource = await _lock_resource(conn, merchant_id, booking["resource_id"])
    await _assert_no_block(conn, merchant_id, resource["id"], starts_at, ends_at)
    intervals = await _active_intervals(
        conn,
        merchant_id,
        resource["id"],
        starts_at,
        ends_at,
        exclude_booking_id=booking_id,
    )
    if (
        peak_seats(intervals, starts_at, ends_at) + int(booking["seats_booked"])
        > int(resource["max_capacity"])
    ):
        raise AppError(
            409,
            "SLOT_UNAVAILABLE",
            "Slot just filled",
            "Someone else grabbed this slot. Pick another time.",
        )
    await _assert_reschedule_fits_schedule(
        conn,
        merchant_id=merchant_id,
        booking=dict(booking),
        resource=resource,
        starts_at=starts_at,
        ends_at=ends_at,
        service_ends_at=resolved_service_end,
    )
    row = await (
        await conn.execute(
            """
            UPDATE slot_bookings
               SET starts_at = %s, ends_at = %s, service_ends_at = %s
             WHERE merchant_id = %s AND id = %s
            RETURNING *
            """,
            (starts_at, ends_at, resolved_service_end, merchant_id, booking_id),
        )
    ).fetchone()
    return {key: value for key, value in dict(row).items() if key != "slot_range"}


async def _lock_all_resources(conn: AsyncConnection, merchant_id: uuid.UUID) -> None:
    """Serialize a shop-wide block against bookings in every appointment book."""

    rows = await (
        await conn.execute(
            "SELECT id FROM booking_resources "
            "WHERE merchant_id = %s AND is_active = true ORDER BY id",
            (merchant_id,),
        )
    ).fetchall()
    for row in rows:
        await conn.execute(
            "SELECT pg_advisory_xact_lock(hashtext(%s))",
            (f"booking-resource:{row['id']}",),
        )


async def block_time_atomic(
    conn: AsyncConnection,
    *,
    merchant_id: uuid.UUID,
    starts_at: datetime,
    ends_at: datetime,
    note: str | None = None,
    resource_id: uuid.UUID | None = None,
    created_by: uuid.UUID | None = None,
) -> uuid.UUID:
    if ends_at <= starts_at:
        raise AppError(422, "BLOCK_INVALID", "Invalid time", "End must be after start.")
    target_resource_id: uuid.UUID | None
    if resource_id is None:
        # NULL means shop-wide; match the existing blocked-time convention so
        # every appointment book hides the window.
        await _lock_all_resources(conn, merchant_id)
        conflict = await (
            await conn.execute(
                """
                SELECT 1 FROM slot_bookings
                 WHERE merchant_id = %s
                   AND timing_mode = 'exact_slot'
                   AND booking_status IN ('soft_held', 'confirmed')
                   AND starts_at < %s AND ends_at > %s
                 LIMIT 1
                """,
                (merchant_id, ends_at, starts_at),
            )
        ).fetchone()
        if conflict is not None:
            raise AppError(
                409,
                "SLOT_UNAVAILABLE",
                "Time already booked",
                "Reschedule or release those bookings first.",
            )
        target_resource_id = None
    else:
        resource = await _lock_resource(conn, merchant_id, resource_id, create=True)
        intervals = await _active_intervals(conn, merchant_id, resource["id"], starts_at, ends_at)
        if intervals:
            raise AppError(
                409,
                "SLOT_UNAVAILABLE",
                "Time already booked",
                "Reschedule or release those bookings first.",
            )
        target_resource_id = resource["id"]
    row = await (
        await conn.execute(
            """
            INSERT INTO merchant_blocked_times
                (merchant_id, resource_id, starts_at, ends_at, reason, created_by)
            VALUES (%s, %s, %s, %s, %s, %s)
            RETURNING id
            """,
            (merchant_id, target_resource_id, starts_at, ends_at, note, created_by),
        )
    ).fetchone()
    return row["id"]


async def release_order_slots(conn: AsyncConnection, order_id: uuid.UUID) -> int:
    cursor = await conn.execute(
        "UPDATE slot_bookings SET booking_status = 'released' "
        "WHERE order_id = %s AND booking_status IN ('soft_held', 'confirmed')",
        (order_id,),
    )
    return cursor.rowcount or 0


# ---------------------------------------------------------------------------
# Read models.
# ---------------------------------------------------------------------------
async def public_item_slots(
    conn: AsyncConnection,
    *,
    merchant_id: uuid.UUID,
    item: dict[str, Any],
    storefront: dict[str, Any],
    timezone: str,
    variant_id: uuid.UUID | None,
    modifier_ids: list[uuid.UUID] | None,
    qty: int,
    start_date: date | None,
    days: int,
    now: datetime | None = None,
) -> dict[str, Any]:
    variant_duration = None
    if variant_id is not None:
        variant = await (
            await conn.execute(
                "SELECT duration_mins FROM catalog_item_variants "
                "WHERE merchant_id = %s AND item_id = %s AND id = %s AND is_active",
                (merchant_id, item["id"], variant_id),
            )
        ).fetchone()
        if variant is None:
            raise AppError(404, "VARIANT_NOT_FOUND", "Option unavailable", "Choose another option.")
        variant_duration = variant["duration_mins"]

    modifier_extra = 0
    if modifier_ids:
        row = await (
            await conn.execute(
                """
                SELECT COALESCE(SUM(o.extra_duration_mins), 0) AS extra
                  FROM catalog_modifier_options o
                  JOIN catalog_item_modifier_groups g
                    ON g.group_id = o.group_id AND g.item_id = %s
                 WHERE o.merchant_id = %s AND o.id = ANY(%s)
                """,
                (item["id"], merchant_id, modifier_ids),
            )
        ).fetchone()
        modifier_extra = int(row["extra"] if row else 0)

    unit_duration = effective_duration_mins(item["duration_mins"], variant_duration, modifier_extra)
    max_qty = item.get("max_qty_per_order")
    quantity = max(1, min(int(qty or 1), int(max_qty or 100)))
    resource = await ensure_default_resource(conn, merchant_id, create=False)
    if item.get("resource_id"):
        row = await (
            await conn.execute(
                "SELECT * FROM booking_resources WHERE merchant_id = %s AND id = %s",
                (merchant_id, item["resource_id"]),
            )
        ).fetchone()
        if row is not None:
            if not row["is_active"]:
                # A deactivated book must never advertise slots that booking
                # would reject. The item stays attached until moved.
                return {
                    "item_id": item["id"],
                    "timezone": timezone,
                    "resource_id": row["id"],
                    "duration_mins": unit_duration,
                    "quantity": quantity,
                    "quantity_mode": item.get("quantity_mode") or "seats",
                    "slots": [],
                }
            resource = dict(row)

    tz = ZoneInfo(timezone)
    first_day = start_date or datetime.now(tz).date()
    day_start = datetime.combine(first_day, datetime.min.time(), tzinfo=tz)
    horizon_end = day_start + timedelta(days=max(days, 1) + 2)

    booking_rows = await (
        await conn.execute(
            """
            SELECT starts_at, ends_at, seats_booked
              FROM slot_bookings
             WHERE merchant_id = %s AND resource_id = %s
               AND timing_mode = 'exact_slot'
               AND booking_status IN ('soft_held', 'confirmed')
               AND starts_at < %s AND ends_at > %s
            """,
            (merchant_id, resource["id"], horizon_end, day_start),
        )
    ).fetchall()
    block_rows = await (
        await conn.execute(
            """
            SELECT starts_at, ends_at FROM merchant_blocked_times
             WHERE merchant_id = %s
               AND (resource_id IS NULL OR resource_id = %s)
               AND starts_at < %s AND ends_at > %s
            """,
            (merchant_id, resource["id"], horizon_end, day_start),
        )
    ).fetchall()

    slots = compute_available_slots(
        now=now or datetime.now(UTC),
        timezone=timezone,
        weekly_hours=resource.get("weekly_hours_override") or storefront.get("weekly_hours"),
        unit_duration_mins=unit_duration,
        buffer_mins=int(item.get("buffer_mins") or 0),
        quantity=quantity,
        quantity_mode=item.get("quantity_mode") or "seats",
        capacity=int(resource["max_capacity"]),
        slot_step_minutes=int(resource["slot_step_minutes"]),
        lead_time_mins=int(item.get("lead_time_mins") or 0),
        max_advance_days=int(item.get("max_advance_days") or 60),
        away_until=storefront.get("away_until"),
        blocked_times=[(row["starts_at"], row["ends_at"]) for row in block_rows],
        bookings=[
            (row["starts_at"], row["ends_at"], int(row["seats_booked"]))
            for row in booking_rows
        ],
        start_date=start_date,
        days=days,
    )
    return {
        "item_id": item["id"],
        "timezone": timezone,
        "resource_id": resource["id"],
        "duration_mins": unit_duration,
        "quantity": quantity,
        "quantity_mode": item.get("quantity_mode") or "seats",
        "slots": [slot.as_dict() for slot in slots],
    }


async def day_schedule(    conn: AsyncConnection,
    *,
    merchant_id: uuid.UUID,
    day: date,
    timezone: str,
) -> dict[str, Any]:
    tz = ZoneInfo(timezone)
    day_start = datetime.combine(day, datetime.min.time(), tzinfo=tz)
    day_end = day_start + timedelta(days=1)
    bookings = await (
        await conn.execute(
            """
            SELECT b.id, b.order_id, b.order_item_id, b.starts_at, b.ends_at,
                   b.service_ends_at, b.booking_status, b.seats_booked,
                   b.resource_id, r.name AS resource_name,
                   o.order_number, o.order_status, o.buyer_name, o.buyer_phone,
                   o.public_token,
                   oi.name AS item_name
              FROM slot_bookings b
              JOIN orders o ON o.id = b.order_id AND o.merchant_id = b.merchant_id
              LEFT JOIN order_items oi
                ON oi.id = b.order_item_id AND oi.merchant_id = b.merchant_id
              LEFT JOIN booking_resources r
                ON r.id = b.resource_id AND r.merchant_id = b.merchant_id
             WHERE b.merchant_id = %s
               AND b.starts_at < %s AND b.ends_at > %s
               AND b.booking_status IN ('soft_held', 'confirmed')
             ORDER BY b.starts_at ASC, b.id ASC
            """,
            (merchant_id, day_end, day_start),
        )
    ).fetchall()
    blocks = await (
        await conn.execute(
            """
            SELECT id, starts_at, ends_at, reason AS block_note, resource_id
              FROM merchant_blocked_times
             WHERE merchant_id = %s
               AND starts_at < %s AND ends_at > %s
             ORDER BY starts_at ASC, id ASC
            """,
            (merchant_id, day_end, day_start),
        )
    ).fetchall()
    return {
        "date": day.isoformat(),
        "timezone": timezone,
        "bookings": [dict(row) for row in bookings],
        "blocks": [dict(row) for row in blocks],
        "resources": await list_resources(conn, merchant_id),
    }


async def month_schedule(
    conn: AsyncConnection,
    *,
    merchant_id: uuid.UUID,
    month_start: date,
    timezone: str,
) -> dict[str, Any]:
    """Per-day booking and blocked-time counts, for the schedule calendar.

    One query per source, grouped by the merchant's local date, so the
    calendar never needs a request per day.
    """
    tz = ZoneInfo(timezone)
    start = datetime.combine(month_start.replace(day=1), datetime.min.time(), tzinfo=tz)
    next_month = (start.date().replace(day=28) + timedelta(days=4)).replace(day=1)
    end = datetime.combine(next_month, datetime.min.time(), tzinfo=tz)
    bookings = await (
        await conn.execute(
            """
            SELECT starts_at, ends_at
              FROM slot_bookings
             WHERE merchant_id = %s
               AND booking_status IN ('soft_held', 'confirmed')
               AND (
                    (starts_at >= %s AND starts_at < %s)
                    OR (starts_at < %s AND ends_at > %s)
               )
            """,
            (merchant_id, start, end, end, start),
        )
    ).fetchall()
    blocks = await (
        await conn.execute(
            """
            SELECT starts_at, ends_at
              FROM merchant_blocked_times
             WHERE merchant_id = %s AND starts_at < %s AND ends_at > %s
            """,
            (merchant_id, end, start),
        )
    ).fetchall()
    totals: dict[date, dict[str, int]] = {}
    first_day = start.date()
    last_day = next_month - timedelta(days=1)

    def add_span(starts_at: datetime, ends_at: datetime | None, field: str) -> None:
        local_start = starts_at.astimezone(tz)
        first = local_start.date()
        if ends_at is not None and ends_at > starts_at:
            last = (ends_at.astimezone(tz) - timedelta(microseconds=1)).date()
        else:
            last = first
        first = max(first, first_day)
        last = min(last, last_day)
        while first <= last:
            totals.setdefault(first, {"bookings": 0, "blocks": 0})[field] += 1
            first += timedelta(days=1)

    for row in bookings:
        add_span(row["starts_at"], row["ends_at"], "bookings")
    for row in blocks:
        add_span(row["starts_at"], row["ends_at"], "blocks")
    return {
        "month": start.strftime("%Y-%m"),
        "timezone": timezone,
        "days": [
            {
                "date": day.isoformat(),
                "bookings": counts["bookings"],
                "blocks": counts["blocks"],
            }
            for day, counts in sorted(totals.items())
        ],
    }


async def public_slots_for_item(
    pool: Any,
    merchant_id: uuid.UUID,
    item_slug: str,
    *,
    variant_id: uuid.UUID | None = None,
    modifier_ids: list[uuid.UUID] | None = None,
    qty: int = 1,
    start_date: date | None = None,
    days: int = 14,
) -> dict[str, Any]:
    """Public storefront availability for one item (no pre-generated rows)."""
    async with public_storefront_transaction(pool, merchant_id=merchant_id) as conn:
        item = await (
            await conn.execute(
                "SELECT * FROM catalog_items WHERE merchant_id = %s AND slug = %s "
                "AND visibility = 'public' AND deleted_at IS NULL",
                (merchant_id, item_slug),
            )
        ).fetchone()
        if item is None:
            raise AppError(404, "ITEM_NOT_FOUND", "Item unavailable", "This item is not on the menu.")
        storefront = await (
            await conn.execute(
                "SELECT * FROM merchant_storefronts WHERE merchant_id = %s",
                (merchant_id,),
            )
        ).fetchone()
        merchant = await (
            await conn.execute(
                "SELECT timezone FROM merchants WHERE id = %s", (merchant_id,)
            )
        ).fetchone()
        if storefront is None or merchant is None:
            raise AppError(404, "STOREFRONT_NOT_FOUND", "Shop not found", "Check the link.")
        return await public_item_slots(
            conn,
            merchant_id=merchant_id,
            item=dict(item),
            storefront=dict(storefront),
            timezone=merchant["timezone"] or "Asia/Kolkata",
            variant_id=variant_id,
            modifier_ids=modifier_ids,
            qty=qty,
            start_date=start_date,
            days=days,
        )


_WINDOW_LABELS = {
    "morning": "Morning (9 am - 12 pm)",
    "afternoon": "Afternoon (12 pm - 4 pm)",
    "evening": "Evening (4 pm - 9 pm)",
    "anytime": "Anytime that day",
}


async def window_availability_for_item(
    pool: Any,
    merchant_id: uuid.UUID,
    item_slug: str,
    day: date,
) -> dict[str, Any]:
    """Date-window items (cakes, consultations) with daily capacity."""
    async with public_storefront_transaction(pool, merchant_id=merchant_id) as conn:
        item = await (
            await conn.execute(
                "SELECT * FROM catalog_items WHERE merchant_id = %s AND slug = %s "
                "AND visibility = 'public' AND deleted_at IS NULL",
                (merchant_id, item_slug),
            )
        ).fetchone()
        if item is None:
            raise AppError(404, "ITEM_NOT_FOUND", "Item unavailable", "This item is not on the menu.")
        if item["timing_mode"] != "date_window":
            raise AppError(
                422,
                "NOT_A_DATE_WINDOW_ITEM",
                "No date window",
                "This item is booked by exact time or needs no booking.",
            )
        booked = await (
            await conn.execute(
                "SELECT app.daily_capacity_used(%s, %s, %s) AS c",
                (merchant_id, item["id"], day),
            )
        ).fetchone()
        booked_count = int(booked["c"] if booked else 0)
        limit = item["daily_capacity_limit"]
        remaining = max(int(limit) - booked_count, 0) if limit is not None else None
        lead_days = int(item["lead_time_mins"] or 0) / (24 * 60)
        too_soon = (day - date.today()).days < lead_days
        windows = [
            {
                "window": key,
                "label": label,
                "remaining": 0 if too_soon else remaining,
            }
            for key, label in _WINDOW_LABELS.items()
        ]
        return {
            "item_id": item["id"],
            "date": day.isoformat(),
            "daily_capacity_limit": limit,
            "booked": booked_count,
            "windows": windows,
        }
