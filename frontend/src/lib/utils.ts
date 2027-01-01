import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

/** Merge conditional class names without duplicating Tailwind utilities. */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

export type DateInput = string | number | Date | null | undefined;

function toDate(value: DateInput): Date | null {
  if (value === null || value === undefined || value === "") return null;
  // Date-only strings are parsed as UTC by the platform; pin them to local
  // midnight so "9 Dec" never becomes "8 Dec" for merchants east of UTC.
  const date =
    typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)
      ? new Date(`${value}T00:00:00`)
      : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

// One date format across the whole UI: 1 January 2026.
const dateFormatter = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  month: "long",
  year: "numeric",
});

const shortDateFormatter = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  month: "short",
});

const stampDateFormatter = new Intl.DateTimeFormat("en-IN", {
  day: "2-digit",
  month: "short",
  year: "numeric",
});

function timeParts(
  date: Date,
  timeZone?: string,
): { clock: string; meridiem: string } {
  const parts = new Intl.DateTimeFormat("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
    ...(timeZone ? { timeZone } : {}),
  }).formatToParts(date);
  const read = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return {
    clock: `${read("hour")}:${read("minute")}`,
    meridiem: read("dayPeriod").toUpperCase(),
  };
}

/** "09:45 AM". Returns "" for missing/invalid values. */
export function formatTime(value: DateInput, timeZone?: string): string {
  const date = toDate(value);
  if (!date) return "";
  const { clock, meridiem } = timeParts(date, timeZone);
  return `${clock} ${meridiem}`.trim();
}

/**
 * "09:00-09:45 AM" - one meridiem when both ends share it,
 * "11:30 AM-12:15 PM" when the range crosses noon.
 */
export function formatTimeRange(
  start: DateInput,
  end: DateInput,
  timeZone?: string,
): string {
  const from = toDate(start);
  if (!from) return "";
  const to = toDate(end);
  if (!to) return formatTime(from, timeZone);
  const left = timeParts(from, timeZone);
  const right = timeParts(to, timeZone);
  return left.meridiem === right.meridiem
    ? `${left.clock}-${right.clock} ${right.meridiem}`.trim()
    : `${left.clock} ${left.meridiem}-${right.clock} ${right.meridiem}`.trim();
}

/** "1 January 2026" (Indian English). Returns "" for missing/invalid values. */
export function formatDate(value: DateInput): string {
  const date = toDate(value);
  return date ? dateFormatter.format(date) : "";
}

/** "12 Jan" for tight chips and cards. */
export function formatShortDate(value: DateInput): string {
  const date = toDate(value);
  return date ? shortDateFormatter.format(date) : "";
}

/**
 * "29/12/2026" - compact day-first date for date-only payment fields and
 * payment records. UI collects and displays a date; the API still stores a
 * timestamp for existing ordering/cashflow compatibility.
 */
export function formatDmy(value: DateInput): string {
  const date = toDate(value);
  if (!date) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()}`;
}

/** "1 January 2026, 09:45 AM". Returns "" for missing/invalid values. */
export function formatDateTime(value: DateInput, timeZone?: string): string {
  const date = toDate(value);
  if (!date) return "";
  return `${dateFormatter.format(date)}, ${formatTime(date, timeZone)}`;
}

/** "01 Jan 2027" - compact date with year for order headers and payment rows. */
export function formatDayMonthYear(value: DateInput): string {
  const date = toDate(value);
  return date ? stampDateFormatter.format(date) : "";
}

/** "01 Jan 2027, 09:45 AM" - compact timestamp for order headers. */
export function formatShortDateTime(value: DateInput, timeZone?: string): string {
  const date = toDate(value);
  if (!date) return "";
  return `${stampDateFormatter.format(date)}, ${formatTime(date, timeZone)}`;
}

/** "just now" / "12m ago" / "3h ago" / "2d ago", then a plain date. */
export function timeAgo(value: DateInput): string {
  const date = toDate(value);
  if (!date) return "";
  const minutes = Math.round((Date.now() - date.getTime()) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days}d ago`;
  return formatDate(date);
}

const ACRONYMS: Record<string, string> = {
  upi: "UPI",
  gst: "GST",
  gstin: "GSTIN",
  utr: "UTR",
  sms: "SMS",
  otp: "OTP",
  id: "ID",
  cgst: "CGST",
  sgst: "SGST",
  igst: "IGST",
  hsn: "HSN",
};

/** Turn snake_case / kebab-case into readable labels ("bank_transfer" -> "Bank Transfer"). */
export function titleCase(value?: string | null): string {
  if (!value) return "";
  return value
    .replace(/[_-]+/g, " ")
    .trim()
    .split(/\s+/)
    .map((word) => {
      const lower = word.toLowerCase();
      return ACRONYMS[lower] ?? lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(" ");
}

/** Up to two initials for avatars: "Sharma General Store" -> "SG". */
export function initials(name?: string | null): string {
  const words = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "?";
  const letters = words.slice(0, 2).map((word) => word.charAt(0));
  return letters.join("").toUpperCase();
}
