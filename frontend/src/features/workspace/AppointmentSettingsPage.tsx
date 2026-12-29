import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, CalendarDays, Clock } from "lucide-react";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";

import { api, errorMessage } from "../../api/client";
import { Button } from "../../components/ui/Button";
import { PageHeader } from "../../components/ui/PageHeader";
import { useWorkspace } from "./hooks";
import { SchedulesManager } from "./settings/SchedulesManager";
import { SettingsSection } from "./settings/SettingsSection";
import { WeekHoursEditor } from "./settings/WeekHoursEditor";
import { ToggleRow } from "./settings/controls";
import { normalizeWeeklyHours, type DayHours } from "./settings/hours";

interface SettingsPayload {
  merchant: Record<string, unknown>;
  storefront: Record<string, unknown> | null;
}

/**
 * Dedicated appointment settings page. Opening it from the drawer is one tap;
 * it owns the booking switch, opening hours and appointment books instead of
 * burying them inside the main Settings screen.
 */
export function AppointmentSettingsPage() {
  const { merchantId } = useWorkspace();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [showHours, setShowHours] = useState(true);
  const [weeklyHours, setWeeklyHours] = useState<Record<string, DayHours>>({});
  const [slotsEnabled, setSlotsEnabled] = useState(false);
  const [servicesEnabled, setServicesEnabled] = useState(true);
  const [initial, setInitial] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const settings = useQuery({
    queryKey: ["settings", merchantId],
    queryFn: async () => {
      const { data, error: apiError } = await api.GET("/api/v1/m/{merchant_id}/settings", {
        params: { path: { merchant_id: merchantId } },
      });
      if (apiError) throw apiError;
      return data as unknown as SettingsPayload;
    },
  });

  useEffect(() => {
    const data = settings.data;
    if (!data) return;
    const merchant = data.merchant ?? {};
    const storefront = data.storefront ?? {};
    const flags = (merchant.feature_flags as Record<string, unknown> | null) ?? {};
    const services = flags.services !== false;
    const next = {
      showHours: Boolean(storefront.show_hours ?? true),
      weeklyHours: normalizeWeeklyHours(storefront.weekly_hours),
      slotsEnabled: services && flags.slots === true,
      servicesEnabled: services,
    };
    setShowHours(next.showHours);
    setWeeklyHours(next.weeklyHours);
    setSlotsEnabled(next.slotsEnabled);
    setServicesEnabled(next.servicesEnabled);
    setInitial(
      JSON.stringify({
        showHours: next.showHours,
        weeklyHours: next.weeklyHours,
        slotsEnabled: next.slotsEnabled,
      }),
    );
  }, [settings.data]);

  const dirty =
    initial !== "" &&
    JSON.stringify({ showHours, weeklyHours, slotsEnabled }) !== initial;

  const save = async () => {
    setBusy(true);
    setMessage("");
    setError("");
    try {
      const { error: apiError } = await api.PATCH("/api/v1/m/{merchant_id}/settings", {
        params: { path: { merchant_id: merchantId } },
        body: {
          merchant: {
            feature_flags: { slots: servicesEnabled && slotsEnabled },
          },
          storefront: {
            show_hours: showHours,
            weekly_hours: weeklyHours,
          },
        },
      });
      if (apiError) throw apiError;
      setInitial(JSON.stringify({ showHours, weeklyHours, slotsEnabled }));
      setMessage("Saved.");
      await queryClient.invalidateQueries({ queryKey: ["settings", merchantId] });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <PageHeader
        title="Appointment settings"
        back
        backTo="/app/appointments"
        actions={
          <Button
            variant="secondary"
            className="px-3 text-[13px]"
            leading={<CalendarDays className="h-4 w-4" />}
            onClick={() => navigate("/app/appointments")}
          >
            Calendar
          </Button>
        }
      />

      {message ? (
        <p className="spatial-banner rounded-xl bg-positive-50 border-positive-200 px-3 py-2 text-[13px] text-positive-700">
          {message}
        </p>
      ) : null}
      {error ? (
        <p className="spatial-banner rounded-xl bg-danger-50 border-danger-200 px-3 py-2 text-[13px] text-danger-700">
          {error}
        </p>
      ) : null}

      {settings.isLoading ? (
        <p className="text-sm text-ink-muted">Loading…</p>
      ) : settings.error ? (
        <div className="rounded-2xl border border-danger-200 bg-danger-50 p-4 text-center">
          <p className="text-[13px] text-danger-700">{errorMessage(settings.error)}</p>
          <Button variant="secondary" className="mt-2" onClick={() => void settings.refetch()}>
            Retry
          </Button>
        </div>
      ) : (
        <>
          <SettingsSection
            defaultOpen
            icon={<CalendarClock className="h-4 w-4" />}
            title="Appointments"
            description="Turn appointment booking on or off"
          >
            {servicesEnabled ? (
              <ToggleRow
                label="Appointments & time slots"
                hint="Adds the Appointments page and lets customers book a time"
                checked={slotsEnabled}
                tone="positive"
                offTone="attention"
                onChange={setSlotsEnabled}
              />
            ) : (
              <p className="spatial-inset rounded-xl px-3 py-2.5 text-[13px] text-ink-secondary">
                Appointments need Services. Turn on Services in Shop settings first.
              </p>
            )}
          </SettingsSection>

          <SettingsSection
            defaultOpen
            icon={<Clock className="h-4 w-4" />}
            title="Opening hours"
            description="When customers can visit or book"
          >
            <ToggleRow
              label="Show opening hours on my page"
              hint="Uses the hours below"
              checked={showHours}
              onChange={setShowHours}
            />
            <WeekHoursEditor hours={weeklyHours} onChange={setWeeklyHours} />
          </SettingsSection>

          {servicesEnabled && slotsEnabled ? (
            <SettingsSection
              defaultOpen
              icon={<CalendarDays className="h-4 w-4" />}
              title="Appointment books"
              description="Parallel schedules, capacity and slot step"
            >
              <SchedulesManager merchantId={merchantId} />
            </SettingsSection>
          ) : null}

          <div className="spatial-glass sticky bottom-[calc(5rem+env(safe-area-inset-bottom))] z-10 rounded-2xl p-2 shadow-e5 md:bottom-4">
            <div className="flex items-center gap-2">
              <span className="flex-1 px-2 text-[13px] text-ink-secondary">
                {message ? (
                  <span className="text-positive-700">{message}</span>
                ) : dirty ? (
                  "Unsaved changes"
                ) : (
                  "All changes saved"
                )}
              </span>
              <Button loading={busy} disabled={!dirty} onClick={() => void save()}>
                Save changes
              </Button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
