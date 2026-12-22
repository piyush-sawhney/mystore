import { Fragment } from "react";
import { ArrowLeft, Printer } from "lucide-react";
import { Link, useParams } from "react-router-dom";

import { PlatformBrandingFooter } from "../../components/PlatformBrandingFooter";
import { ThermalPrintButton } from "../growth/ThermalPrintButton";
import { MoneyAmount } from "../../components/ui/MoneyAmount";
import { formatItemPriceLabel, formatPaise } from "../../lib/money";
import { formatBookingLabel } from "../../lib/slots";
import { formatDateTime } from "../../lib/utils";
import { usePublicOrder } from "./usePublicOrder";

/** Printable receipt / GST invoice. Pure semantic HTML + print CSS. */
export function BillPage() {
  const { token = "" } = useParams();
  const order = usePublicOrder(token);

  if (order.isLoading || !order.data) {
    return (
      <div className="grid min-h-dvh place-items-center bg-canvas text-sm text-ink-muted">
        Loading bill…
      </div>
    );
  }

  const data = order.data;

  return (
    <div className="min-h-dvh bg-canvas px-3 py-5 print:bg-white print:p-0">
      <div className="mx-auto mb-3 flex max-w-md items-center justify-between no-print">
        <Link to={`/o/${token}`} className="flex items-center gap-1 text-[13px] text-ink-secondary">
          <ArrowLeft className="h-4 w-4" /> Back
        </Link>
        <button
          onClick={() => window.print()}
          className="flex h-10 items-center gap-1.5 rounded-xl bg-brand-600 px-4 text-[13px] font-medium text-white"
        >
          <Printer className="h-4 w-4" /> Print / Save PDF
        </button>
      </div>

      <div className="mx-auto mb-3 flex max-w-md justify-end">
        <ThermalPrintButton />
      </div>

      <article className="print-sheet mx-auto max-w-md rounded-2xl border border-border-subtle bg-surface p-5 text-[13px] shadow-card print:max-w-none print:rounded-none print:border-0 print:p-0 print:shadow-none">
        <header className="border-b border-border-strong pb-3 text-center">
          <h1 className="text-lg font-semibold uppercase tracking-wide">
            {data.merchant.display_name}
          </h1>
          {data.merchant.tagline ? <p className="text-ink-secondary">{data.merchant.tagline}</p> : null}
          {data.merchant.whatsapp_number ? (
            <p className="text-ink-secondary">{data.merchant.whatsapp_number}</p>
          ) : null}
          <p className="mt-2 inline-block rounded border border-border-strong px-2 py-0.5 text-xs font-medium uppercase">
            {data.invoice_number ? "Tax Invoice" : "Bill / Parchi"}
          </p>
        </header>

        <section className="grid grid-cols-2 gap-2 border-b border-border-subtle py-2">
          <div>
            <p className="text-ink-muted">Bill no.</p>
            <p className="font-semibold">{data.invoice_number ?? data.order_number}</p>
          </div>
          <div className="text-right">
            <p className="text-ink-muted">Date</p>
            <p className="tabular-nums">{formatDateTime(data.created_at)}</p>
          </div>
          {data.buyer_name ? (
            <div className="col-span-2">
              <p className="text-ink-muted">Customer</p>
              <p className="font-medium">{data.buyer_name}</p>
              {data.buyer_phone ? <p className="tabular-nums">{data.buyer_phone}</p> : null}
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
            {data.items.map((item, index) => {
              const breakdown = item.tax_breakdown ?? [];
              const bookingLabel = item.booking
                ? formatBookingLabel(item.booking, data.merchant.timezone)
                : null;
              // A line whose add-ons sit in another GST slab prints one row per
              // slab so every HSN/rate is explicit on the invoice.
              if (breakdown.length > 1) {
                return (
                  <Fragment key={index}>
                    {breakdown.map((row, rowIndex) => (
                      <tr
                        key={rowIndex}
                        className="border-b border-border-subtle align-top"
                      >
                        <td className="py-1.5 pr-1">
                          {rowIndex === 0 ? (
                            item.name
                          ) : (
                            <span className="text-ink-secondary">
                              + {row.label ?? "Add-on"}
                            </span>
                          )}
                          {rowIndex === 0 && item.variant_label ? (
                            <span className="block text-[11px] text-ink-secondary">
                              {item.variant_label}
                            </span>
                          ) : null}
                          {rowIndex === 0 && bookingLabel ? (
                            <span className="block text-[11px] font-medium text-brand-700">
                              {bookingLabel}
                            </span>
                          ) : null}
                          {row.tax_rate_bps ? (
                            <span className="block text-[11px] text-ink-muted">
                              GST {row.tax_rate_bps / 100}%
                              {row.hsn_sac_code ? ` · HSN ${row.hsn_sac_code}` : ""}
                            </span>
                          ) : null}
                        </td>
                        <td className="py-1.5 text-right tabular-nums">
                          {rowIndex === 0 ? item.qty : ""}
                        </td>
                        <td className="py-1.5 text-right tabular-nums">
                          {rowIndex === 0
                            ? formatItemPriceLabel(
                                item.pricing_mode_snapshot,
                                item.unit_price_paise,
                              )
                            : ""}
                        </td>
                        <td className="py-1.5 text-right tabular-nums">
                          {formatPaise(row.total_paise)}
                        </td>
                      </tr>
                    ))}
                  </Fragment>
                );
              }
              return (
                <tr key={index} className="border-b border-border-subtle align-top">
                  <td className="py-1.5 pr-1">
                    {item.name}
                    {item.variant_label ? (
                      <span className="block text-[11px] text-ink-secondary">{item.variant_label}</span>
                    ) : null}
                    {bookingLabel ? (
                      <span className="block text-[11px] font-medium text-brand-700">
                        {bookingLabel}
                      </span>
                    ) : null}
                    {item.tax_rate_bps ? (
                      <span className="block text-[11px] text-ink-muted">
                        GST {item.tax_rate_bps / 100}%
                        {item.hsn_sac_code ? ` · HSN ${item.hsn_sac_code}` : ""}
                      </span>
                    ) : null}
                  </td>
                  <td className="py-1.5 text-right tabular-nums">{item.qty}</td>
                  <td className="py-1.5 text-right tabular-nums">
                    {formatItemPriceLabel(item.pricing_mode_snapshot, item.unit_price_paise)}
                  </td>
                  <td className="py-1.5 text-right tabular-nums">
                    {item.line_total_paise != null
                      ? formatPaise(item.line_total_paise)
                      : "On confirmation"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>

        <section className="mt-2 space-y-1 border-t border-border-subtle pt-2 tabular-nums">
          <Line label="Subtotal" value={data.subtotal_paise} />
          {data.discount_paise ? <Line label="Discount" value={-data.discount_paise} /> : null}
          {data.extra_charges_paise ? (
            <Line label="Extra charges" value={data.extra_charges_paise} />
          ) : null}
          {data.taxable_paise ? <Line label="Taxable value" value={data.taxable_paise} /> : null}
          {data.cgst_paise ? <Line label="CGST" value={data.cgst_paise} /> : null}
          {data.sgst_paise ? <Line label="SGST" value={data.sgst_paise} /> : null}
          {data.igst_paise ? <Line label="IGST" value={data.igst_paise} /> : null}
          {data.round_off_paise ? <Line label="Round off" value={data.round_off_paise} /> : null}
          <div className="flex justify-between border-t border-border-strong pt-1 text-base font-semibold">
            <span>Total</span>
            <MoneyAmount paise={data.grand_total_paise} />
          </div>
          {data.paid_paise ? <Line label="Paid" value={-data.paid_paise} /> : null}
          {data.balance_due_paise > 0 ? (
            <div className="flex justify-between text-base font-semibold">
              <span>Balance Due</span>
              <MoneyAmount paise={data.balance_due_paise} tone="due" />
            </div>
          ) : null}
        </section>

        {data.payments.length ? (
          <section className="mt-3 border-t border-dashed border-border-strong pt-2">
            <p className="mb-1 text-ink-muted">Payments received</p>
            {data.payments.map((payment, index) => (
              <div key={index} className="flex justify-between tabular-nums">
                <span className="capitalize">
                  {payment.payment_mode} · {formatDateTime(payment.occurred_at)}
                  {payment.utr_reference ? ` · ${payment.utr_reference}` : ""}
                </span>
                <span>
                  {payment.direction === "inflow" ? "" : "-"}
                  {formatPaise(payment.amount_paise)}
                </span>
              </div>
            ))}
          </section>
        ) : null}

        {data.upi_link && data.balance_due_paise > 0 ? (
          <p className="mt-3 break-all rounded border border-dashed border-border-strong p-1.5 text-[11px] text-ink-secondary print:hidden">
            Pay: {data.upi_link}
          </p>
        ) : null}

        <footer className="mt-5 border-t border-border-subtle pt-3 text-center">
          <p className="text-ink-secondary">Thank you for shopping with us!</p>
          <PlatformBrandingFooter surface="bill" merchantSlug={data.merchant.slug} />
        </footer>
      </article>
    </div>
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
