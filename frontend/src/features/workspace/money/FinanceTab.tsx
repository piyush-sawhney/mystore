import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  Download,
  Landmark,
  ReceiptText,
  TrendingUp,
  Wallet,
} from "lucide-react";
import { useState } from "react";

import { errorMessage } from "../../../api/client";
import { useAuth } from "../../../auth/AuthProvider";
import { MoneyAmount } from "../../../components/ui/MoneyAmount";
import { hasPermission } from "../../../lib/permissions";
import { downloadMerchantExport } from "../../../lib/export";
import { formatPaise } from "../../../lib/money";
import { cn } from "../../../lib/utils";
import { SettingsRow } from "../settings/controls";
import { CategoryManager } from "./CategoryManager";
import { currentMonth, monthLabel, shiftMonth } from "./month";
import { MonthPickerSheet } from "./MonthPickerSheet";
import { useCashflowSummary, useProfitSummary } from "./queries";
import type { PaymentModeTotal } from "./types";

const KIND_LABELS: Record<string, string> = {
  operating: "Running costs",
  inventory_purchase: "Stock purchases",
  non_operating: "Personal / owner",
};

function modeLabel(mode: string): string {
  const words = mode.replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Owner-only finance hub: profit, GST, cashflow, categories and billing links. */
export function FinanceTab({ merchantId }: { merchantId: string }) {
  const { membership } = useAuth();
  const [month, setMonth] = useState(currentMonth);
  const [monthOpen, setMonthOpen] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);
  const [exportError, setExportError] = useState("");

  const profit = useProfitSummary(merchantId, { month });
  const cashflow = useCashflowSummary(merchantId, { month });
  const canManageBilling = hasPermission(membership, "subscription.manage");

  const p = profit.data;
  const c = cashflow.data;
  const netProfit = Number(p?.estimated_net_profit_paise ?? 0);
  const gstNet = Number(p?.gst_collected_paise ?? 0) - Number(p?.gst_input_paid_paise ?? 0);
  const showGst =
    Boolean(p?.gst_enabled) ||
    Number(p?.gst_collected_paise ?? 0) !== 0 ||
    Number(p?.gst_input_paid_paise ?? 0) !== 0;
  const hasDrawings =
    Number(p?.non_operating_outflows_paise ?? 0) !== 0 ||
    Number(p?.non_operating_inflows_paise ?? 0) !== 0;

  const modeRows = new Map<string, { inflow: number; outflow: number }>();
  const collect = (rows: PaymentModeTotal[] | undefined, key: "inflow" | "outflow") => {
    for (const row of rows ?? []) {
      const current = modeRows.get(row.payment_mode) ?? { inflow: 0, outflow: 0 };
      current[key] += Number(row.amount_paise ?? 0);
      modeRows.set(row.payment_mode, current);
    }
  };
  collect(c?.inflows_by_mode, "inflow");
  collect(c?.outflows_by_mode, "outflow");

  const exportData = async () => {
    setExportBusy(true);
    setExportError("");
    try {
      await downloadMerchantExport(merchantId, membership?.slug);
    } catch (err) {
      setExportError(errorMessage(err));
    } finally {
      setExportBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between rounded-xl border border-border-subtle bg-surface px-2 py-1">
        <button
          type="button"
          aria-label="Previous month"
          className="grid h-10 w-10 place-items-center rounded-lg text-ink-secondary hover:bg-surface-subtle"
          onClick={() => setMonth((value) => shiftMonth(value, -1))}
        >
          <ChevronLeft className="h-4 w-4" />
        </button>
        <button
          type="button"
          aria-label="Choose month"
          className="flex min-h-10 items-center gap-1 rounded-lg px-2 text-[15px] font-semibold hover:bg-surface-subtle"
          onClick={() => setMonthOpen(true)}
        >
          {monthLabel(month)}
          <ChevronDown className="h-3.5 w-3.5 text-ink-muted" />
        </button>
        <button
          type="button"
          aria-label="Next month"
          disabled={month >= currentMonth()}
          className="grid h-10 w-10 place-items-center rounded-lg text-ink-secondary hover:bg-surface-subtle disabled:opacity-40"
          onClick={() => setMonth((value) => shiftMonth(value, 1))}
        >
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>

      <MonthPickerSheet
        open={monthOpen}
        onOpenChange={setMonthOpen}
        month={month}
        onChange={setMonth}
      />

      {profit.error ? (
        <p className="rounded-xl bg-danger-50 px-3 py-2 text-[13px] text-danger-700">
          {errorMessage(profit.error)}
        </p>
      ) : null}

      <section className="rounded-2xl border border-border-subtle bg-surface p-4 shadow-card">
        <h2 className="mb-2 flex items-center gap-2 text-base font-semibold">
          <TrendingUp className="h-4 w-4 text-positive-700" /> Estimated profit
        </h2>
        <div className="flex items-end justify-between gap-2">
          <MoneyAmount
            paise={p?.estimated_net_profit_paise}
            tone={netProfit >= 0 ? "positive" : "due"}
            size="hero"
          />
          <span className="text-right text-[13px] text-ink-secondary">
            {Number(p?.cogs_coverage_pct ?? 0)}% with buying cost
          </span>
        </div>
        <p className="mt-1 text-[13px] text-ink-secondary">
          Sales minus buying cost and running expenses. Personal withdrawals never reduce
          profit.
        </p>
      </section>

      <section className="rounded-2xl border border-border-subtle bg-surface p-4 shadow-card">
        <h2 className="mb-1 text-base font-semibold">How profit adds up</h2>
        <Line label="Sales (without GST)" paise={p?.confirmed_sales_net_paise} />
        <Line label="Buying cost of items sold" paise={-Math.abs(Number(p?.cogs_paise ?? 0))} />
        <Line label="Gross profit" paise={p?.gross_profit_paise} strong />
        <Line label="Other income" paise={p?.operating_other_income_net_paise} />
        <Line
          label="Running expenses"
          paise={-Math.abs(Number(p?.operating_expenses_net_paise ?? 0))}
        />
        <div className="mt-1 border-t border-border-subtle pt-1">
          <Line label="Estimated net profit" paise={p?.estimated_net_profit_paise} strong />
        </div>
      </section>

      {showGst ? (
        <section className="rounded-2xl border border-border-subtle bg-surface p-4 shadow-card">
          <h2 className="mb-1 flex items-center gap-2 text-base font-semibold">
            <ReceiptText className="h-4 w-4 text-ink-secondary" /> GST this month
          </h2>
          <Line label="GST collected on sales" paise={p?.gst_collected_paise} />
          <Line
            label="GST paid on purchases"
            paise={-Math.abs(Number(p?.gst_input_paid_paise ?? 0))}
          />
          <div className="mt-1 border-t border-border-subtle pt-1">
            <Line
              label="Keep aside for GST"
              paise={gstNet}
              tone={gstNet > 0 ? "due" : "positive"}
              strong
            />
          </div>
        </section>
      ) : null}

      <section className="rounded-2xl border border-border-subtle bg-surface p-4 shadow-card">
        <h2 className="mb-2 flex items-center gap-2 text-base font-semibold">
          <Wallet className="h-4 w-4 text-ink-secondary" /> Cash this month
        </h2>
        <div className="grid grid-cols-3 gap-2">
          <MiniStat label="In" paise={c?.total_cash_in_paise} tone="positive" />
          <MiniStat label="Out" paise={c?.total_cash_out_paise} tone="due" />
          <MiniStat label="Net" paise={c?.net_cashflow_paise} />
        </div>
        {modeRows.size ? (
          <ul className="mt-3 space-y-1.5">
            {[...modeRows.entries()].map(([mode, totals]) => (
              <li
                key={mode}
                className="flex items-center justify-between gap-2 text-[15px]"
              >
                <span className="text-ink-secondary">{modeLabel(mode)}</span>
                <span className="flex items-center gap-3">
                  <MoneyAmount paise={totals.inflow} tone="positive" size="sm" />
                  <MoneyAmount paise={-totals.outflow} tone="due" size="sm" />
                </span>
              </li>
            ))}
          </ul>
        ) : null}
      </section>

      <section className="rounded-2xl border border-border-subtle bg-surface p-4 shadow-card">
        <h2 className="mb-2 text-base font-semibold">Where money went</h2>
        {Object.entries(c?.expense_breakdown ?? {}).map(([kind, row]) => (
          <Line
            key={kind}
            label={KIND_LABELS[kind] ?? kind}
            paise={row.amount_paise}
            hint={row.gst_paise ? `incl. GST ${formatPaise(row.gst_paise)}` : undefined}
          />
        ))}
        {(c?.expenses_by_category.length ?? 0) > 0 ? (
          <ul className="mt-2 space-y-1.5 border-t border-border-subtle pt-2">
            {c?.expenses_by_category.map((row) => (
              <li
                key={`${row.category_name}-${row.accounting_kind}`}
                className="flex justify-between gap-2 text-[15px]"
              >
                <span className="min-w-0 truncate text-ink-secondary">
                  {row.category_name}
                  {row.accounting_kind === "non_operating" ? " (personal)" : ""}
                </span>
                <MoneyAmount paise={row.amount_paise} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[15px] text-ink-secondary">
            No expenses recorded this month.
          </p>
        )}
        {hasDrawings ? (
          <div className="mt-2 rounded-xl bg-surface-subtle p-3 text-[13px] text-ink-secondary">
            <p className="font-medium text-ink-primary">Owner drawings</p>
            <p className="mt-1 flex justify-between">
              <span>Money taken out</span>
              <MoneyAmount paise={p?.non_operating_outflows_paise} />
            </p>
            <p className="flex justify-between">
              <span>Money put in</span>
              <MoneyAmount paise={p?.non_operating_inflows_paise} />
            </p>
            <p className="mt-1 text-xs text-ink-muted">
              Shown for clarity, not counted in profit.
            </p>
          </div>
        ) : null}
      </section>

      <CategoryManager merchantId={merchantId} />

      <div className="divide-y divide-border-subtle overflow-hidden rounded-2xl border border-border-subtle bg-surface shadow-card">
        {canManageBilling ? (
          <SettingsRow
            to="/app/billing"
            icon={<CreditCard className="h-4 w-4" />}
            label="Plan & billing"
            description="Your plan, payments and GST bills"
          />
        ) : null}
        <SettingsRow
          to="/app/settings?section=payments-gst"
          icon={<Landmark className="h-4 w-4" />}
          label="Payments & GST details"
          description="UPI id, GSTIN and invoice prefix"
        />
        <SettingsRow
          icon={<Download className="h-4 w-4" />}
          label={exportBusy ? "Preparing export…" : "Export all my data"}
          description="Download a backup · free"
          disabled={exportBusy}
          onClick={() => void exportData()}
        />
      </div>
      {exportError ? (
        <p className="rounded-xl bg-danger-50 px-3 py-2 text-[13px] text-danger-700">
          {exportError}
        </p>
      ) : null}
    </div>
  );
}

function Line({
  label,
  paise,
  tone = "default",
  strong = false,
  hint,
}: {
  label: string;
  paise?: number;
  tone?: "default" | "positive" | "due";
  strong?: boolean;
  hint?: string;
}) {
  return (
    <div
      className={cn(
        "flex items-center justify-between gap-2 py-1 text-[15px]",
        strong && "font-semibold",
      )}
    >
      <span className="min-w-0 text-ink-secondary">
        {label}
        {hint ? <span className="block text-xs text-ink-muted">{hint}</span> : null}
      </span>
      <MoneyAmount paise={paise} tone={tone} />
    </div>
  );
}

function MiniStat({
  label,
  paise,
  tone = "default",
}: {
  label: string;
  paise?: number;
  tone?: "default" | "positive" | "due";
}) {
  return (
    <div className="rounded-xl bg-surface-subtle p-2">
      <p className="text-xs text-ink-secondary">{label}</p>
      <MoneyAmount paise={paise} tone={tone} size="sm" className="mt-0.5 block" />
    </div>
  );
}
