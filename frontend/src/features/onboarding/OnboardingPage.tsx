import { useState } from "react";
import { Navigate, useNavigate } from "react-router-dom";

import { api, errorMessage } from "../../api/client";
import { useAuth } from "../../auth/AuthProvider";
import { Button } from "../../components/ui/Button";
import { PhoneInput, TextInput } from "../../components/ui/Field";
import { PageSpinner } from "../../components/ui/PageSpinner";
import { SwitchRow } from "../../components/ui/Switches";
import { shopSetupGuideActiveKey } from "../../lib/setupGuide";
import { cn } from "../../lib/utils";
import { DEFAULT_DAY_HOURS } from "../workspace/settings/hours";

const WEEKDAYS = [
  { key: "mon", label: "Mon" },
  { key: "tue", label: "Tue" },
  { key: "wed", label: "Wed" },
  { key: "thu", label: "Thu" },
  { key: "fri", label: "Fri" },
  { key: "sat", label: "Sat" },
  { key: "sun", label: "Sun" },
] as const;

type Offers = "products" | "products_services" | "services";

function ChoiceButton({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      data-active={active || undefined}
      className={cn(
        "spatial-chip min-h-11 w-full rounded-xl border px-3 text-[14px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-brand-200",
        active
          ? "border-brand-600 bg-brand-50 text-brand-700 ring-1 ring-brand-200"
          : "border-border-subtle bg-surface text-ink-secondary",
      )}
    >
      {children}
    </button>
  );
}

function CheckRow({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return <SwitchRow label={label} hint={hint} checked={checked} onChange={onChange} />;
}

/**
 * Day-1 onboarding: name, WhatsApp and what the shop sells. Offer answers set
 * the feature flags that gate Appointments, booking and plan UI. Subscriptions
 * are one capability for both products and services; appointments are
 * service-only. Businesses that take appointments also set their opening hours
 * right away, otherwise the slot picker would have nothing to show.
 */
export function OnboardingPage() {
  const { user, merchantId, loading, reload, switchMerchant } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState({ display_name: "", whatsapp_number: "" });
  const [offers, setOffers] = useState<Offers | null>(null);
  const [subscriptions, setSubscriptions] = useState(false);
  const [appointments, setAppointments] = useState(false);
  const [collectAddress, setCollectAddress] = useState(true);
  // B2B billing is opt-in: most shops bill personal customers only.
  const [collectCustomerGst, setCollectCustomerGst] = useState(false);
  const [openTime, setOpenTime] = useState(DEFAULT_DAY_HOURS.open);
  const [closeTime, setCloseTime] = useState(DEFAULT_DAY_HOURS.close);
  const [days, setDays] = useState<string[]>(WEEKDAYS.map((day) => day.key));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // Wait for the session check, otherwise a hard reload bounces to /login
  // before /auth/me has answered.
  if (loading) return <PageSpinner />;
  if (!user) return <Navigate to="/login" replace />;
  if (merchantId) return <Navigate to="/app" replace />;

  const takesServices = offers === "products_services" || offers === "services";
  const takesAppointments = takesServices && appointments;

  const chooseOffer = (next: Offers) => {
    setOffers(next);
    // Appointments only exist for services; clear the hidden answer when the
    // shop switches to products-only so switching back does not revive it.
    if (next === "products") setAppointments(false);
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (offers === null) {
      setError("Tell us what you sell.");
      return;
    }
    if (takesAppointments && days.length === 0) {
      setError("Pick at least one working day.");
      return;
    }
    if (takesAppointments && closeTime <= openTime) {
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
          offers,
          subscriptions,
          appointments: takesAppointments,
          collect_customer_address: collectAddress,
          collect_customer_gst: collectCustomerGst,
          weekly_hours: takesAppointments
            ? Object.fromEntries(
                days.map((day) => [day, { open: openTime, close: closeTime }]),
              )
            : undefined,
        },
      });
      if (apiError || !data) throw apiError ?? new Error("Could not create shop");
      localStorage.setItem(shopSetupGuideActiveKey(data.merchant_id), "1");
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
        className="w-full max-w-sm spatial-card rounded-2xl p-6 shadow-e3"
      >
        <h1 className="spatial-title text-xl font-semibold">Name your shop</h1>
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
          <PhoneInput
            label="Phone number"
            name="whatsapp_number"
            value={form.whatsapp_number}
            onChange={(event) =>
              setForm((current) => ({ ...current, whatsapp_number: event.target.value }))
            }
            required
          />

          <div className="space-y-2 pt-1">
            <p className="text-[15px] font-medium">What do you sell?</p>
            <div className="grid grid-cols-2 gap-2">
              <ChoiceButton
                active={offers === "products"}
                onClick={() => chooseOffer("products")}
              >
                Products
              </ChoiceButton>
              <ChoiceButton
                active={offers === "services"}
                onClick={() => chooseOffer("services")}
              >
                Services
              </ChoiceButton>
              <div className="col-span-2">
                <ChoiceButton
                  active={offers === "products_services"}
                  onClick={() => chooseOffer("products_services")}
                >
                  Both products and services
                </ChoiceButton>
              </div>
            </div>
          </div>

          <div className="space-y-1 spatial-inset rounded-xl p-3">
            <p className="text-[15px] font-medium">Do you also offer</p>
            <p className="text-[12px] text-ink-muted">
              Pick any that apply, or leave this off for one-time sales - you can change this
              later.
            </p>
            <CheckRow
              label="Subscriptions (weekly / monthly)"
              hint="Repeat orders for products or recurring services"
              checked={subscriptions}
              onChange={setSubscriptions}
            />
            {takesServices ? (
              <CheckRow
                label="Appointments & time slots"
                hint="Customers pick a time"
                checked={appointments}
                onChange={setAppointments}
              />
            ) : null}
          </div>

          <div className="space-y-2 pt-1">
            <p className="text-[15px] font-medium">Do you need customer addresses?</p>
            <p className="text-[12px] text-ink-muted">
              Used for delivery and billing. Turn it off and we will not ask for or
              store addresses.
            </p>
            <div className="grid grid-cols-2 gap-2">
              <ChoiceButton
                active={collectAddress}
                onClick={() => setCollectAddress(true)}
              >
                Yes, keep addresses
              </ChoiceButton>
              <ChoiceButton
                active={!collectAddress}
                onClick={() => setCollectAddress(false)}
              >
                No, skip them
              </ChoiceButton>
            </div>
          </div>

          <div className="space-y-2 pt-1">
            <p className="text-[15px] font-medium">Do you bill other businesses (B2B)?</p>
            <p className="text-[12px] text-ink-muted">
              Yes asks customers for a GSTIN and legal name on bills. Most shops selling
              to personal customers can leave this off.
            </p>
            <div className="grid grid-cols-2 gap-2">
              <ChoiceButton
                active={collectCustomerGst}
                onClick={() => setCollectCustomerGst(true)}
              >
                Yes, B2B billing
              </ChoiceButton>
              <ChoiceButton
                active={!collectCustomerGst}
                onClick={() => setCollectCustomerGst(false)}
              >
                No, personal customers only
              </ChoiceButton>
            </div>
          </div>

          {takesAppointments ? (
            <div className="space-y-3 spatial-inset rounded-xl p-3">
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
                            ? "bg-brand-600 text-ink-inverse"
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
          <p className="spatial-banner mt-3 rounded-xl bg-danger-50 border-danger-200 px-3 py-2 text-[13px] text-danger-700">{error}</p>
        ) : null}
        <Button type="submit" size="lg" className="mt-5 w-full" loading={busy}>
          Open my shop
        </Button>
      </form>
    </div>
  );
}
