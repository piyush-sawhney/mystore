import { CalendarOff, ChevronLeft, ChevronRight, Loader2 } from "lucide-react";
import { useEffect, useState } from "react";

import { errorMessage } from "../../../api/client";
import { dayKey, monthGrid } from "../../../lib/slots";
import { cn, formatTime } from "../../../lib/utils";
import { scheduleEntries, useDaySchedule, useMonthSchedule } from "./queries";

const WEEKDAY_HEADER = ["S", "M", "T", "W", "T", "F", "S"];

const AGENDA_LIMIT = 4;

/**
 * Month calendar shaded by busy days, with a quick agenda for the selected
 * day. Tapping a day previews it; "Open day" jumps to the full timeline.
 */
export function MonthCalendarView({
  merchantId,
  day,
  onSelectDay,
  onOpenDay,
}: {
  merchantId: string;
  day: string;
  onSelectDay: (day: string) => void;
  onOpenDay: (day: string) => void;
}) {
  const [month, setMonth] = useState(() => {
    const picked = new Date(`${day}T00:00:00`);
    return new Date(picked.getFullYear(), picked.getMonth(), 1);
  });
  useEffect(() => {
    const picked = new Date(`${day}T00:00:00`);
    setMonth(new Date(picked.getFullYear(), picked.getMonth(), 1));
  }, [day]);
  const year = month.getFullYear();
  const monthIndex = month.getMonth();
  const monthKey = `${year}-${String(monthIndex + 1).padStart(2, "0")}`;
  const today = dayKey(new Date());

  const summary = useMonthSchedule(merchantId, monthKey);
  const agenda = useDaySchedule(merchantId, day);

  // Stepping months moves the selection into the month on screen, so the
  // agenda always belongs to something visible in the grid.
  const changeMonth = (delta: number) => {
    const next = new Date(year, monthIndex + delta, 1);
    const now = new Date();
    const isCurrent =
      next.getFullYear() === now.getFullYear() && next.getMonth() === now.getMonth();
    setMonth(next);
    onSelectDay(isCurrent ? dayKey(now) : dayKey(next));
  };

  const goToday = () => {
    const now = new Date();
    setMonth(new Date(now.getFullYear(), now.getMonth(), 1));
    onSelectDay(dayKey(now));
  };

  const counts = new Map((summary.data?.days ?? []).map((entry) => [entry.date, entry]));
  const cells = monthGrid(year, monthIndex);
  const totalBookings = (summary.data?.days ?? []).reduce(
    (total, entry) => total + entry.bookings,
    0,
  );
  const entries = scheduleEntries(agenda.data);
  const selectedLabel = new Date(`${day}T00:00:00`).toLocaleDateString("en-IN", {
    weekday: "short",
    day: "numeric",
    month: "short",
  });

  return (
    <div className="space-y-3">
      <div className="rounded-2xl border border-border-subtle bg-surface p-3 shadow-card">
        <div className="mb-2 flex items-center justify-between gap-2">
          <button
            type="button"
            aria-label="Previous month"
            title="Previous month"
            onClick={() => changeMonth(-1)}
            className="grid h-8 w-8 place-items-center rounded-full text-ink-secondary hover:bg-surface-subtle"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <div className="flex min-w-0 items-center gap-2">
            <p className="truncate text-[15px] font-semibold">
              {month.toLocaleDateString("en-IN", { month: "long", year: "numeric" })}
            </p>
            {summary.isFetching ? (
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-ink-muted" />
            ) : null}
            {monthKey !== today.slice(0, 7) ? (
              <button
                type="button"
                onClick={goToday}
                className="shrink-0 rounded-full bg-brand-50 px-2 py-0.5 text-[11px] font-medium text-brand-700"
              >
                Today
              </button>
            ) : null}
          </div>
          <button
            type="button"
            aria-label="Next month"
            title="Next month"
            onClick={() => changeMonth(1)}
            className="grid h-8 w-8 place-items-center rounded-full text-ink-secondary hover:bg-surface-subtle"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>

        <div className="grid grid-cols-7 gap-1">
          {WEEKDAY_HEADER.map((label, index) => (
            <span
              key={`${label}-${index}`}
              className="grid h-6 place-items-center text-[11px] font-semibold uppercase text-ink-muted"
            >
              {label}
            </span>
          ))}
          {cells.map((key, index) => {
            if (key === null) return <span key={`pad-${index}`} />;
            const entry = counts.get(key);
            const bookings = entry?.bookings ?? 0;
            const blocks = entry?.blocks ?? 0;
            const busy = bookings > 0 || blocks > 0;
            const active = key === day;
            const isToday = key === today;
            return (
              <button
                key={key}
                type="button"
                aria-pressed={active}
                aria-label={`${key}: ${bookings} appointments, ${blocks} blocked`}
                onClick={() => onSelectDay(key)}
                className={cn(
                  "relative flex h-11 flex-col items-center justify-center rounded-xl text-[13px] font-medium tabular-nums transition",
                  active
                    ? "bg-brand-600 text-white shadow-card"
                    : busy
                      ? "text-ink-primary hover:bg-surface-subtle"
                      : "text-ink-muted/70 hover:bg-surface-subtle",
                  !active && isToday && "ring-1 ring-inset ring-border-strong",
                )}
              >
                {Number(key.slice(-2))}
                <span className="mt-0.5 flex h-1 items-center gap-0.5">
                  {bookings > 0 ? (
                    <span
                      className={cn(
                        "h-1 w-1 rounded-full",
                        active ? "bg-white/80" : "bg-brand-600",
                      )}
                    />
                  ) : null}
                  {blocks > 0 ? (
                    <span
                      className={cn(
                        "h-1 w-1 rounded-full",
                        active ? "bg-white/50" : "bg-attention-700/60",
                      )}
                    />
                  ) : null}
                </span>
              </button>
            );
          })}
        </div>

        {summary.error ? (
          <p className="mt-2 rounded-xl bg-danger-50 px-3 py-2 text-[12px] text-danger-700">
            {errorMessage(summary.error)}
          </p>
        ) : null}

        <div className="mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-border-subtle pt-2 text-[11px] text-ink-muted">
          <span className="flex items-center gap-3">
            <span className="flex items-center gap-1">
              <span className="h-1.5 w-1.5 rounded-full bg-brand-600" /> Appointments
            </span>
            <span className="flex items-center gap-1">
              <span className="h-1.5 w-1.5 rounded-full bg-attention-700/60" /> Blocked
            </span>
          </span>
          <span className="tabular-nums">
            {totalBookings === 1 ? "1 appointment" : `${totalBookings} appointments`} this month
          </span>
        </div>
      </div>

      <div className="rounded-2xl border border-border-subtle bg-surface p-3 shadow-card">
        <div className="mb-2 flex items-center justify-between gap-2">
          <p className="text-[13px] font-semibold">{selectedLabel}</p>
          <button
            type="button"
            onClick={() => onOpenDay(day)}
            className="flex items-center gap-0.5 text-[12px] font-medium text-brand-600"
          >
            Open day
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>
        {agenda.isLoading ? (
          <p className="text-[13px] text-ink-muted">Loading…</p>
        ) : agenda.error ? (
          <div className="flex items-center justify-between gap-2 text-[13px] text-danger-700">
            <span className="min-w-0 truncate">{errorMessage(agenda.error)}</span>
            <button
              type="button"
              onClick={() => void agenda.refetch()}
              className="shrink-0 font-medium underline"
            >
              Retry
            </button>
          </div>
        ) : entries.length === 0 ? (
          <p className="flex items-center gap-2 text-[13px] text-ink-muted">
            <CalendarOff className="h-4 w-4" /> Nothing booked or blocked.
          </p>
        ) : (
          <div className="space-y-1.5">
            {entries.slice(0, AGENDA_LIMIT).map((entry) => (
              <div
                key={entry.kind === "booking" ? entry.booking.id : entry.block.id}
                className="flex items-center gap-2 text-[13px]"
              >
                <span className="w-16 shrink-0 text-right tabular-nums text-ink-muted">
                  {formatTime(
                    entry.kind === "booking" ? entry.booking.starts_at : entry.block.starts_at,
                  )}
                </span>
                <span
                  className={cn(
                    "min-w-0 flex-1 truncate",
                    entry.kind === "block" && "text-ink-muted",
                  )}
                >
                  {entry.kind === "booking"
                    ? (entry.booking.item_name ?? "Booking")
                    : (entry.block.block_note || "Blocked")}
                </span>
                {entry.kind === "booking" ? (
                  <span className="shrink-0 text-[11px] text-ink-muted">
                    {entry.booking.seats_booked} seat
                    {entry.booking.seats_booked === 1 ? "" : "s"}
                  </span>
                ) : (
                  <span className="shrink-0 rounded-full bg-surface-subtle px-1.5 py-0.5 text-[10px] font-medium text-ink-muted">
                    Blocked
                  </span>
                )}
              </div>
            ))}
            {entries.length > AGENDA_LIMIT ? (
              <button
                type="button"
                onClick={() => onOpenDay(day)}
                className="text-[12px] font-medium text-brand-600"
              >
                +{entries.length - AGENDA_LIMIT} more
              </button>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}
