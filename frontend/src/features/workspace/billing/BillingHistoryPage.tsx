import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CreditCard, Download, HardDrive, IndianRupee, Users } from "lucide-react";
import { useState } from "react";
import { useSearchParams } from "react-router-dom";

import { api, errorMessage } from "../../../api/client";
import { Button } from "../../../components/ui/Button";
import { ConfirmButton } from "../../../components/ui/ConfirmButton";
import { MoneyAmount } from "../../../components/ui/MoneyAmount";
import { PageHeader } from "../../../components/ui/PageHeader";
import { StatusBadge } from "../../../components/ui/StatusBadge";
import { APP_NAME, APP_SLUG } from "../../../lib/brand";
import { formatDate } from "../../../lib/utils";
import { useSubscription, useWorkspace } from "../hooks";
import { UpgradeSheet } from "./UpgradeSheet";

interface InvoiceRow {
  id: string;
  status: string;
  target_plan_code?: string;
  target_interval?: string;
  platform_invoice_number?: string | null;
  gross_amount_paise?: number;
  created_at?: string;
}

function formatStorage(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  if (mb >= 1024) return `${(mb / 1024).toFixed(1)} GB`;
  return `${mb.toFixed(mb < 10 ? 1 : 0)} MB`;
}

export function BillingHistoryPage() {
  const { merchantId } = useWorkspace();
  const queryClient = useQueryClient();
  const { data: overview } = useSubscription(merchantId);
  const [params, setParams] = useSearchParams();
  const [upgradeOpen, setUpgradeOpen] = useState(params.get("upgrade") === "1");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const invoices = useQuery({
    queryKey: ["invoices", merchantId],
    queryFn: async () => {
      const { data, error: apiError } = await api.GET(
        "/api/v1/m/{merchant_id}/billing/payments",
        { params: { path: { merchant_id: merchantId } } },
      );
      if (apiError) throw apiError;
      return data as unknown as { items: InvoiceRow[] };
    },
  });

  const referrals = useQuery({
    queryKey: ["referral-summary", merchantId],
    queryFn: async () => {
      const { data, error: apiError } = await api.GET(
        "/api/v1/m/{merchant_id}/billing/referrals/summary",
        { params: { path: { merchant_id: merchantId } } },
      );
      if (apiError) throw apiError;
      return data as unknown as {
        shops_referred_trial_count: number;
        potential_credit_paise: number;
        pending_hold_paise: number;
        unlocked_credit_balance_paise: number;
      };
    },
  });

  const entitlements = overview?.entitlements;
  const subscription = overview?.subscription as Record<string, unknown> | undefined;
  const limits = entitlements?.limits ?? {};
  const orderCap = limits.max_monthly_confirmed_orders as number | null | undefined;
  const monthlyUsed = Number(entitlements?.monthly_confirmed_orders ?? 0);
  const storageCapMb = Number(limits.r2_storage_mb ?? 0);
  const storageUsed = Number(entitlements?.storage_bytes_used ?? 0);
  const deletionScheduled = Boolean(overview?.deletion_scheduled_for);

  const closeUpgrade = (open: boolean) => {
    setUpgradeOpen(open);
    if (!open && params.get("upgrade")) {
      const next = new URLSearchParams(params);
      next.delete("upgrade");
      setParams(next, { replace: true });
    }
    if (!open) void queryClient.invalidateQueries();
  };

  const openUpgrade = () => {
    const next = new URLSearchParams(params);
    next.set("upgrade", "1");
    setParams(next, { replace: true });
    setUpgradeOpen(true);
  };

  const downloadInvoice = async (invoiceId: string) => {
    const { data, error: apiError } = await api.GET(
      "/api/v1/m/{merchant_id}/billing/payments/{payment_id}",
      { params: { path: { merchant_id: merchantId, payment_id: invoiceId } } },
    );
    if (apiError) {
      setError(errorMessage(apiError));
      return;
    }
    const invoice = data as unknown as Record<string, unknown>;
    const text = [
      `${APP_NAME} - Platform Invoice`,
      `Invoice: ${invoice.platform_invoice_number ?? "Pending"}`,
      `Date: ${formatDate(String(invoice.captured_at ?? invoice.created_at))}`,
      `Subtotal: ₹${Number(invoice.subtotal_paise ?? invoice.gross_amount_paise) / 100}`,
      `Referral credit: ₹${Number(invoice.credit_applied_paise ?? 0) / 100}`,
      `Paid: ₹${Number(invoice.gross_amount_paise) / 100}`,
      `Taxable: ₹${Number(invoice.taxable_amount_paise) / 100}`,
      `CGST: ₹${Number(invoice.cgst_paise) / 100}  SGST: ₹${Number(invoice.sgst_paise) / 100}  IGST: ₹${Number(invoice.igst_paise) / 100}`,
      `GST invoice: ${invoice.is_gst_invoice ? "Yes" : "No (Bill of Supply)"}`,
      "SAC: 998314 (IT design & SaaS hosting)",
    ].join("\n");
    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${APP_SLUG}-invoice-${invoiceId}.txt`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const requestDeletion = async () => {
    setError("");
    setNotice("");
    const { error: apiError } = await api.POST(
      "/api/v1/m/{merchant_id}/account/deletion",
      { params: { path: { merchant_id: merchantId } } },
    );
    if (apiError) {
      setError(errorMessage(apiError));
      return;
    }
    setNotice("Account deletion scheduled. You have 15 days to change your mind.");
    await queryClient.invalidateQueries();
  };

  const cancelDeletion = async () => {
    setError("");
    setNotice("");
    const { error: apiError } = await api.DELETE(
      "/api/v1/m/{merchant_id}/account/deletion",
      { params: { path: { merchant_id: merchantId } } },
    );
    if (apiError) {
      setError(errorMessage(apiError));
      return;
    }
    setNotice("Account deletion cancelled.");
    await queryClient.invalidateQueries();
  };

  return (
    <div className="space-y-3">
      <PageHeader title="Plan & Billing" back />
      {overview?.payment_mode === "test" ? (
        <p className="rounded-xl bg-attention-50 px-3 py-2 text-[13px] text-attention-700">
          Razorpay test mode. Use test cards or UPI success@razorpay - no money moves.
        </p>
      ) : null}
      {notice ? (
        <p className="rounded-xl bg-positive-50 px-3 py-2 text-[13px] text-positive-700">{notice}</p>
      ) : null}
      {error ? (
        <p className="rounded-xl bg-danger-50 px-3 py-2 text-[13px] text-danger-700">{error}</p>
      ) : null}

      <section className="rounded-2xl border border-border-subtle bg-surface p-4 shadow-card">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-[13px] text-ink-secondary">Current plan</p>
            <p className="text-lg font-semibold capitalize">
              {String(entitlements?.effective_plan ?? "micro free").replace(/_/g, " ")}
            </p>
          </div>
          <StatusBadge status={String(entitlements?.status ?? "downgraded")} />
        </div>

        <div className="mt-3 grid gap-2 text-[13px] sm:grid-cols-3">
          <div className="rounded-xl bg-surface-subtle p-3">
            <p className="flex items-center gap-1.5 text-ink-secondary">
              <IndianRupee className="h-3.5 w-3.5" /> Orders this month
            </p>
            <p className="mt-1 text-[15px] font-semibold tabular">
              {monthlyUsed}
              {orderCap == null ? " · Unlimited" : ` / ${orderCap}`}
            </p>
          </div>
          <div className="rounded-xl bg-surface-subtle p-3">
            <p className="flex items-center gap-1.5 text-ink-secondary">
              <HardDrive className="h-3.5 w-3.5" /> Media storage
            </p>
            <p className="mt-1 text-[15px] font-semibold tabular">
              {formatStorage(storageUsed)} / {storageCapMb} MB
            </p>
          </div>
          <div className="rounded-xl bg-surface-subtle p-3">
            <p className="flex items-center gap-1.5 text-ink-secondary">
              <Users className="h-3.5 w-3.5" /> Team seats
            </p>
            <p className="mt-1 text-[15px] font-semibold tabular">
              {entitlements?.active_seats_count ?? 0} / {entitlements?.max_active_seats ?? 1}
            </p>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[13px] text-ink-secondary">
          <p>
            {subscription?.trial_ends_at
              ? `Trial ends ${formatDate(String(subscription.trial_ends_at))}`
              : subscription?.current_period_end
                ? `Paid until ${formatDate(String(subscription.current_period_end))}`
                : "Free plan - history and shop page stay free forever"}
          </p>
          <Button onClick={openUpgrade}>
            {orderCap == null ? "Extend or renew" : "Upgrade"}
          </Button>
        </div>
      </section>

      <section className="flex items-center justify-between gap-3 rounded-2xl border border-border-subtle bg-surface p-4 shadow-card">
        <div>
          <p className="text-[13px] text-ink-secondary">Referral credit</p>
          <p className="mt-0.5 text-lg font-semibold tabular">
            ₹{(overview?.credit_balance_paise ?? 0) / 100}
          </p>
          <p className="text-[13px] text-ink-muted">
            ₹101 per referred shop, after their first paid invoice and a 7-day hold.
          </p>
          {referrals.data && referrals.data.shops_referred_trial_count > 0 ? (
            <p className="mt-1 text-[13px] text-ink-secondary">
              {referrals.data.shops_referred_trial_count} shop
              {referrals.data.shops_referred_trial_count === 1 ? "" : "s"} opened from
              your page · Up to ₹{referrals.data.potential_credit_paise / 100} in
              renewal credits pending
            </p>
          ) : null}
        </div>
        <CreditCard className="h-5 w-5 shrink-0 text-brand-600" />
      </section>

      <section className="rounded-2xl border border-border-subtle bg-surface shadow-card">
        <h2 className="border-b border-border-subtle px-4 py-3 text-base font-semibold">
          Invoices
        </h2>
        {(invoices.data?.items ?? []).length === 0 ? (
          <p className="px-4 py-3 text-[15px] text-ink-secondary">No invoices yet.</p>
        ) : (
          <ul className="divide-y divide-border-subtle">
            {(invoices.data?.items ?? []).map((invoice) => (
              <li key={invoice.id} className="flex items-center gap-2 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[15px] capitalize">
                    {String(invoice.target_plan_code)} · {String(invoice.target_interval)}
                  </p>
                  <p className="text-[13px] text-ink-secondary">
                    {formatDate(String(invoice.created_at))} ·{" "}
                    {String(invoice.platform_invoice_number ?? "pending")}
                  </p>
                </div>
                <StatusBadge status={String(invoice.status)} />
                <MoneyAmount paise={Number(invoice.gross_amount_paise)} size="sm" />
                <button
                  aria-label="Download invoice"
                  onClick={() => void downloadInvoice(invoice.id)}
                  className="grid h-11 w-11 place-items-center rounded-full text-ink-secondary hover:bg-surface-subtle"
                >
                  <Download className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="rounded-2xl border border-danger-200 bg-surface p-4 shadow-card">
        <h2 className="text-base font-semibold">Delete my account</h2>
        <p className="mt-1 text-[13px] text-ink-secondary">
          Your shop is hidden immediately and permanently anonymised after 15 days.
          GST invoices are kept for 8 years as required by law. Export your data first.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          {deletionScheduled ? (
            <Button variant="secondary" onClick={() => void cancelDeletion()}>
              Cancel deletion
            </Button>
          ) : (
            <ConfirmButton variant="danger" onConfirm={() => void requestDeletion()}>
              Request deletion
            </ConfirmButton>
          )}
        </div>
      </section>

      <p className="pb-2 text-center text-[13px] text-ink-muted">
        See the{" "}
        <a href="/refund-policy" className="text-brand-600 underline">
          refund & cancellation policy
        </a>{" "}
        and{" "}
        <a href="/terms" className="text-brand-600 underline">
          terms
        </a>
        .
      </p>

      <UpgradeSheet open={upgradeOpen} onOpenChange={closeUpgrade} overview={overview} />
    </div>
  );
}
