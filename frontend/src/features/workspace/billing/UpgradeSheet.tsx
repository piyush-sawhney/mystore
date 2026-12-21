import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Minus, Plus, Sparkles } from "lucide-react";
import { useEffect, useState } from "react";

import { api, errorMessage } from "../../../api/client";
import { AdaptiveSheet } from "../../../components/ui/AdaptiveSheet";
import { Button } from "../../../components/ui/Button";
import { MoneyAmount } from "../../../components/ui/MoneyAmount";
import { APP_NAME } from "../../../lib/brand";
import { loadRazorpay, openRazorpay, type RazorpaySuccess } from "../../../lib/razorpay";
import { cn } from "../../../lib/utils";
import { useWorkspace, type SubscriptionOverview } from "../hooks";

export interface PlanRow {
  plan_code: string;
  billing_interval: string;
  display_name: string;
  base_price_paise: number;
  included_seats: number;
  extra_seat_price_paise: number | null;
  period_days: number;
  kind: "base" | "addon";
  included_storage_mb: number;
  sort_order: number;
}

interface CheckoutResponse {
  payment_id: string;
  razorpay_order_id: string | null;
  razorpay_key_id: string | null;
  provider: string;
  amount_paise: number;
  subtotal_paise: number;
  credit_applied_paise: number;
  credit_balance_paise: number;
  status: string;
  prefill: Record<string, string>;
  notes: Record<string, string>;
}

interface PaymentRow {
  id: string;
  status: string;
}

const POLL_MS = 3000;
const POLL_LIMIT = 40;

function Stepper({
  label,
  hint,
  value,
  onChange,
  max,
  pricePaise,
}: {
  label: string;
  hint: string;
  value: number;
  onChange: (next: number) => void;
  max: number;
  pricePaise: number;
}) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-xl border border-border-subtle p-3">
      <div className="min-w-0">
        <p className="text-[15px] font-medium">{label}</p>
        <p className="text-[13px] text-ink-secondary">{hint}</p>
        {pricePaise ? (
          <p className="text-[13px] text-ink-muted">
            ₹{pricePaise / 100} each
          </p>
        ) : null}
      </div>
      <div className="flex items-center gap-1">
        <button
          type="button"
          aria-label={`Remove ${label}`}
          disabled={value <= 0}
          onClick={() => onChange(Math.max(0, value - 1))}
          className="grid h-11 w-11 place-items-center rounded-full border border-border-subtle text-ink-secondary disabled:opacity-40"
        >
          <Minus className="h-4 w-4" />
        </button>
        <span className="w-8 text-center text-[15px] font-semibold tabular">{value}</span>
        <button
          type="button"
          aria-label={`Add ${label}`}
          disabled={value >= max}
          onClick={() => onChange(Math.min(max, value + 1))}
          className="grid h-11 w-11 place-items-center rounded-full border border-border-subtle text-ink-secondary disabled:opacity-40"
        >
          <Plus className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}

export function UpgradeSheet({
  open,
  onOpenChange,
  overview,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  overview?: SubscriptionOverview;
}) {
  const { merchantId } = useWorkspace();
  const queryClient = useQueryClient();
  const [interval, setInterval] = useState<"quarterly" | "yearly">("quarterly");
  const [seats, setSeats] = useState(0);
  const [storage, setStorage] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pendingPaymentId, setPendingPaymentId] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setSeats(0);
    setStorage(0);
    setError("");
    setNotice("");
  }, [open]);

  const plans = useQuery({
    queryKey: ["plans"],
    queryFn: async () => {
      const { data, error: apiError } = await api.GET("/api/v1/public/plans");
      if (apiError) throw apiError;
      return data as unknown as PlanRow[];
    },
  });

  const poll = useQuery({
    queryKey: ["upgrade-payment", merchantId, pendingPaymentId],
    queryFn: async () => {
      const { data, error: apiError } = await api.GET(
        "/api/v1/m/{merchant_id}/billing/payments/{payment_id}",
        {
          params: {
            path: { merchant_id: merchantId, payment_id: pendingPaymentId ?? "" },
          },
        },
      );
      if (apiError) throw apiError;
      return data as unknown as PaymentRow;
    },
    enabled: Boolean(pendingPaymentId),
    refetchInterval: (query) => {
      if (query.state.data?.status !== "pending") return false;
      return query.state.dataUpdateCount < POLL_LIMIT ? POLL_MS : false;
    },
  });

  useEffect(() => {
    const status = poll.data?.status;
    if (!pendingPaymentId || !status) return;
    if (status === "paid") {
      setNotice("Payment received. Your plan is now active.");
      setPendingPaymentId(null);
      void queryClient.invalidateQueries();
    } else if (status === "failed") {
      setError("The payment did not go through. You can try again.");
      setPendingPaymentId(null);
    }
  }, [poll.data, pendingPaymentId, queryClient]);

  const all = plans.data ?? [];
  const basePlans = all.filter(
    (plan) => plan.kind === "base" && plan.billing_interval === interval,
  );
  const base = basePlans[0];
  const seatPlan = all.find((plan) => plan.plan_code === (interval === "quarterly" ? "seat_qtr_v1" : "seat_yr_v1"));
  const storagePlan = all.find(
    (plan) =>
      plan.plan_code ===
      (interval === "quarterly" ? "storage_2gb_qtr_v1" : "storage_2gb_yr_v1"),
  );
  const seatRate = seatPlan?.base_price_paise ?? 0;
  const storageRate = storagePlan?.base_price_paise ?? 0;
  const currentSeats = Number(overview?.subscription?.extra_staff_seats ?? 0);
  const currentStorage = Number(overview?.subscription?.extra_storage_packs ?? 0);
  const creditBalance = overview?.credit_balance_paise ?? 0;

  const subtotal =
    (base?.base_price_paise ?? 0) + seats * seatRate + storage * storageRate;
  const creditApplied = Math.min(creditBalance, subtotal);
  const netPayable = subtotal - creditApplied;

  const verify = async (response: RazorpaySuccess, paymentId: string) => {
    if (!response.razorpay_order_id) {
      setError("Razorpay did not return an order id. Please retry.");
      return;
    }
    const { error: apiError } = await api.POST(
      "/api/v1/m/{merchant_id}/billing/checkout/verify",
      {
        params: { path: { merchant_id: merchantId } },
        body: {
          razorpay_order_id: response.razorpay_order_id,
          razorpay_payment_id: response.razorpay_payment_id,
          razorpay_signature: response.razorpay_signature,
        },
      },
    );
    if (apiError) {
      setError(errorMessage(apiError));
      return;
    }
    setNotice("Payment verified. Activating your plan…");
    setPendingPaymentId(paymentId);
  };

  const pay = async () => {
    if (!base) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const samePlan =
        String(overview?.subscription?.plan_code) === base.plan_code &&
        String(overview?.subscription?.billing_interval) === base.billing_interval;
      const { data, error: apiError } = await api.POST(
        "/api/v1/m/{merchant_id}/billing/checkout",
        {
          params: { path: { merchant_id: merchantId } },
          body: {
            plan_code: base.plan_code as "base_qtr_v1",
            billing_interval: interval,
            payment_purpose: samePlan ? "plan_renewal" : "plan_upgrade",
            extra_seats_delta: seats,
            storage_packs_delta: storage,
          },
        },
      );
      if (apiError) throw apiError;
      const checkout = data as unknown as CheckoutResponse;
      if (checkout.status === "paid") {
        setNotice("Plan activated with your referral credit.");
        await queryClient.invalidateQueries();
        return;
      }
      if (checkout.provider === "local" || !checkout.razorpay_key_id) {
        setNotice(
          "Checkout created in local mode. Add Razorpay test keys to complete a payment.",
        );
        return;
      }
      const loaded = await loadRazorpay();
      if (!loaded) {
        setError("Could not load Razorpay Checkout. Check your connection and retry.");
        return;
      }
      openRazorpay({
        key: checkout.razorpay_key_id,
        amount: checkout.amount_paise,
        currency: "INR",
        name: APP_NAME,
        description: base.display_name,
        order_id: checkout.razorpay_order_id ?? undefined,
        prefill: checkout.prefill,
        notes: checkout.notes,
        theme: { color: "#0F5C5C" },
        retry: { enabled: true },
        modal: {
          ondismiss: () => setNotice("Checkout closed. No payment was recorded."),
        },
        handler: (response) => void verify(response, checkout.payment_id),
      });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AdaptiveSheet
      open={open}
      onOpenChange={onOpenChange}
      title="Upgrade your plan"
      description="Every feature is included. Paid plans remove the monthly order cap and add seats or storage."
      footer={
        <Button className="w-full" size="lg" loading={busy} disabled={!base} onClick={() => void pay()}>
          {netPayable === 0 ? "Activate with credit" : `Pay ₹${netPayable / 100}`}
        </Button>
      }
    >
      <div className="space-y-4 pb-2">
        {notice ? (
          <p className="rounded-xl bg-positive-50 px-3 py-2 text-[13px] text-positive-700">{notice}</p>
        ) : null}
        {error ? (
          <p className="rounded-xl bg-danger-50 px-3 py-2 text-[13px] text-danger-700">{error}</p>
        ) : null}

        <div className="inline-flex rounded-full border border-border-subtle bg-surface p-1 text-[13px] font-medium">
          {(["quarterly", "yearly"] as const).map((value) => (
            <button
              key={value}
              onClick={() => setInterval(value)}
              className={cn(
                "min-h-9 rounded-full px-4 capitalize",
                interval === value ? "bg-brand-600 text-white" : "text-ink-secondary",
              )}
            >
              {value}
            </button>
          ))}
        </div>

        {base ? (
          <div className="rounded-2xl border border-brand-200 bg-brand-50/60 p-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[15px] font-semibold">{base.display_name}</p>
                <p className="text-[13px] text-ink-secondary">
                  {base.included_seats} owner seat · {base.period_days} days
                </p>
              </div>
              <MoneyAmount paise={base.base_price_paise} size="lg" />
            </div>
            <ul className="mt-3 space-y-1.5 text-[13px] text-ink-secondary">
              {[
                "Unlimited confirmed orders",
                "1 GB media storage included",
                "All features unlocked",
                "Old data and shop page stay free forever",
              ].map((line) => (
                <li key={line} className="flex items-center gap-1.5">
                  <Check className="h-3.5 w-3.5 text-positive-700" /> {line}
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <p className="text-[15px] text-ink-secondary">Loading plans…</p>
        )}

        <div className="space-y-2">
          <Stepper
            label="Extra team seats"
            hint={`Included: owner only · ${currentSeats} purchased`}
            value={seats}
            onChange={setSeats}
            max={22 - currentSeats}
            pricePaise={seatRate}
          />
          <Stepper
            label="Extra 2 GB storage"
            hint={`Included: 1 GB · ${currentStorage} packs`}
            value={storage}
            onChange={setStorage}
            max={100 - currentStorage}
            pricePaise={storageRate}
          />
        </div>

        <div className="space-y-1.5 rounded-xl bg-surface-subtle p-3 text-[15px]">
          <div className="flex justify-between">
            <span className="text-ink-secondary">Subtotal</span>
            <MoneyAmount paise={subtotal} />
          </div>
          {creditApplied > 0 ? (
            <div className="flex justify-between text-positive-700">
              <span>Referral credit</span>
              <span>-₹{creditApplied / 100}</span>
            </div>
          ) : null}
          <div className="flex justify-between border-t border-border-subtle pt-1.5 font-semibold">
            <span>To pay</span>
            <MoneyAmount paise={netPayable} />
          </div>
          <p className="flex items-center gap-1 pt-1 text-xs text-ink-muted">
            <Sparkles className="h-3 w-3" /> GST included. Add-ons bought mid-cycle
            are prorated at checkout.
          </p>
        </div>

        <p className="text-center text-xs text-ink-muted">
          By paying you accept our{" "}
          <a href="/terms" className="text-brand-600 underline">
            Terms
          </a>{" "}
          and{" "}
          <a href="/refund-policy" className="text-brand-600 underline">
            Refund Policy
          </a>
          .
        </p>
      </div>
    </AdaptiveSheet>
  );
}
