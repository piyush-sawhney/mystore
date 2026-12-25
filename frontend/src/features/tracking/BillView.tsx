import { QRCodeCanvas } from "qrcode.react";
import { Fragment, type ReactNode } from "react";

import { MoneyAmount } from "../../components/ui/MoneyAmount";
import { amountInWords, formatPaise } from "../../lib/money";
import { formatDateTime } from "../../lib/utils";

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
  /** Shown instead of an amount when unpriced (e.g. "On confirmation"). */
  amountLabel?: string;
  /** Extra slab rows under the main row (multi-GST-rate lines). */
  extraRows?: Array<{ name: string; amountPaise: number }>;
}

export interface BillViewProps {
  merchantName: string;
  legalName?: string | null;
  gstin?: string | null;
  logoUrl?: string | null;
  tagline?: string | null;
  phone?: string | null;
  address?: string | null;
  docLabel: string;
  billNo?: string | null;
  dateIso: string;
  customerName?: string | null;
  customerPhone?: string | null;
  customerAddress?: string | null;
  fulfillmentLabel?: string | null;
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
  khataPaise?: number;
  payments?: Array<{ label: string; amountPaise: number }>;
  upiQrValue?: string | null;
  upiQrLabel?: string | null;
  footerNote?: string;
  branding?: ReactNode;
}

export function BillView(props: BillViewProps) {
  const charges = props.charges ?? [];
  const showAggregateCharges =
    charges.length === 0 && (props.extraChargesTotalPaise ?? 0) > 0;
  return (
    <article className="print-sheet mx-auto max-w-md rounded-2xl border border-border-subtle bg-surface p-5 text-[13px] shadow-card print:max-w-none print:rounded-none print:border-0 print:p-0 print:shadow-none">
      <header className="border-b border-border-strong pb-3 text-center">
        {props.logoUrl ? (
          <img
            src={props.logoUrl}
            alt=""
            className="mx-auto mb-1.5 h-12 w-12 rounded-full object-cover"
          />
        ) : null}
        <h2 className="text-lg font-semibold uppercase tracking-wide">{props.merchantName}</h2>
        {props.legalName && props.legalName !== props.merchantName ? (
          <p className="text-ink-secondary">{props.legalName}</p>
        ) : null}
        {props.tagline ? <p className="text-ink-secondary">{props.tagline}</p> : null}
        {props.address ? <p className="text-ink-secondary">{props.address}</p> : null}
        {props.phone ? <p className="text-ink-secondary">{props.phone}</p> : null}
        {props.gstin ? <p className="text-ink-secondary">GSTIN {props.gstin}</p> : null}
        <p className="mt-2 inline-block rounded border border-border-strong px-2 py-0.5 text-xs font-medium uppercase">
          {props.docLabel}
        </p>
        {props.statusLabel ? (
          <p className="mt-1.5 text-xs font-medium text-ink-secondary">
            {props.statusLabel}
            {props.statusReason ? ` · ${props.statusReason}` : ""}
          </p>
        ) : null}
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
        {props.customerName || props.customerPhone || props.customerAddress || props.fulfillmentLabel ? (
          <div className="col-span-2">
            <p className="text-ink-muted">Customer</p>
            {props.customerName ? <p className="font-medium">{props.customerName}</p> : null}
            {props.customerPhone ? <p className="tabular-nums">{props.customerPhone}</p> : null}
            {props.customerAddress ? <p>{props.customerAddress}</p> : null}
            {props.fulfillmentLabel ? (
              <p className="text-ink-secondary">{props.fulfillmentLabel}</p>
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
        {props.balanceDuePaise && props.balanceDuePaise > 0 ? (
          <div className="flex justify-between text-base font-semibold">
            <span>Balance Due</span>
            <MoneyAmount paise={props.balanceDuePaise} tone="due" />
          </div>
        ) : null}
        {props.khataPaise && props.khataPaise > 0 && (props.balanceDuePaise ?? 0) > 0 ? (
          <p className="text-ink-secondary">
            Includes {formatPaise(props.khataPaise)} added to your khata with {props.merchantName}.
          </p>
        ) : null}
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

      {props.upiQrValue && (props.balanceDuePaise === undefined || props.balanceDuePaise > 0) ? (
        <div className="mt-4 flex flex-col items-center gap-1 print:hidden">
          <QRCodeCanvas value={props.upiQrValue} size={160} level="M" marginSize={2} />
          {props.upiQrLabel ? (
            <p className="text-[11px] text-ink-muted">{props.upiQrLabel}</p>
          ) : null}
          <p className="max-w-full break-all text-center text-[11px] text-ink-secondary">
            {props.upiQrValue}
          </p>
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
