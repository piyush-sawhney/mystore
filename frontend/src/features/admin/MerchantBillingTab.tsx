import { useState } from "react";

import { ConfirmButton } from "../../components/ui/ConfirmButton";
import { MoneyInput, Segmented, Select, TextInput } from "../../components/ui/Field";
import { StatusBadge } from "../../components/ui/StatusBadge";
import { formatPaise, rupeesToPaise } from "../../lib/money";
import { formatDateTime, titleCase } from "../../lib/utils";
import { AdminCard, Feedback, FormError } from "./adminUi";
import { useAdjustCredit, useRecordManualPayment } from "./queries";
import { PLAN_LABELS, type AdminMerchantDetail } from "./types";

/** Billing history and money actions for one shop. */
export function MerchantBillingTab({
  merchantId,
  detail,
}: {
  merchantId: string;
  detail: AdminMerchantDetail;
}) {
  return (
    <div className="space-y-3">
      <div className="grid gap-3 lg:grid-cols-2">
        <ManualPaymentCard merchantId={merchantId} detail={detail} />
        <AdjustCreditCard merchantId={merchantId} detail={detail} />
      </div>
      <InvoicesCard detail={detail} />
      <CreditLedgerCard detail={detail} />
    </div>
  );
}

/** Bank/UPI transfer bridge while Razorpay KYC is pending. Grants a paid plan. */
function ManualPaymentCard({
  merchantId,
  detail,
}: {
  merchantId: string;
  detail: AdminMerchantDetail;
}) {
  const [amount, setAmount] = useState("");
  const [plan, setPlan] = useState<"base_qtr_v1" | "base_yr_v1">("base_qtr_v1");
  const [interval, setInterval] = useState<"quarterly" | "yearly">("quarterly");
  const [utr, setUtr] = useState("");
  const [note, setNote] = useState("");
  const [feedback, setFeedback] = useState<string | null>(null);
  const mutation = useRecordManualPayment(merchantId);

  const amountPaise = rupeesToPaise(amount);
  const expected = detail.plan_defaults.find(
    (entry) => entry.plan_code === plan && entry.billing_interval === interval,
  );
  const amountMismatch = Boolean(
    expected && amountPaise > 0 && amountPaise !== expected.base_price_paise,
  );
  const valid =
    amountPaise > 0 &&
    amountPaise <= 50_000_000 &&
    utr.trim().length >= 4 &&
    Boolean(expected) &&
    !amountMismatch;

  const submit = async () => {
    setFeedback(null);
    try {
      await mutation.mutateAsync({
        amount_paise: amountPaise,
        plan_code: plan,
        billing_interval: interval,
        utr: utr.trim(),
        note: note.trim() || null,
      });
      setFeedback("Payment recorded and plan granted. It is in the audit log below.");
      setAmount("");
      setUtr("");
      setNote("");
    } catch {
      /* shown through mutation.error */
    }
  };

  return (
    <AdminCard title="Record a manual payment" hint="grants a paid plan">
      <div className="space-y-2">
        <MoneyInput
          label="Amount received"
          placeholder="1,999"
          value={amount}
          onChange={(event) => setAmount(event.target.value)}
        />
        <div className="grid grid-cols-2 gap-2">
          <Select
            label="Plan"
            value={plan}
            onChange={(event) => {
              const next = event.target.value as typeof plan;
              setPlan(next);
              setInterval(next === "base_qtr_v1" ? "quarterly" : "yearly");
            }}
          >
            <option value="base_qtr_v1">Base · Quarterly</option>
            <option value="base_yr_v1">Base · Yearly</option>
          </Select>
          <Select
            label="Interval"
            value={interval}
            onChange={(event) => setInterval(event.target.value as typeof interval)}
          >
            <option value="quarterly">Quarterly</option>
            <option value="yearly">Yearly</option>
          </Select>
        </div>
        {expected ? (
          <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
            <p className={amountMismatch ? "text-attention-700" : "text-ink-muted"}>
              Plan price {formatPaise(expected.base_price_paise)} ·{" "}
              {expected.included_seats} seats
              {expected.included_storage_mb
                ? ` · ${expected.included_storage_mb} MB storage`
                : ""}{" "}
              included
              {amountMismatch
                ? ` - you entered ${formatPaise(amountPaise)}, double-check it`
                : ""}
            </p>
            <button
              type="button"
              className="shrink-0 font-medium text-brand-700 underline-offset-2 hover:underline"
              onClick={() => setAmount(String(expected.base_price_paise / 100))}
            >
              Use {formatPaise(expected.base_price_paise)}
            </button>
          </div>
        ) : null}
        <TextInput
          label="UTR / transfer reference"
          placeholder="e.g. 420819223301"
          minLength={4}
          maxLength={40}
          value={utr}
          onChange={(event) => setUtr(event.target.value)}
        />
        <TextInput
          label="Note"
          hint="optional"
          maxLength={240}
          placeholder="Bank transfer received on…"
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
        <FormError error={mutation.error} />
        <Feedback message={feedback} />
        <ConfirmButton
          className="w-full"
          variant="primary"
          confirmLabel="Tap again to grant the plan"
          disabled={!valid}
          loading={mutation.isPending}
          onConfirm={() => void submit()}
        >
          Record payment
        </ConfirmButton>
        <p className="text-[11px] text-ink-muted">
          Double-check the UTR: this grants the plan immediately and is hard to undo.
          Retrying the same UTR returns the existing invoice.
        </p>
      </div>
    </AdminCard>
  );
}

/** Add or remove platform credit for this shop. */
function AdjustCreditCard({
  merchantId,
  detail,
}: {
  merchantId: string;
  detail: AdminMerchantDetail;
}) {
  const [direction, setDirection] = useState<"add" | "remove">("add");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [feedback, setFeedback] = useState<string | null>(null);
  const mutation = useAdjustCredit(merchantId);

  const amountPaise = rupeesToPaise(amount);
  const valid =
    amountPaise > 0 &&
    amountPaise <= 5_000_000 &&
    note.trim().length >= 3 &&
    !mutation.isPending;

  const submit = async () => {
    setFeedback(null);
    try {
      await mutation.mutateAsync({
        delta_paise: direction === "add" ? amountPaise : -amountPaise,
        note: note.trim(),
      });
      setFeedback(
        `Credit ${direction === "add" ? "added" : "removed"}: ${formatPaise(amountPaise)}.`,
      );
      setAmount("");
      setNote("");
    } catch {
      /* shown through mutation.error */
    }
  };

  return (
    <AdminCard title="Adjust credit" hint="audited adjustment">
      <div className="space-y-2">
        <div className="spatial-inset flex items-baseline justify-between rounded-xl px-3 py-2 text-[13px]">
          <span className="text-ink-secondary">Current credit balance</span>
          <span className="font-semibold tabular-nums">
            {formatPaise(detail.credit_balance_paise)}
          </span>
        </div>
        <Segmented
          options={[
            { value: "add", label: "Add credit" },
            { value: "remove", label: "Remove credit" },
          ]}
          value={direction}
          onChange={setDirection}
        />
        <MoneyInput
          label="Amount"
          placeholder="500"
          value={amount}
          onChange={(event) => setAmount(event.target.value)}
        />
        <TextInput
          label="Reason (required)"
          hint="shown in the ledger"
          maxLength={240}
          placeholder="Goodwill credit for downtime…"
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
        <FormError error={mutation.error} />
        <Feedback message={feedback} />
        <ConfirmButton
          className="w-full"
          variant={direction === "add" ? "secondary" : "danger"}
          confirmLabel="Tap again to apply the adjustment"
          disabled={!valid}
          loading={mutation.isPending}
          onConfirm={() => void submit()}
        >
          {direction === "add" ? "Add credit" : "Remove credit"}
        </ConfirmButton>
        <p className="text-[11px] text-ink-muted">
          Maximum {formatPaise(5_000_000)} per adjustment. Every adjustment is
          written to the credit ledger and the audit trail.
        </p>
      </div>
    </AdminCard>
  );
}

function InvoicesCard({ detail }: { detail: AdminMerchantDetail }) {
  return (
    <AdminCard title="Invoices" hint={`${detail.invoices.length} latest`}>
      {detail.invoices.length === 0 ? (
        <p className="text-[13px] text-ink-muted">
          No platform invoices for this shop yet.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] border-collapse text-left text-[13px]">
            <thead>
              <tr className="border-b border-border-subtle text-[11px] uppercase tracking-wide text-ink-muted">
                <th scope="col" className="py-2 pr-3 font-medium">
                  Date
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Invoice
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Plan
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  Amount
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Status
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Method / reference
                </th>
                <th scope="col" className="py-2 pl-3 font-medium">
                  Paid at
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-subtle">
              {detail.invoices.map((invoice) => (
                <tr key={invoice.id}>
                  <td className="whitespace-nowrap py-2 pr-3 text-ink-secondary">
                    {formatDateTime(invoice.created_at)}
                  </td>
                  <td className="px-3 py-2 font-mono text-[11px]">
                    {invoice.platform_invoice_number ?? invoice.id.slice(0, 8)}
                  </td>
                  <td className="px-3 py-2">
                    {invoice.target_plan_code
                      ? PLAN_LABELS[invoice.target_plan_code] ??
                        titleCase(invoice.target_plan_code)
                      : " - "}
                    {invoice.target_interval ? (
                      <span className="block text-[11px] text-ink-muted">
                        {titleCase(invoice.target_interval)}
                      </span>
                    ) : null}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {formatPaise(invoice.gross_amount_paise)}
                  </td>
                  <td className="px-3 py-2">
                    <StatusBadge status={invoice.status} />
                  </td>
                  <td className="px-3 py-2">
                    <span className="block">
                      {invoice.payment_method ? titleCase(invoice.payment_method) : " - "}
                    </span>
                    {invoice.razorpay_payment_id ? (
                      <span className="block truncate font-mono text-[11px] text-ink-muted">
                        {invoice.razorpay_payment_id}
                      </span>
                    ) : null}
                  </td>
                  <td className="whitespace-nowrap py-2 pl-3 text-ink-secondary">
                    {invoice.paid_at ? formatDateTime(invoice.paid_at) : " - "}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </AdminCard>
  );
}

function CreditLedgerCard({ detail }: { detail: AdminMerchantDetail }) {
  return (
    <AdminCard
      title="Credit ledger"
      hint={`${detail.credit_ledger.length} latest · balance ${formatPaise(detail.credit_balance_paise)}`}
    >
      {detail.credit_ledger.length === 0 ? (
        <p className="text-[13px] text-ink-muted">No credit adjustments yet.</p>
      ) : (
        <ul className="divide-y divide-border-subtle text-[13px]">
          {detail.credit_ledger.map((entry) => (
            <li
              key={entry.id}
              className="flex flex-wrap items-baseline justify-between gap-2 py-2"
            >
              <div className="min-w-0">
                <p className="text-ink-primary">
                  {entry.note || titleCase(entry.source)}
                </p>
                <p className="text-[11px] text-ink-muted">
                  {formatDateTime(entry.created_at)} · {titleCase(entry.source)}
                </p>
              </div>
              <span
                className={
                  entry.delta_paise >= 0
                    ? "font-semibold tabular-nums text-positive-700"
                    : "font-semibold tabular-nums text-danger-700"
                }
              >
                {entry.delta_paise >= 0 ? "+" : ""}
                {formatPaise(entry.delta_paise)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </AdminCard>
  );
}
