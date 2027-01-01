import { Check, Copy } from "lucide-react";
import { QRCodeCanvas } from "qrcode.react";
import { Fragment, type ReactNode } from "react";

import { MoneyAmount } from "../../components/ui/MoneyAmount";
import { amountInWords, formatPaise } from "../../lib/money";
import { formatDate, formatDateTime } from "../../lib/utils";

/**
 * The one bill template: an order's Digital Parchi and the standalone UPI
 * bill maker both render through this so a bill looks the same everywhere.
 * Pure presentational — callers map their data onto these props.
 */
export interface BillViewItem {
  name: string;
  /** Variant, add-ons, booking slot, GST line, line discount… */
  subLines?: string[];
  qty: string;
  rateLabel?: string;
  amountPaise?: number | null;
  /** Shown instead of an amount when unpriced (e.g. "On acceptance"). */
  amountLabel?: string;
  /** Extra slab rows under the main row (multi-GST-rate lines). */
  extraRows?: Array<{ name: string; amountPaise: number }>;
}

export interface BillViewProps {
  merchantName: string;
  legalName?: string | null;
  gstin?: string | null;
  logoUrl?: string | null;
  phone?: string | null;
  address?: string | null;
  docLabel: string;
  billNo?: string | null;
  dateIso: string;
  customerName?: string | null;
  customerPhone?: string | null;
  customerAddress?: string | null;
  fulfillmentLabel?: string | null;
  fulfillmentDate?: string | null;
  /** Canonical order status; renders the status pill when set. */
  orderStatus?: "requested" | "accepted" | "completed" | "cancelled" | null;
  statusLabel?: string | null;
  statusReason?: string | null;
  items: BillViewItem[];
  subtotalPaise: number;
  discountPaise?: number;
  discountLabel?: string | null;
  /** Labelled charge lines (Delivery, Packaging…); falls back to the aggregate. */
  charges?: Array<{ label: string; amountPaise: number }>;
  extraChargesTotalPaise?: number;
  taxablePaise?: number;
  cgstPaise?: number;
  sgstPaise?: number;
  igstPaise?: number;
  roundOffPaise?: number;
  grandTotalPaise: number;
  paidPaise?: number;
  balanceDuePaise?: number;
  payments?: Array<{ label: string; amountPaise: number }>;
  upiQrValue?: string | null;
  upiQrLabel?: string | null;
  /** Shown in the payee-verification warning beside the QR when known. */
  upiId?: string | null;
  payeeName?: string | null;
  onCopyUpi?: () => void;
  upiCopied?: boolean;
  /**
   * In-bill "I've paid" action (Digital Parchi only): one tap submits the
   * payment claim and opens WhatsApp to the merchant. Never printed.
   */
  paidAction?: {
    label: string;
    busy?: boolean;
    done?: boolean;
    error?: string;
    onClick: () => void;
  } | null;
  footerNote?: string;
  branding?: ReactNode;
}

export function BillView(props: BillViewProps) {
  const charges = props.charges ?? [];
  const showAggregateCharges =
    charges.length === 0 && (props.extraChargesTotalPaise ?? 0) > 0;
  return (
    <article className="print-sheet mx-auto max-w-md spatial-card rounded-2xl p-5 text-[13px] shadow-e3 print:max-w-none print:rounded-none print:border-0 print:p-0 print:shadow-none">
      {/* Columnar header: identity left, document status right, contact
          line full-width below — keeps the parchi compact. */}
      <header className="border-b border-border-strong pb-3">
        <div className="flex items-start gap-3">
          {props.logoUrl ? (
            <img
              src={props.logoUrl}
              alt=""
              className="h-11 w-11 shrink-0 rounded-full object-cover"
            />
          ) : null}
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-[15px] font-semibold uppercase tracking-wide">
              {props.merchantName}
            </h2>
            {props.legalName && props.legalName !== props.merchantName ? (
              <p className="truncate text-xs text-ink-secondary">{props.legalName}</p>
            ) : null}
            {props.gstin ? (
              <p className="text-xs text-ink-muted">GSTIN {props.gstin}</p>
            ) : null}
            {props.address ? (
              <p className="text-xs text-ink-muted">{props.address}</p>
            ) : null}
            {props.phone ? (
              <p className="text-xs tabular-nums text-ink-muted">{props.phone}</p>
            ) : null}
          </div>
          <div className="flex shrink-0 flex-col items-end text-right">
            {props.docLabel !== "Bill" ? (
              <p className="inline-block rounded border border-border-strong px-2 py-0.5 text-[11px] font-medium uppercase">
                {props.docLabel}
              </p>
            ) : null}
            {props.orderStatus ? (
              <div className="mt-2.5 w-fit text-left">
                <p
                  className={
                    "inline-block rounded border px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide " +
                    (props.orderStatus === "cancelled"
                      ? "border-danger-200 bg-danger-50 text-danger-700"
                      : props.orderStatus === "accepted" || props.orderStatus === "completed"
                        ? "border-positive-200 bg-positive-50 text-positive-700"
                        : "border-attention-200 bg-attention-50 text-attention-700")
                  }
                >
                  {props.orderStatus === "cancelled"
                    ? "Cancelled"
                    : props.orderStatus === "completed"
                      ? "Completed"
                      : props.orderStatus === "accepted"
                        ? "Accepted"
                        : "Requested"}
                </p>
                {props.orderStatus === "requested" ? (
                  <p className="mt-1 max-w-36 text-[10px] leading-tight text-ink-muted">
                    Waiting for the shop to accept
                  </p>
                ) : props.orderStatus === "cancelled" && props.statusReason ? (
                  <p className="mt-0.5 max-w-36 text-[10px] leading-tight text-ink-muted">
                    {props.statusReason}
                  </p>
                ) : null}
              </div>
            ) : props.statusLabel ? (
              <p className="mt-1 text-[11px] font-medium text-ink-secondary">
                {props.statusLabel}
                {props.statusReason ? ` · ${props.statusReason}` : ""}
              </p>
            ) : null}
          </div>
        </div>
      </header>

      <section className="grid grid-cols-2 gap-2 border-b border-border-subtle py-2">
        {props.billNo ? (
          <div>
            <p className="text-ink-muted">Bill no.</p>
            <p className="font-semibold">{props.billNo}</p>
          </div>
        ) : null}
        <div className={props.billNo ? "text-right" : "col-span-2 text-right"}>
          <p className="text-ink-muted">Date</p>
          <p className="tabular-nums">{formatDateTime(props.dateIso)}</p>
        </div>
        {props.customerName || props.customerPhone || props.customerAddress || props.fulfillmentLabel || props.fulfillmentDate ? (
          <div className="col-span-2">
            <p className="text-ink-muted">Customer</p>
            {props.customerName ? <p className="font-medium">{props.customerName}</p> : null}
            {props.customerPhone ? <p className="tabular-nums">{props.customerPhone}</p> : null}
            {props.customerAddress ? <p>{props.customerAddress}</p> : null}
            {props.fulfillmentLabel || props.fulfillmentDate ? (
              <p className="text-ink-secondary">
                {[
                  props.fulfillmentLabel,
                  props.fulfillmentDate ? formatDate(props.fulfillmentDate) : "",
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            ) : null}
          </div>
        ) : null}
      </section>

      <table className="mt-2 w-full border-collapse text-left">
        <thead>
          <tr className="border-b border-border-strong text-ink-muted">
            <th className="py-1 font-medium">Item</th>
            <th className="py-1 text-right font-medium">Qty</th>
            <th className="py-1 text-right font-medium">Rate</th>
            <th className="py-1 text-right font-medium">Amount</th>
          </tr>
        </thead>
        <tbody>
          {props.items.map((item, index) => (
            <Fragment key={index}>
              <tr className="border-b border-border-subtle align-top">
                <td className="py-1.5 pr-1">
                  {item.name}
                  {(item.subLines ?? []).map((line) => (
                    <span key={line} className="block text-[11px] text-ink-secondary">
                      {line}
                    </span>
                  ))}
                </td>
                <td className="py-1.5 text-right tabular-nums">{item.qty}</td>
                <td className="py-1.5 text-right tabular-nums">{item.rateLabel ?? ""}</td>
                <td className="py-1.5 text-right tabular-nums">
                  {item.amountPaise != null ? formatPaise(item.amountPaise) : item.amountLabel ?? ""}
                </td>
              </tr>
              {(item.extraRows ?? []).map((row, rowIndex) => (
                <tr key={rowIndex} className="border-b border-border-subtle align-top">
                  <td className="py-1.5 pr-1 text-ink-secondary">+ {row.name}</td>
                  <td />
                  <td />
                  <td className="py-1.5 text-right tabular-nums">{formatPaise(row.amountPaise)}</td>
                </tr>
              ))}
            </Fragment>
          ))}
        </tbody>
      </table>

      <section className="mt-2 space-y-1 border-t border-border-subtle pt-2 tabular-nums">
        <Line label="Subtotal" value={props.subtotalPaise} />
        {props.discountPaise ? (
          <Line
            label={`Discount${props.discountLabel ? ` (${props.discountLabel})` : ""}`}
            value={-props.discountPaise}
          />
        ) : null}
        {charges.map((charge) => (
          <Line key={`${charge.label}-${charge.amountPaise}`} label={charge.label} value={charge.amountPaise} />
        ))}
        {showAggregateCharges ? (
          <Line label="Extra charges" value={props.extraChargesTotalPaise ?? 0} />
        ) : null}
        {props.taxablePaise ? <Line label="Taxable value" value={props.taxablePaise} /> : null}
        {props.cgstPaise ? <Line label="CGST" value={props.cgstPaise} /> : null}
        {props.sgstPaise ? <Line label="SGST" value={props.sgstPaise} /> : null}
        {props.igstPaise ? <Line label="IGST" value={props.igstPaise} /> : null}
        {props.roundOffPaise ? <Line label="Round off" value={props.roundOffPaise} /> : null}
        <div className="flex justify-between border-t border-border-strong pt-1 text-base font-semibold">
          <span>Total</span>
          <MoneyAmount paise={props.grandTotalPaise} />
        </div>
        <p className="text-right text-[11px] italic text-ink-muted">
          {amountInWords(props.grandTotalPaise)}
        </p>
        {props.paidPaise ? <Line label="Paid" value={-props.paidPaise} /> : null}
        {(() => {
          const balanceDue =
            props.balanceDuePaise ??
            (props.paidPaise != null
              ? Math.max(props.grandTotalPaise - props.paidPaise, 0)
              : undefined);
          return balanceDue !== undefined ? (
            <div className="flex justify-between border-t border-border-strong pt-1 text-base font-semibold">
              {balanceDue > 0 ? (
                <>
                  <span>Balance due</span>
                  <MoneyAmount paise={balanceDue} tone="due" />
                </>
              ) : (
                <>
                  <span>Balance · Paid in full</span>
                  <MoneyAmount paise={0} tone="positive" />
                </>
              )}
            </div>
          ) : null;
        })()}
      </section>

      {props.payments?.length ? (
        <section className="mt-3 border-t border-dashed border-border-strong pt-2">
          <p className="mb-1 text-ink-muted">Payments received</p>
          {props.payments.map((payment, index) => (
            <div key={index} className="flex justify-between tabular-nums">
              <span>{payment.label}</span>
              <span>{formatPaise(payment.amountPaise)}</span>
            </div>
          ))}
        </section>
      ) : null}

      {(props.upiQrValue &&
        (props.balanceDuePaise === undefined || props.balanceDuePaise > 0)) ||
      props.paidAction ? (
        <div className="mt-4 print:hidden">
          {props.upiQrValue &&
          (props.balanceDuePaise === undefined || props.balanceDuePaise > 0) ? (
            <div className="flex items-start gap-3">
              <div className="flex shrink-0 flex-col items-start gap-1.5">
                <QRCodeCanvas value={props.upiQrValue} size={144} level="M" marginSize={2} />
                {props.upiQrLabel ? (
                  <p className="text-[11px] text-ink-muted">{props.upiQrLabel}</p>
                ) : null}
              </div>
              <p className="spatial-banner min-w-0 flex-1 rounded-xl bg-attention-50 border-attention-200 px-3 py-2 text-[12px] leading-snug text-attention-700">
                Before paying, check your UPI app shows{" "}
                {props.upiId ? (
                  <>
                    UPI ID <strong>{props.upiId}</strong>
                    {props.payeeName ? " and " : ""}
                  </>
                ) : null}
                {props.payeeName ? (
                  <>
                    payee name <strong>{props.payeeName}</strong>
                  </>
                ) : props.upiId ? null : (
                  "the shop's UPI ID and payee name"
                )}
                . If they differ, do not pay — confirm with the shop first.
              </p>
            </div>
          ) : null}
          {props.onCopyUpi ? (
            <button
              type="button"
              onClick={props.onCopyUpi}
              className="mt-2 flex items-center gap-1 text-xs text-ink-secondary"
            >
              {props.upiCopied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
              {props.upiCopied ? "UPI ID copied" : "Copy UPI ID"}
            </button>
          ) : null}
          {props.paidAction ? (
            props.paidAction.done ? (
              <p className="mt-3 flex items-center gap-1.5 text-xs font-medium text-positive-700">
                <Check className="h-3.5 w-3.5" /> Payment claim sent — the shop will verify it
              </p>
            ) : (
              <>
                <button
                  type="button"
                  disabled={props.paidAction.busy}
                  onClick={props.paidAction.onClick}
                  className="mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-whatsapp-600 text-[15px] font-medium text-white disabled:opacity-60"
                >
                  {props.paidAction.busy ? "Sending…" : props.paidAction.label}
                </button>
                {props.paidAction.error ? (
                  <p role="alert" className="mt-2 text-xs font-medium text-danger-700">
                    {props.paidAction.error}
                  </p>
                ) : null}
              </>
            )
          ) : null}
        </div>
      ) : null}

      <footer className="mt-5 border-t border-border-subtle pt-3 text-center">
        <p className="text-ink-secondary">Thank you for shopping with us!</p>
        {props.footerNote ? <p className="mt-1 text-[11px] text-ink-muted">{props.footerNote}</p> : null}
        {props.branding}
      </footer>
    </article>
  );
}

function Line({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex justify-between text-ink-secondary">
      <span>{label}</span>
      <MoneyAmount paise={value} size="sm" tone="muted" />
    </div>
  );
}
