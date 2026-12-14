import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Download, Sparkles } from "lucide-react";
import { useState } from "react";

import { api, errorMessage } from "../../api/client";
import { AdaptiveSheet } from "../../components/ui/AdaptiveSheet";
import { Button } from "../../components/ui/Button";
import { TextInput } from "../../components/ui/Field";
import { MoneyAmount } from "../../components/ui/MoneyAmount";
import { StatusBadge } from "../../components/ui/StatusBadge";
import { PageHeader } from "../../components/ui/PageHeader";
import { APP_NAME, APP_SLUG } from "../../lib/brand";
import { formatDate } from "../../lib/utils";
import { useSubscription, useWorkspace } from "./hooks";

interface PlanRow {
  plan_code: string;
  billing_interval: string;
  display_name: string;
  base_price_paise: number;
  included_seats: number;
  extra_seat_price_paise: number | null;
  period_days: number;
}

interface CheckoutResponse {
  payment_id: string;
  razorpay_order_id: string;
  razorpay_key_id: string | null;
  amount_paise: number;
  gross_amount_paise: number;
  prefill: Record<string, string>;
}

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => { open: () => void };
  }
}

function loadRazorpay(): Promise<boolean> {
  if (window.Razorpay) return Promise.resolve(true);
  return new Promise((resolve) => {
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.onload = () => resolve(Boolean(window.Razorpay));
    script.onerror = () => resolve(false);
    document.head.appendChild(script);
  });
}

export function BillingPage() {
  const { merchantId } = useWorkspace();
  const queryClient = useQueryClient();
  const { data: overview } = useSubscription(merchantId);
  const [selected, setSelected] = useState<PlanRow | null>(null);
  const [seatTarget, setSeatTarget] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  const plans = useQuery({
    queryKey: ["plans"],
    queryFn: async () => {
      const { data, error: apiError } = await api.GET("/api/v1/public/plans");
      if (apiError) throw apiError;
      return data as unknown as PlanRow[];
    },
  });

  const payments = useQuery({
    queryKey: ["payments", merchantId],
    queryFn: async () => {
      const { data, error: apiError } = await api.GET(
        "/api/v1/m/{merchant_id}/billing/payments",
        { params: { path: { merchant_id: merchantId } } },
      );
      if (apiError) throw apiError;
      return data as unknown as { items: Array<Record<string, unknown>> };
    },
  });

  const entitlements = overview?.entitlements;
  const subscription = overview?.subscription as Record<string, unknown> | undefined;

  const startCheckout = async (plan: PlanRow) => {
    setBusy(true);
    setError("");
    try {
      const { data, error: apiError } = await api.POST(
        "/api/v1/m/{merchant_id}/billing/checkout",
        {
          params: { path: { merchant_id: merchantId } },
          body: {
            plan_code: plan.plan_code as "solo",
            billing_interval: plan.billing_interval as "quarterly",
            payment_purpose: "plan_upgrade",
            extra_seats_delta: 0,
          },
        },
      );
      if (apiError) throw apiError;
      const checkout = data as unknown as CheckoutResponse;
      setSelected(null);
      const loaded = await loadRazorpay();
      if (!loaded || !window.Razorpay || !checkout.razorpay_key_id) {
        setNotice(
          "Payment order created. Complete it from your UPI app, then refresh this page.",
        );
        return;
      }
      new window.Razorpay({
        key: checkout.razorpay_key_id,
        amount: checkout.amount_paise,
        currency: "INR",
        name: APP_NAME,
        description: plan.display_name,
        order_id: checkout.razorpay_order_id,
        prefill: checkout.prefill,
        theme: { color: "#0F5C5C" },
        handler: () => {
          setNotice("Payment received. Your plan updates in a few seconds.");
          void queryClient.invalidateQueries();
        },
      }).open();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const scheduleSeats = async () => {
    setBusy(true);
    setError("");
    try {
      const { error: apiError } = await api.POST(
        "/api/v1/m/{merchant_id}/billing/seats/schedule",
        {
          params: { path: { merchant_id: merchantId } },
          body: { extra_staff_seats: Number(seatTarget) },
        },
      );
      if (apiError) throw apiError;
      setNotice("Seat change scheduled for the next renewal.");
      setSeatTarget("");
      await queryClient.invalidateQueries();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const downloadBill = async (paymentId: string) => {
    const { data, error: apiError } = await api.GET(
      "/api/v1/m/{merchant_id}/billing/payments/{payment_id}",
      { params: { path: { merchant_id: merchantId, payment_id: paymentId } } },
    );
    if (apiError) {
      setError(errorMessage(apiError));
      return;
    }
    const payment = data as unknown as Record<string, unknown>;
    const text = [
      `${APP_NAME} - Platform Tax Invoice`,
      `Invoice: ${payment.platform_invoice_number ?? "Pending"}`,
      `Date: ${formatDate(String(payment.captured_at ?? payment.created_at))}`,
      `Amount: ₹${Number(payment.gross_amount_paise) / 100}`,
      `Taxable: ₹${Number(payment.taxable_amount_paise) / 100}`,
      `CGST: ₹${Number(payment.cgst_paise) / 100}  SGST: ₹${Number(payment.sgst_paise) / 100}  IGST: ₹${Number(payment.igst_paise) / 100}`,
      "SAC: 998314 (IT design & SaaS hosting)",
    ].join("\n");
    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${APP_SLUG}-invoice-${paymentId}.txt`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-3">
      <PageHeader title="Plan & Billing" back />
      {notice ? (
        <p className="rounded-xl bg-positive-50 px-3 py-2 text-[13px] text-positive-700">{notice}</p>
      ) : null}
      {error ? (
        <p className="rounded-xl bg-danger-50 px-3 py-2 text-[13px] text-danger-700">{error}</p>
      ) : null}

      <section className="rounded-2xl border border-border-subtle bg-surface p-4 shadow-card">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-[13px] text-ink-secondary">Current plan</p>
            <p className="text-lg font-semibold capitalize">
              {String(entitlements?.effective_plan ?? "free_basic").replace(/_/g, " ")}
            </p>
          </div>
          <StatusBadge status={String(entitlements?.status ?? "trialing")} />
        </div>
        <div className="mt-2 grid grid-cols-2 gap-2 text-[13px] text-ink-secondary">
          <p>
            Seats: {entitlements?.active_seats_count ?? 0} of{" "}
            {entitlements?.max_active_seats ?? 1}
          </p>
          <p>
            {entitlements?.in_grace_period
              ? "Grace period"
              : entitlements?.days_remaining
                ? `${entitlements.days_remaining} days left`
                : ""}
          </p>
          {subscription?.trial_ends_at ? (
            <p>Trial ends {formatDate(String(subscription.trial_ends_at))}</p>
          ) : null}
          {subscription?.current_period_end ? (
            <p>Renews {formatDate(String(subscription.current_period_end))}</p>
          ) : null}
        </div>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-semibold">Choose a plan</h2>
        {(plans.data ?? [])
          .filter((plan) => plan.plan_code !== "free_basic" && plan.plan_code !== "trial_90d")
          .map((plan) => (
            <button
              key={`${plan.plan_code}-${plan.billing_interval}`}
              onClick={() => setSelected(plan)}
              className="flex w-full items-center justify-between rounded-2xl border border-border-subtle bg-surface p-4 text-left shadow-card hover:border-brand-200"
            >
              <div>
                <p className="text-[15px] font-semibold capitalize">
                  {plan.display_name} · {plan.billing_interval}
                </p>
                <p className="text-[13px] text-ink-secondary">
                  {plan.included_seats} seats included
                  {plan.extra_seat_price_paise
                    ? ` · extra seat ₹${plan.extra_seat_price_paise / 100}`
                    : ""}
                </p>
              </div>
              <MoneyAmount paise={plan.base_price_paise} size="lg" />
            </button>
          ))}
      </section>

      <section className="rounded-2xl border border-border-subtle bg-surface p-4 shadow-card">
        <h2 className="mb-2 text-base font-semibold">Extra staff seats</h2>
        <div className="flex items-end gap-2">
          <div className="flex-1">
            <TextInput
              label="Seats for next cycle"
              inputMode="numeric"
              value={seatTarget}
              onChange={(event) => setSeatTarget(event.target.value)}
            />
          </div>
          <Button variant="secondary" loading={busy} onClick={() => void scheduleSeats()}>
            Schedule
          </Button>
        </div>
      </section>

      <section className="rounded-2xl border border-border-subtle bg-surface shadow-card">
        <h2 className="border-b border-border-subtle px-4 py-3 text-base font-semibold">
          Payment history
        </h2>
        {(payments.data?.items ?? []).length === 0 ? (
          <p className="px-4 py-3 text-[15px] text-ink-secondary">No payments yet.</p>
        ) : (
          <ul className="divide-y divide-border-subtle">
            {(payments.data?.items ?? []).map((payment) => (
              <li key={String(payment.id)} className="flex items-center gap-2 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[15px] capitalize">
                    {String(payment.target_plan_code)} · {String(payment.target_interval)}
                  </p>
                  <p className="text-[13px] text-ink-secondary">
                    {formatDate(String(payment.created_at))} ·{" "}
                    {String(payment.platform_invoice_number ?? "pending")}
                  </p>
                </div>
                <StatusBadge status={String(payment.status)} />
                <MoneyAmount paise={Number(payment.gross_amount_paise)} size="sm" />
                <button
                  aria-label="Download bill"
                  onClick={() => void downloadBill(String(payment.id))}
                  className="grid h-11 w-11 place-items-center rounded-full text-ink-secondary hover:bg-surface-subtle"
                >
                  <Download className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <AdaptiveSheet
        open={selected !== null}
        onOpenChange={(open) => {
          if (!open) setSelected(null);
        }}
        title={selected ? `Switch to ${selected.display_name}` : "Plan"}
        description="All prices include 18% GST. Pay by UPI."
        footer={
          <Button
            className="w-full"
            size="lg"
            loading={busy}
            onClick={() => selected && void startCheckout(selected)}
          >
            Continue to pay
          </Button>
        }
      >
        {selected ? (
          <div className="space-y-2 pb-2">
            <div className="flex justify-between text-[15px]">
              <span>Plan price</span>
              <MoneyAmount paise={selected.base_price_paise} />
            </div>
            <div className="flex justify-between text-[13px] text-ink-secondary">
              <span>Billed every</span>
              <span>{selected.period_days} days</span>
            </div>
            <ul className="mt-2 space-y-1.5 text-[15px]">
              {[
                "Unlimited items, orders and customers",
                "Your shop page stays live",
                "Full data export, always free",
              ].map((line) => (
                <li key={line} className="flex items-center gap-2">
                  <Check className="h-4 w-4 text-positive-700" /> {line}
                </li>
              ))}
            </ul>
            <p className="flex items-center gap-1 pt-2 text-xs text-ink-muted">
              <Sparkles className="h-3 w-3" /> Upgrade unlocks instantly after payment.
            </p>
          </div>
        ) : null}
      </AdaptiveSheet>
    </div>
  );
}
