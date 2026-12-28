import { Download } from "lucide-react";
import { useState } from "react";

import { errorMessage } from "../../api/client";
import { useAuth } from "../../auth/AuthProvider";
import { Button } from "../../components/ui/Button";
import { PageHeader } from "../../components/ui/PageHeader";
import { isYmd, localYmd, ymdShift } from "../../lib/date";
import { downloadMerchantExport } from "../../lib/export";
import { formatDate } from "../../lib/utils";
import { useWorkspaceParams } from "../../lib/workspaceParams";
import { useWorkspace } from "./hooks";

interface Preset {
  label: string;
  from: string | null;
  to: string | null;
}

function monthPreset(offset: number): { from: string; to: string } {
  const today = new Date();
  const start = new Date(today.getFullYear(), today.getMonth() + offset, 1);
  const end = new Date(today.getFullYear(), today.getMonth() + offset + 1, 0);
  return { from: localYmd(start), to: localYmd(end) };
}

const INCLUDED_FILES: Array<{
  file: string;
  label: string;
  note: string;
  full: boolean;
}> = [
  {
    file: "customers.csv",
    label: "Customers",
    note: "Contact details, addresses, GSTIN and balances",
    full: true,
  },
  {
    file: "khata.csv",
    label: "Khata (customer ledger)",
    note: "Credit, payments and running balances",
    full: false,
  },
  {
    file: "items.csv",
    label: "Items",
    note: "Catalog with prices, tax rates and stock",
    full: true,
  },
  {
    file: "orders.csv",
    label: "Orders",
    note: "Bills, statuses, totals and GST",
    full: false,
  },
  {
    file: "order_items.csv",
    label: "Order items",
    note: "Every line on every order",
    full: false,
  },
  {
    file: "payments.csv",
    label: "Payments",
    note: "Payments received against orders",
    full: false,
  },
  {
    file: "money.csv",
    label: "Money entries",
    note: "Expenses, income and other entries",
    full: false,
  },
  {
    file: "tasks.csv",
    label: "Tasks",
    note: "Tasks, reminders and due dates",
    full: false,
  },
  {
    file: "appointments.csv",
    label: "Appointments",
    note: "Bookings, time slots and statuses",
    full: false,
  },
];

/**
 * Comprehensive data export: pick a period, see exactly what the ZIP will
 * contain, and download CSV files for the shop.
 */
export function ExportPage() {
  const { merchantId } = useWorkspace();
  const { membership } = useAuth();
  const { params, update } = useWorkspaceParams();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const rawFrom = params.get("from");
  const rawTo = params.get("to");
  const from = isYmd(rawFrom) ? rawFrom : null;
  const to = isYmd(rawTo) ? rawTo : null;

  const thisMonth = monthPreset(0);
  const lastMonth = monthPreset(-1);
  const today = ymdShift(0);
  const presets: Preset[] = [
    { label: "All time", from: null, to: null },
    { label: "Today", from: today, to: today },
    { label: "Yesterday", from: ymdShift(-1), to: ymdShift(-1) },
    { label: "Last 7 days", from: ymdShift(-6), to: today },
    { label: "Last 30 days", from: ymdShift(-29), to: today },
    { label: "This month", from: thisMonth.from, to: thisMonth.to },
    { label: "Last month", from: lastMonth.from, to: lastMonth.to },
  ];
  const activePreset = presets.find(
    (preset) => preset.from === from && preset.to === to,
  );
  const invalidRange = Boolean(from && to && from > to);

  const setRange = (nextFrom: string | null, nextTo: string | null) => {
    update((next) => {
      if (nextFrom) next.set("from", nextFrom);
      else next.delete("from");
      if (nextTo) next.set("to", nextTo);
      else next.delete("to");
    });
  };

  const rangeLabel =
    !from && !to
      ? "All time"
      : `${from ? formatDate(new Date(`${from}T00:00:00`)) : "Beginning"} – ${
          to ? formatDate(new Date(`${to}T00:00:00`)) : "Today"
        }`;

  const download = async () => {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await downloadMerchantExport(merchantId, membership?.slug, { from, to });
      setMessage("Download started. Check your downloads folder.");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      <PageHeader title="Export data" back backTo="/app/orders" />
      <p className="text-[13px] text-ink-secondary">
        Download your shop data as CSV files inside one ZIP. Free on every plan.
      </p>

      <section className="spatial-card space-y-3 rounded-2xl p-4 shadow-e3">
        <div>
          <h2 className="text-[15px] font-semibold text-ink-primary">Time period</h2>
          <p className="mt-0.5 text-[12px] text-ink-muted">
            Dates are read in your shop timezone. Showing: {rangeLabel}
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Time period presets">
          {presets.map((preset) => (
            <button
              key={preset.label}
              type="button"
              className="spatial-chip min-h-11 rounded-full px-3.5 text-[13px]"
              data-active={activePreset?.label === preset.label || undefined}
              aria-pressed={activePreset?.label === preset.label}
              onClick={() => setRange(preset.from, preset.to)}
            >
              {preset.label}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <label className="block">
            <span className="mb-1 block text-[13px] font-medium text-ink-secondary">
              From date
            </span>
            <input
              type="date"
              aria-label="From date"
              value={from ?? ""}
              onChange={(event) => setRange(event.target.value || null, to)}
              className="spatial-field h-11 w-full rounded-lg border border-border-strong bg-surface px-2 text-[15px] outline-none"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-[13px] font-medium text-ink-secondary">
              To date
            </span>
            <input
              type="date"
              aria-label="To date"
              value={to ?? ""}
              onChange={(event) => setRange(from, event.target.value || null)}
              className="spatial-field h-11 w-full rounded-lg border border-border-strong bg-surface px-2 text-[15px] outline-none"
            />
          </label>
        </div>
        {invalidRange ? (
          <p
            role="alert"
            className="spatial-banner rounded-xl border-danger-200 bg-danger-50 px-3 py-2 text-[13px] text-danger-700"
          >
            Start date must be on or before the end date.
          </p>
        ) : null}
      </section>

      <section className="spatial-card rounded-2xl p-4 shadow-e3">
        <h2 className="text-[15px] font-semibold text-ink-primary">What's included</h2>
        <ul className="mt-2 divide-y divide-border-subtle">
          {INCLUDED_FILES.map((entry) => (
            <li key={entry.file} className="flex items-start gap-3 py-2.5">
              <span className="min-w-0 flex-1">
                <span className="block text-[14px] font-medium text-ink-primary">
                  {entry.label}
                </span>
                <span className="block text-[12px] text-ink-muted">{entry.note}</span>
              </span>
              <span className="mt-0.5 shrink-0 rounded-full bg-surface-subtle px-2 py-0.5 text-[11px] text-ink-secondary">
                {entry.full ? "Full list" : "In period"}
              </span>
            </li>
          ))}
        </ul>
        <p className="mt-2 text-[12px] leading-snug text-ink-muted">
          Customers and Items are always exported in full so order rows keep their
          matching names and prices. Other files only include entries dated inside the
          selected period. A README.txt inside the ZIP repeats this summary.
        </p>
      </section>

      {message ? (
        <p
          role="status"
          className="spatial-banner rounded-xl border border-positive-200 bg-positive-50 px-3 py-2 text-[13px] text-positive-700"
        >
          {message}
        </p>
      ) : null}
      {error ? (
        <p
          role="alert"
          className="spatial-banner rounded-xl border border-danger-200 bg-danger-50 px-3 py-2 text-[13px] text-danger-700"
        >
          {error}
        </p>
      ) : null}

      <Button
        size="lg"
        className="w-full"
        loading={busy}
        disabled={invalidRange}
        leading={<Download className="h-4 w-4" />}
        onClick={() => void download()}
      >
        {busy ? "Preparing export…" : "Download ZIP"}
      </Button>
    </div>
  );
}
