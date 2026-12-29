import { TextInput } from "../../../components/ui/Field";
import { cn } from "../../../lib/utils";
import { DEFAULT_DAY_HOURS, WEEKDAYS, type DayHours } from "./hours";

export function WeekHoursEditor({
  hours,
  onChange,
}: {
  hours: Record<string, DayHours>;
  onChange: (next: Record<string, DayHours>) => void;
}) {
  return (
    <div className="space-y-2">
      <p className="text-[13px] font-medium text-ink-secondary">Opening hours</p>
      {WEEKDAYS.map((day) => {
        const window = hours[day.key];
        return (
          <div key={day.key} className="flex items-center gap-2">
            <button
              type="button"
              aria-pressed={Boolean(window)}
              onClick={() => {
                const next = { ...hours };
                if (window) delete next[day.key];
                else next[day.key] = { ...DEFAULT_DAY_HOURS };
                onChange(next);
              }}
              className={cn(
                "h-9 w-12 shrink-0 rounded-full text-[13px] font-medium transition-colors",
                window
                  ? "bg-brand-600 text-ink-inverse"
                  : "border border-border-subtle bg-surface text-ink-muted",
              )}
            >
              {day.label}
            </button>
            {window ? (
              <>
                <TextInput
                  type="time"
                  aria-label={`${day.label} opening time`}
                  className="h-10 w-28"
                  value={window.open}
                  onChange={(event) =>
                    onChange({ ...hours, [day.key]: { ...window, open: event.target.value } })
                  }
                />
                <span className="text-ink-muted">–</span>
                <TextInput
                  type="time"
                  aria-label={`${day.label} closing time`}
                  className="h-10 w-28"
                  value={window.close}
                  onChange={(event) =>
                    onChange({ ...hours, [day.key]: { ...window, close: event.target.value } })
                  }
                />
              </>
            ) : (
              <span className="text-[13px] text-ink-muted">Closed</span>
            )}
          </div>
        );
      })}
      <p className="text-xs text-ink-muted">
        The slot picker only offers times inside these hours. Tap a day to open or close it.
      </p>
    </div>
  );
}
