/** Grouping helpers shared by the storefront and workspace slot pickers. */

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
          : date.toLocaleDateString("en-IN", {
              weekday: "short",
              day: "numeric",
              month: "short",
            });
    return {
      day,
      label,
      weekday: date.toLocaleDateString("en-IN", { weekday: "short" }),
      slots: daySlots,
    };
  });
}

export function formatSlotTime(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
}
