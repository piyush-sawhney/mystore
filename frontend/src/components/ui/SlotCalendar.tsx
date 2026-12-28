import { ChevronLeft, ChevronRight } from "lucide-react";

import { dayKey, monthGrid } from "../../lib/slots";
import { cn } from "../../lib/utils";

export interface CalendarDay {
  /** Local YYYY-MM-DD. */
  day: string;
  slots: unknown[];
}

const WEEKDAY_HEADER = ["S", "M", "T", "W", "T", "F", "S"];

/** Heat level 0-3 from how many times are open, used for the colour scale. */
function heat(count: number): 0 | 1 | 2 | 3 {
  if (count <= 0) return 0;
  if (count <= 2) return 1;
  if (count <= 5) return 2;
  return 3;
}

/**
 * Month calendar for slot selection. Days are shaded by how many times are
 * open, so availability is visible before tapping anything.
 */
export function SlotCalendar({
  days,
  activeDay,
  month,
  onMonthChange,
  onPick,
  theme = "workspace",
}: {
  days: CalendarDay[];
  activeDay: string | null;
  /** Any date inside the shown month. */
  month: Date;
  onMonthChange: (month: Date) => void;
  onPick: (day: string) => void;
  theme?: "storefront" | "workspace";
}) {
  const counts = new Map(days.map((entry) => [entry.day, entry.slots.length]));
  const available = days.map((entry) => entry.day).sort();
  const firstAvailable = available[0] ?? "";
  const lastAvailable = available[available.length - 1] ?? "";
  const year = month.getFullYear();
  const monthIndex = month.getMonth();
  const monthKey = `${year}-${String(monthIndex + 1).padStart(2, "0")}`;
  const canPrev = monthKey > firstAvailable.slice(0, 7);
  const canNext = monthKey < lastAvailable.slice(0, 7);
  const today = dayKey(new Date());
  const cells = monthGrid(year, monthIndex);

  const heatClass = (count: number) => {
    const level = heat(count);
    if (theme === "storefront") {
      return level === 0
        ? "text-sf-outline/40"
        : level === 1
          ? "bg-sf-surface-container-low text-sf-on-surface-variant"
          : level === 2
            ? "bg-sf-primary-container text-sf-on-primary-container"
            : "bg-sf-primary text-sf-on-primary";
    }
    return level === 0
      ? "text-ink-muted/40"
      : level === 1
        ? "bg-surface-subtle text-ink-secondary"
        : level === 2
          ? "bg-brand-50 text-brand-700"
          : "bg-brand-600 text-ink-inverse";
  };

  return (
    <div
      className={cn(
        "rounded-xl border p-2",
        theme === "storefront"
          ? "border-sf-outline-variant/60 bg-sf-surface"
          : "spatial-inset",
      )}
    >
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <button
          type="button"
          aria-label="Previous month"
          title="Previous month"
          disabled={!canPrev}
          onClick={() => onMonthChange(new Date(year, monthIndex - 1, 1))}
          className={cn(
            "spatial-icon-key grid h-9 w-9 place-items-center rounded-full outline-none focus-visible:ring-2 disabled:opacity-30",
            theme === "storefront"
              ? "text-sf-on-surface-variant focus-visible:ring-sf-primary/40"
              : "text-ink-secondary focus-visible:ring-brand-200",
          )}
        >
          <ChevronLeft className="h-4 w-4" />
        </button>
        <p
          className={cn(
            "text-[13px] font-semibold",
            theme === "storefront" ? "text-sf-on-surface" : "text-ink-primary",
          )}
        >
          {month.toLocaleDateString("en-IN", { month: "long", year: "numeric" })}
        </p>
        <button
          type="button"
          aria-label="Next month"
          title="Next month"
          disabled={!canNext}
          onClick={() => onMonthChange(new Date(year, monthIndex + 1, 1))}
          className={cn(
            "spatial-icon-key grid h-9 w-9 place-items-center rounded-full outline-none focus-visible:ring-2 disabled:opacity-30",
            theme === "storefront"
              ? "text-sf-on-surface-variant focus-visible:ring-sf-primary/40"
              : "text-ink-secondary focus-visible:ring-brand-200",
          )}
        >
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>
      <div className="grid grid-cols-7 gap-1">
        {WEEKDAY_HEADER.map((label, index) => (
          <span
            key={`${label}-${index}`}
            className={cn(
              "grid h-6 place-items-center text-[11px] font-semibold uppercase",
              theme === "storefront" ? "text-sf-outline" : "text-ink-muted",
            )}
          >
            {label}
          </span>
        ))}
        {cells.map((key, index) => {
          if (key === null) return <span key={`pad-${index}`} />;
          const count = counts.get(key) ?? 0;
          const active = activeDay === key;
          const isToday = key === today;
          return (
            <button
              key={key}
              type="button"
              disabled={count === 0}
              aria-label={`${key}, ${count} open times`}
              aria-pressed={active}
              onClick={() => onPick(key)}
              className={cn(
                "relative grid h-9 place-items-center rounded-lg text-[12px] font-medium transition",
                heatClass(count),
                active && "ring-2 ring-inset",
                active &&
                  (theme === "storefront" ? "ring-sf-primary" : "ring-brand-600"),
                isToday && !active && "ring-1 ring-inset",
                isToday &&
                  !active &&
                  (theme === "storefront" ? "ring-sf-outline" : "ring-border-strong"),
                count > 0 && !active && "hover:opacity-80",
              )}
            >
              {Number(key.slice(-2))}
              {count > 0 ? (
                <span className="absolute bottom-1 h-0.5 w-3 rounded-full bg-current opacity-60" />
              ) : null}
            </button>
          );
        })}
      </div>
      <div
        className={cn(
          "mt-1.5 flex items-center justify-end gap-1 text-[11px]",
          theme === "storefront" ? "text-sf-outline" : "text-ink-muted",
        )}
      >
        Fewer
        {[1, 2, 3].map((level) => (
          <span
            key={level}
            className={cn(
              "h-2 w-2 rounded-full",
              heatClass(level === 1 ? 1 : level === 2 ? 3 : 6),
            )}
          />
        ))}
        More times
      </div>
    </div>
  );
}
