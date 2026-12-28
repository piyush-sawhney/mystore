/**
 * Local-day helpers shared by date-range filters (Orders, Export).
 * A day is a `YYYY-MM-DD` string in the device's local timezone.
 */
export function localYmd(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Today shifted by `days` (0 = today, -1 = yesterday). */
export function ymdShift(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return localYmd(d);
}

export function isYmd(value: string | null): value is string {
  return value !== null && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

/** Start of the local day as an ISO timestamp. */
export function startOfYmd(ymd: string): string {
  return new Date(`${ymd}T00:00:00`).toISOString();
}

/** Start of the next local day (exclusive upper bound) as an ISO timestamp. */
export function endExclusiveYmd(ymd: string): string {
  const d = new Date(`${ymd}T00:00:00`);
  d.setDate(d.getDate() + 1);
  return d.toISOString();
}
