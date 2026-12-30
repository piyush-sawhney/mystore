/** Grouping helpers shared by the storefront and workspace slot pickers. */

import { formatShortDate, formatTime, formatTimeRange } from "./utils";

export interface SlotEntry {
  starts_at: string;
  ends_at: string;
}

export interface SlotDay<T extends SlotEntry> {
  /** Local YYYY-MM-DD, used as the selection key. */
  day: string;
  /** "Today", "Tomorrow" or "Mon, 12 Jan". */
  label: string;
  /** 3-letter weekday for tight chips. */
  weekday: string;
  slots: T[];
}

function localDayKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(
    date.getDate(),
  ).padStart(2, "0")}`;
}

export const dayKey = localDayKey;

/**
 * Sunday-first cells for one month: YYYY-MM-DD strings plus null pads.
 * `month` is 0-based, like Date.
 */
export function monthGrid(year: number, month: number): Array<string | null> {
  const lead = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const cells: Array<string | null> = Array<null | string>(lead).fill(null);
  for (let day = 1; day <= daysInMonth; day += 1) {
    cells.push(localDayKey(new Date(year, month, day)));
  }
  return cells;
}

export function groupSlotsByDay<T extends SlotEntry>(slots: T[]): Array<SlotDay<T>> {
  const byDay = new Map<string, T[]>();
  for (const slot of slots) {
    const key = localDayKey(new Date(slot.starts_at));
    byDay.set(key, [...(byDay.get(key) ?? []), slot]);
  }
  const today = new Date();
  const tomorrow = new Date(today);
  tomorrow.setDate(today.getDate() + 1);
  const todayKey = localDayKey(today);
  const tomorrowKey = localDayKey(tomorrow);
  return [...byDay.entries()].map(([day, daySlots]) => {
    const date = new Date(`${day}T00:00:00`);
    const label =
      day === todayKey
        ? "Today"
        : day === tomorrowKey
          ? "Tomorrow"
          : formatShortDate(date);
    return {
      day,
      label,
      weekday: date.toLocaleDateString("en-IN", { weekday: "short" }),
      slots: daySlots,
    };
  });
}

export function formatSlotTime(iso: string, timeZone?: string): string {
  return formatTime(iso, timeZone);
}

/** "9:00 - 9:45" for the service window (the buffer is not shown). */
export function formatSlotRange(
  startsAt: string,
  endsAt: string,
  timeZone?: string,
): string {
  return formatTimeRange(startsAt, endsAt, timeZone);
}

/** "Sat, 12 Jan · 9:00 - 9:45" */
export function formatSlotDayRange(
  startsAt: string,
  endsAt: string,
  timeZone?: string,
): string {
  return `${formatShortDate(startsAt)}, ${formatSlotRange(startsAt, endsAt, timeZone)}`;
}

/** Short zone name ("IST") so customers know which clock a time is on. */
export function timeZoneLabel(timeZone: string | undefined, at: Date = new Date()): string | null {
  if (!timeZone) return null;
  try {
    const parts = new Intl.DateTimeFormat("en-IN", {
      timeZone,
      timeZoneName: "short",
    }).formatToParts(at);
    return parts.find((part) => part.type === "timeZoneName")?.value ?? timeZone;
  } catch {
    return timeZone;
  }
}

export interface BookingLabelInput {
  timing_mode?: string | null;
  starts_at?: string | null;
  ends_at?: string | null;
  service_ends_at?: string | null;
  preferred_label?: string | null;
  schedule_label?: string | null;
  booking_status?: string | null;
}

/**
 * One line for a booking: the exact slot with its real service range, the
 * merchant's confirmed label, or the customer's preference while it is pending.
 */
export function formatBookingLabel(
  booking: BookingLabelInput,
  timeZone?: string,
): string | null {
  if (booking.timing_mode === "date_window") {
    const label = booking.preferred_label ?? booking.schedule_label;
    if (label) return `Delivery: ${label}`;
    if (booking.starts_at) return `Delivery: ${formatShortDate(booking.starts_at)}`;
  }
  if (booking.starts_at) {
    const end = booking.service_ends_at ?? booking.ends_at;
    return end
      ? formatSlotDayRange(booking.starts_at, end, timeZone)
      : formatSlotTime(booking.starts_at, timeZone);
  }
  if (booking.schedule_label) return booking.schedule_label;
  if (booking.preferred_label) {
    return `${booking.preferred_label} · shop will confirm`;
  }
  if (booking.booking_status === "confirmed") return "Time confirmed";
  return null;
}
