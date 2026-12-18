import { useState } from "react";
import { Navigate, useNavigate } from "react-router-dom";

import { api, errorMessage } from "../../api/client";
import { useAuth } from "../../auth/AuthProvider";
import { Button } from "../../components/ui/Button";
import { TextInput } from "../../components/ui/Field";
import { cn } from "../../lib/utils";

const WEEKDAYS = [
  { key: "mon", label: "Mon" },
  { key: "tue", label: "Tue" },
  { key: "wed", label: "Wed" },
  { key: "thu", label: "Thu" },
  { key: "fri", label: "Fri" },
  { key: "sat", label: "Sat" },
  { key: "sun", label: "Sun" },
] as const;

/**
 * Day-1 onboarding: name, WhatsApp and one setup question. Businesses that take
 * appointments also set their opening hours right away, otherwise the slot
 * picker would have nothing to show.
 */
export function OnboardingPage() {
  const { user, merchantId, reload, switchMerchant } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState({ display_name: "", whatsapp_number: "" });
  const [acceptsBookings, setAcceptsBookings] = useState<boolean | null>(null);
  const [openTime, setOpenTime] = useState("10:00");
  const [closeTime, setCloseTime] = useState("19:00");
  const [days, setDays] = useState<string[]>(WEEKDAYS.slice(0, 6).map((day) => day.key));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  if (!user) return <Navigate to="/login" replace />;
  if (merchantId) return <Navigate to="/app" replace />;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (acceptsBookings === null) {
      setError("Tell us whether you take bookings.");
      return;
    }
    if (acceptsBookings && days.length === 0) {
      setError("Pick at least one working day.");
      return;
    }
    if (acceptsBookings && closeTime <= openTime) {
      setError("Closing time must be after opening time.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const { data, error: apiError } = await api.POST("/api/v1/merchants", {
        body: {
          display_name: form.display_name.trim(),
          whatsapp_number: form.whatsapp_number.trim(),
          accepts_bookings: acceptsBookings,
          weekly_hours: acceptsBookings
            ? Object.fromEntries(
                days.map((day) => [day, { open: openTime, close: closeTime }]),
              )
            : undefined,
        },
      });
      if (apiError || !data) throw apiError ?? new Error("Could not create shop");
      await reload();
      switchMerchant(data.merchant_id);
      navigate("/app", { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-dvh items-center justify-center bg-canvas px-4 py-8">
      <form
        onSubmit={submit}
        className="w-full max-w-sm rounded-2xl border border-border-subtle bg-surface p-6 shadow-card"
      >
        <h1 className="text-xl font-semibold tracking-tight">Name your shop</h1>
        <p className="mt-1 text-[15px] text-ink-secondary">
          That is all we need. Your page goes live right away.
        </p>
        <div className="mt-5 space-y-3">
          <TextInput
            label="Business name"
            name="display_name"
            placeholder="Sharma General Store"
            value={form.display_name}
            onChange={(event) =>
              setForm((current) => ({ ...current, display_name: event.target.value }))
            }
            required
          />
          <TextInput
            label="WhatsApp number"
            name="whatsapp_number"
            type="tel"
            inputMode="tel"
            placeholder="+91 98111 22334"
            value={form.whatsapp_number}
            onChange={(event) =>
              setForm((current) => ({ ...current, whatsapp_number: event.target.value }))
            }
            required
          />

          <div className="space-y-2 pt-1">
            <p className="text-[15px] font-medium">Do you take appointments or bookings?</p>
            <p className="text-[13px] text-ink-secondary">
              Services, consultations, classes - anything a customer books for a time.
            </p>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                aria-pressed={acceptsBookings === true}
                onClick={() => setAcceptsBookings(true)}
                className={cn(
                  "min-h-11 rounded-xl border px-3 text-[14px] font-medium transition-colors",
                  acceptsBookings === true
                    ? "border-brand-600 bg-brand-50 text-brand-700 ring-1 ring-brand-200"
                    : "border-border-subtle bg-surface text-ink-secondary",
                )}
              >
                Yes, I take bookings
              </button>
              <button
                type="button"
                aria-pressed={acceptsBookings === false}
                onClick={() => setAcceptsBookings(false)}
                className={cn(
                  "min-h-11 rounded-xl border px-3 text-[14px] font-medium transition-colors",
                  acceptsBookings === false
                    ? "border-brand-600 bg-brand-50 text-brand-700 ring-1 ring-brand-200"
                    : "border-border-subtle bg-surface text-ink-secondary",
                )}
              >
                No, walk-ins only
              </button>
            </div>
          </div>

          {acceptsBookings ? (
            <div className="space-y-3 rounded-xl bg-surface-subtle p-3">
              <div className="grid grid-cols-2 gap-2">
                <TextInput
                  label="Open at"
                  type="time"
                  value={openTime}
                  onChange={(event) => setOpenTime(event.target.value)}
                />
                <TextInput
                  label="Close at"
                  type="time"
                  value={closeTime}
                  onChange={(event) => setCloseTime(event.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <p className="text-[13px] font-medium text-ink-secondary">Working days</p>
                <div className="flex flex-wrap gap-1.5">
                  {WEEKDAYS.map((day) => {
                    const active = days.includes(day.key);
                    return (
                      <button
                        key={day.key}
                        type="button"
                        aria-pressed={active}
                        onClick={() =>
                          setDays((current) =>
                            active
                              ? current.filter((entry) => entry !== day.key)
                              : [...current, day.key],
                          )
                        }
                        className={cn(
                          "h-9 rounded-full px-3 text-[13px] font-medium transition-colors",
                          active
                            ? "bg-brand-600 text-white"
                            : "border border-border-subtle bg-surface text-ink-secondary",
                        )}
                      >
                        {day.label}
                      </button>
                    );
                  })}
                </div>
              </div>
              <p className="text-xs text-ink-muted">
                Customers can only book inside these hours. Change them anytime in
                Settings.
              </p>
            </div>
          ) : null}
        </div>
        {error ? (
          <p className="mt-3 rounded-xl bg-danger-50 px-3 py-2 text-[13px] text-danger-700">{error}</p>
        ) : null}
        <Button type="submit" size="lg" className="mt-5 w-full" loading={busy}>
          Open my shop
        </Button>
      </form>
    </div>
  );
}
