import { ChevronLeft, ChevronRight } from "lucide-react";

import { cn } from "../../../lib/utils";

function toLocalIso(day: Date): string {
  return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(
    day.getDate(),
  ).padStart(2, "0")}`;
}

function shortDay(day: Date): string {
  return day.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}

/**
 * Seven-day selector for the week around the chosen day. The header can step
 * a week at a time, so past appointments are reachable too - not just the next
 * six days.
 */
export function DateStripBar({
  value,
  onChange,
}: {
  value: string;
  onChange: (day: string) => void;
}) {
  const selected = new Date(`${value}T00:00:00`);
  const weekStart = new Date(selected);
  weekStart.setDate(selected.getDate() - selected.getDay());
  const days = Array.from({ length: 7 }, (_, index) => {
    const day = new Date(weekStart);
    day.setDate(weekStart.getDate() + index);
    return day;
  });
  const today = toLocalIso(new Date());
  const weekEnd = days[6]!;
  const isCurrentWeek = days.some((day) => toLocalIso(day) === today);

  const shiftWeek = (delta: number) => {
    const next = new Date(selected);
    next.setDate(selected.getDate() + delta);
    onChange(toLocalIso(next));
  };

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <button
          type="button"
          aria-label="Previous week"
          title="Previous week"
          onClick={() => shiftWeek(-7)}
          className="grid h-8 w-8 place-items-center rounded-full text-ink-muted hover:bg-surface-subtle"
        >
          <ChevronLeft className="h-4 w-4" />
        </button>
        <div className="flex items-center gap-2">
          <span className="text-[12px] font-medium text-ink-secondary">
            {shortDay(weekStart)} – {shortDay(weekEnd)}
          </span>
          {!isCurrentWeek ? (
            <button
              type="button"
              onClick={() => onChange(today)}
              className="rounded-full bg-brand-50 px-2 py-0.5 text-[11px] font-medium text-brand-700"
            >
              Today
            </button>
          ) : null}
        </div>
        <button
          type="button"
          aria-label="Next week"
          title="Next week"
          onClick={() => shiftWeek(7)}
          className="grid h-8 w-8 place-items-center rounded-full text-ink-muted hover:bg-surface-subtle"
        >
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>
      <div className="flex gap-1">
        {days.map((day) => {
          const iso = toLocalIso(day);
          const active = iso === value;
          const isToday = iso === today;
          return (
            <button
              key={iso}
              type="button"
              onClick={() => onChange(iso)}
              aria-pressed={active}
              aria-label={day.toLocaleDateString("en-IN", {
                weekday: "long",
                day: "numeric",
                month: "long",
              })}
              className={cn(
                "flex min-h-14 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-xl transition",
                active
                  ? "bg-brand-600 text-white shadow-card"
                  : "border border-border-subtle bg-surface text-ink-secondary hover:bg-surface-subtle",
              )}
            >
              <span className="text-[11px] font-medium uppercase leading-none">
                {isToday ? "Today" : day.toLocaleDateString("en-IN", { weekday: "short" })}
              </span>
              <span className="text-[15px] font-semibold leading-none tabular-nums">
                {day.getDate()}
              </span>
              <span
                className={cn(
                  "h-1 w-1 rounded-full",
                  isToday && !active ? "bg-brand-600" : "bg-transparent",
                )}
              />
            </button>
          );
        })}
      </div>
    </div>
  );
}

export { toLocalIso };
