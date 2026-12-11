function toLocalIso(day: Date): string {
  return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(
    day.getDate(),
  ).padStart(2, "0")}`;
}

/** Seven-day horizontal selector shared by the timeline and history views. */
export function DateStripBar({
  value,
  onChange,
}: {
  value: string;
  onChange: (day: string) => void;
}) {
  const days = Array.from({ length: 7 }, (_, index) => {
    const day = new Date();
    day.setDate(day.getDate() + index);
    return day;
  });
  return (
    <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4">
      {days.map((day, index) => {
        const iso = toLocalIso(day);
        const active = iso === value;
        return (
          <button
            key={iso}
            onClick={() => onChange(iso)}
            aria-pressed={active}
            className={
              active
                ? "flex min-h-14 w-14 shrink-0 flex-col items-center justify-center rounded-2xl bg-brand-600 text-white"
                : "flex min-h-14 w-14 shrink-0 flex-col items-center justify-center rounded-2xl border border-border-subtle bg-surface text-ink-secondary"
            }
          >
            <span className="text-[11px] font-medium uppercase">
              {index === 0 ? "Today" : day.toLocaleDateString("en-IN", { weekday: "short" })}
            </span>
            <span className="text-[15px] font-semibold tabular-nums">{day.getDate()}</span>
          </button>
        );
      })}
    </div>
  );
}

export { toLocalIso };
