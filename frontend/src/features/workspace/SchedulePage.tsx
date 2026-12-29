import { CalendarDays, CalendarOff, Rows3 } from "lucide-react";
import { Link } from "react-router-dom";

import { PageHeader } from "../../components/ui/PageHeader";
import { setParam, useWorkspaceParams } from "../../lib/workspaceParams";
import { cn } from "../../lib/utils";
import { useShopCapabilities, useWorkspace } from "./hooks";
import { DailyTimelineView } from "./schedule/DailyTimelineView";
import { toLocalIso } from "./schedule/DateStripBar";
import { MonthCalendarView } from "./schedule/MonthCalendarView";

type View = "day" | "month";

export function SchedulePage() {
  const { merchantId } = useWorkspace();
  const { slots } = useShopCapabilities(merchantId);
  const { params, update } = useWorkspaceParams();
  const day = params.get("date") ?? toLocalIso(new Date());
  const view: View = params.get("view") === "month" ? "month" : "day";
  const setDay = (value: string) => update((next) => setParam(next, "date", value));
  const setView = (value: View) =>
    update((next) => setParam(next, "view", value === "month" ? "month" : null));

  const views: Array<{ value: View; label: string; icon: typeof Rows3 }> = [
    { value: "day", label: "Day", icon: Rows3 },
    { value: "month", label: "Month", icon: CalendarDays },
  ];

  return (
    <div className="space-y-3">
      <PageHeader
        title="Appointments"
        actions={
          slots ? (
            <div className="spatial-tray flex rounded-xl p-0.5">
              {views.map(({ value, label, icon: Icon }) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={view === value}
                  onClick={() => setView(value)}
                  className={cn(
                    "spatial-segment flex h-9 items-center gap-1.5 rounded-[10px] px-2.5 text-[13px] font-medium",
                    view === value
                      ? "spatial-key spatial-key-primary"
                      : "text-ink-secondary hover:text-ink-primary",
                  )}
                >
                  <Icon className="h-4 w-4" />
                  {label}
                </button>
              ))}
            </div>
          ) : undefined
        }
      />
      {!slots ? (
        <div className="rounded-2xl spatial-inset border border-dashed border-border-strong p-6 text-center">
          <CalendarOff className="mx-auto mb-2 h-6 w-6 text-ink-muted" />
          <p className="text-[15px] font-medium">Bookings are off</p>
          <p className="mx-auto mt-1 max-w-sm text-[13px] text-ink-secondary">
            Turn on appointments in Appointment settings to manage your day, block
            time and reschedule bookings here.
          </p>
          <Link
            to="/app/appointments/settings"
            className="spatial-key spatial-key-secondary mt-3 inline-flex h-11 items-center justify-center rounded-xl border border-border-strong bg-surface px-4 text-[15px] font-medium text-ink-primary hover:bg-surface-hover"
          >
            Open appointment settings
          </Link>
        </div>
      ) : view === "day" ? (
        <DailyTimelineView merchantId={merchantId} day={day} onDayChange={setDay} />
      ) : (
        <MonthCalendarView
          merchantId={merchantId}
          day={day}
          onSelectDay={setDay}
          onOpenDay={(picked) =>
            update((next) => {
              setParam(next, "date", picked);
              next.delete("view");
            })
          }
        />
      )}
    </div>
  );
}
