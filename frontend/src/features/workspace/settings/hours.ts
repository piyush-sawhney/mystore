export type DayHours = { open: string; close: string };

/** Defaults for a newly opened day and first-time onboarding. */
export const DEFAULT_DAY_HOURS: DayHours = { open: "09:00", close: "21:00" };

export const WEEKDAYS = [
  { key: "mon", label: "Mon" },
  { key: "tue", label: "Tue" },
  { key: "wed", label: "Wed" },
  { key: "thu", label: "Thu" },
  { key: "fri", label: "Fri" },
  { key: "sat", label: "Sat" },
  { key: "sun", label: "Sun" },
] as const;

/** Flatten the flexible weekly_hours shapes into day -> {open, close}. */
export function normalizeWeeklyHours(raw: unknown): Record<string, DayHours> {
  const result: Record<string, DayHours> = {};
  const put = (day: unknown, open: unknown, close: unknown) => {
    const key = String(day ?? "").slice(0, 3).toLowerCase();
    if (!WEEKDAYS.some((entry) => entry.key === key) || !open || !close) return;
    result[key] = { open: String(open).slice(0, 5), close: String(close).slice(0, 5) };
  };
  if (Array.isArray(raw)) {
    for (const entry of raw) {
      if (entry && typeof entry === "object") {
        const row = entry as Record<string, unknown>;
        put(row.day, row.open ?? row.start, row.close ?? row.end);
      }
    }
    return result;
  }
  if (raw && typeof raw === "object") {
    const windows = (raw as { windows?: unknown }).windows;
    if (Array.isArray(windows)) {
      for (const entry of windows) {
        if (entry && typeof entry === "object") {
          const row = entry as Record<string, unknown>;
          put(row.day, row.open ?? row.start, row.close ?? row.end);
        }
      }
      return result;
    }
    for (const [day, value] of Object.entries(raw as Record<string, unknown>)) {
      if (Array.isArray(value)) {
        put(day, value[0], value[1]);
      } else if (typeof value === "string" && value.includes("-")) {
        const [open, close] = value.split("-");
        put(day, open, close);
      } else if (value && typeof value === "object") {
        const row = value as Record<string, unknown>;
        put(day, row.open ?? row.start, row.close ?? row.end);
      }
    }
  }
  return result;
}

/** Days that actually have a usable open window (open before close). */
export function validOpenDays(hours: Record<string, DayHours>): string[] {
  return WEEKDAYS.map((day) => day.key).filter((key) => {
    const window = hours[key];
    return Boolean(window?.open && window?.close && window.open < window.close);
  });
}

