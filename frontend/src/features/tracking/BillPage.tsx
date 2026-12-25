import { ArrowLeft, Check, Copy, MessageCircle, Printer, Share2 } from "lucide-react";
import { useState } from "react";
import { Link, useParams } from "react-router-dom";

import { PlatformBrandingFooter } from "../../components/PlatformBrandingFooter";
import { Button } from "../../components/ui/Button";
import { MoneyInput, Select, TextInput } from "../../components/ui/Field";
import { PublicSheet } from "../../components/ui/PublicSheet";
import { MoneyAmount } from "../../components/ui/MoneyAmount";
import { ThermalPrintButton } from "../growth/ThermalPrintButton";
import { waLink } from "../../lib/customerLinks";
import { formatItemPriceLabel, formatPaise, rupeesToPaise } from "../../lib/money";
import { formatBookingLabel } from "../../lib/slots";
import { buildCustomerMessage } from "../../lib/templates";
import { useCopy } from "../../lib/useCopy";
import { useWakeLock } from "../../lib/useWakeLock";
import { formatDateTime } from "../../lib/utils";
import { BillView, type BillViewItem } from "./BillView";
import { usePublicOrder } from "./usePublicOrder";

/**
 * The Digital Parchi is the bill — opening an order's tracking link lands
 * here: comprehensive bill (BillView), payment actions, claim flow, digital
 * delivery, print/PDF. Pure semantic HTML + print CSS for the bill itself.
 */
export function BillPage() {
  const { token = "" } = useParams();
  const order = usePublicOrder(token);
  const [claimOpen, setClaimOpen] = useState(false);
  const [claim, setClaim] = useState({ amount: "", mode: "upi", utr: "", note: "" });
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const { copied: upiCopied, copy: copyUpi } = useCopy();
  const { copied: linkCopied, copy: copyLink } = useCopy();
  // Keep the screen awake while the customer scans the UPI QR.
  useWakeLock(Boolean(order.data?.upi_link) && (order.data?.balance_due_paise ?? 0) > 0);

  if (order.isLoading || !order.data) {
    return (
      <div className="grid min-h-dvh place-items-center bg-canvas text-sm text-ink-muted">
        Loading bill…
      </div>
    );
  }

  const data = order.data;
  const closed = data.order_status === "cancelled";

  const fulfillmentLabel =
    data.fulfillment_mode === "at_my_place"
      ? "Pickup at shop"
      : data.fulfillment_mode === "at_your_place"
        ? "Home delivery"
        : data.fulfillment_mode === "online_remote"
          ? "Online"
          : null;
  const statusLabel =
    data.order_status === "cancelled"
      ? "Cancelled"
      : data.order_status === "accepted"
        ? "Accepted"
        : "Requested — waiting for the shop to accept";
  const billItems: BillViewItem[] = data.items.map((item) => {
    const breakdown = item.tax_breakdown ?? [];
    const bookingLabel = item.booking
      ? formatBookingLabel(item.booking, data.merchant.timezone)
      : null;
    const base: BillViewItem = {
      name: item.name,
      qty: String(item.qty),
      rateLabel: formatItemPriceLabel(item.pricing_mode_snapshot, item.unit_price_paise),
      amountPaise: item.line_total_paise,
      amountLabel: "On confirmation",
    };
    if (breakdown.length > 1) {
      const first = breakdown[0];
      return {
        ...base,
        amountPaise: first.total_paise,
        amountLabel: undefined,
        subLines: [
          item.variant_label,
          bookingLabel,
          first.tax_rate_bps
            ? `GST ${first.tax_rate_bps / 100}%${first.hsn_sac_code ? ` · HSN ${first.hsn_sac_code}` : ""}`
            : null,
          item.line_discount_paise
            ? `Discount −${formatPaise(item.line_discount_paise)}`
            : null,
        ].filter((v): v is string => Boolean(v)),
        extraRows: breakdown
          .slice(1)
          .map((row) => ({ name: row.label ?? "Add-on", amountPaise: row.total_paise })),
      };
    }
    const modifiers = (item.selected_modifiers ?? [])
      .map((m) => m.option_label)
      .filter(Boolean)
      .join(", ");
    return {
      ...base,
      subLines: [
        item.variant_label,
        modifiers ? `Add-ons: ${modifiers}` : null,
        bookingLabel,
        item.tax_rate_bps
          ? `GST ${item.tax_rate_bps / 100}%${item.hsn_sac_code ? ` · HSN ${item.hsn_sac_code}` : ""}`
          : null,
        item.line_discount_paise ? `Discount −${formatPaise(item.line_discount_paise)}` : null,
      ].filter((v): v is string => Boolean(v)),
    };
  });

  const share = async () => {
    const payload = { title: `Order ${data.order_number}`, url: window.location.href };
    if (navigator.share) {
      try {
        await navigator.share(payload);
        return;
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
      }
    }
    await copyLink(payload.url);
  };

  const submitClaim = async () => {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/v1/public/o/${token}/claim`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          amount_paise: rupeesToPaise(claim.amount || String(data.balance_due_paise / 100)),
          payment_mode: claim.mode,
          utr_reference: claim.utr || null,
          note: claim.note || null,
        }),
      });
      const payload = (await response.json()) as Record<string, unknown>;
      if (!response.ok) throw new Error(String(payload.detail ?? "Could not submit"));
      setClaimOpen(false);
      setNotice("Thanks! The shop will check your payment.");
      await order.refetch();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not submit");
    } finally {
      setBusy(false);
    }
  };

  const payeeName = data.upi_link
    ? new URLSearchParams(data.upi_link.split("?")[1]).get("pn") || data.merchant.display_name
    : null;
  const upiId = data.upi_link
    ? new URLSearchParams(data.upi_link.split("?")[1]).get("pa")
    : null;
  const deliveryItems = data.items.filter((item) => item.digital_delivery);

  return (
    <div className="min-h-dvh bg-canvas px-3 py-5 print:bg-white print:p-0">
      <div className="mx-auto mb-3 flex max-w-md items-center justify-between no-print">
        <Link
          to={`/${data.merchant.slug}`}
          className="flex items-center gap-1 text-[13px] text-ink-secondary"
        >
          <ArrowLeft className="h-4 w-4" /> Back to shop
        </Link>
        <button
          onClick={() => window.print()}
          className="flex h-10 items-center gap-1.5 rounded-xl bg-brand-600 px-4 text-[13px] font-medium text-white"
        >
          <Printer className="h-4 w-4" /> Print / Save PDF
        </button>
      </div>

      <div className="mx-auto mb-3 flex max-w-md justify-end no-print">
        <ThermalPrintButton />
      </div>

      <BillView
        merchantName={data.merchant.display_name}
        legalName={data.merchant.gstin ? data.merchant.legal_name : null}
        gstin={data.merchant.gstin}
        logoUrl={data.merchant.logo_url}
        tagline={data.merchant.tagline}
        phone={data.merchant.whatsapp_number}
        address={data.merchant.full_address || data.merchant.location_label}
        docLabel={data.invoice_number ? "Tax Invoice" : "Bill / Parchi"}
        billNo={data.invoice_number ?? data.order_number}
        dateIso={data.created_at}
        customerName={data.buyer_name}
        customerPhone={data.buyer_phone}
        customerAddress={data.buyer_address}
        fulfillmentLabel={fulfillmentLabel}
        statusLabel={statusLabel}
        statusReason={closed ? data.status_reason : null}
        items={billItems}
        subtotalPaise={data.subtotal_paise}
        discountPaise={data.discount_paise}
        discountLabel={data.discount_label}
        charges={(data.extra_charges ?? []).map((charge) => ({
          label: charge.label || "Extra charge",
          amountPaise: charge.amount_paise ?? 0,
        }))}
        extraChargesTotalPaise={data.extra_charges_paise}
        taxablePaise={data.taxable_paise}
        cgstPaise={data.cgst_paise}
        sgstPaise={data.sgst_paise}
        igstPaise={data.igst_paise}
        roundOffPaise={data.round_off_paise}
        grandTotalPaise={data.grand_total_paise}
        paidPaise={data.paid_paise}
        balanceDuePaise={data.balance_due_paise}
        khataPaise={data.billed_to_khata_paise}
        payments={data.payments.map((payment) => ({
          label: `${payment.payment_mode} · ${formatDateTime(payment.occurred_at)}${payment.utr_reference ? ` · ${payment.utr_reference}` : ""}${payment.status === "claimed" ? " · awaiting verification" : ""}`,
          amountPaise:
            payment.direction === "inflow" ? payment.amount_paise : -payment.amount_paise,
        }))}
        upiQrValue={data.upi_link}
        upiQrLabel={`Scan to pay ${formatPaise(data.balance_due_paise)}`}
        branding={<PlatformBrandingFooter surface="bill" merchantSlug={data.merchant.slug} />}
      />

      <div className="mx-auto mt-3 max-w-md space-y-3 no-print">
        {data.has_unfinalized_pricing && !closed ? (
          <section className="rounded-xl border border-attention-200 bg-attention-50 p-3">
            <p className="text-[13px] font-semibold text-attention-700">
              Waiting for {data.merchant.display_name} to confirm final price
            </p>
            <p className="mt-1 text-[13px] text-ink-secondary">
              Some items are priced on confirmation. The shop will finalize the total
              shortly, then you can pay.
            </p>
          </section>
        ) : null}

        {!data.has_unfinalized_pricing && data.balance_due_paise > 0 && !closed ? (
          <section className="rounded-2xl border border-border-subtle bg-surface p-4 shadow-card">
            <p className="text-[13px] font-medium text-ink-secondary">Pay the shop</p>
            <div className="mt-2 space-y-2">
              {data.upi_link ? (
                <a
                  href={data.upi_link}
                  className="flex h-11 items-center justify-center rounded-xl bg-brand-600 text-[15px] font-medium text-white"
                >
                  Pay <MoneyAmount paise={data.balance_due_paise} tone="inverse" />
                </a>
              ) : (
                <p className="text-[13px] text-ink-secondary">
                  Pay the shop directly, then mark it below.
                </p>
              )}
              <div className="flex gap-2">
                <Button
                  variant="secondary"
                  className="h-10 flex-1 text-[13px]"
                  onClick={() => {
                    setClaim((current) => ({
                      ...current,
                      amount: String(data.balance_due_paise / 100),
                    }));
                    setClaimOpen(true);
                  }}
                >
                  I've Paid
                </Button>
                <a
                  href={waLink(
                    data.merchant.whatsapp_number,
                    buildCustomerMessage("cust_payment_proof", "en", {
                      shop_name: data.merchant.display_name,
                      amount: formatPaise(data.balance_due_paise),
                      order_no: data.order_number,
                      utr_note: data.payments.find((payment) => payment.utr_reference)
                        ? ` (UTR ${data.payments.find((payment) => payment.utr_reference)!.utr_reference})`
                        : "",
                    }),
                  )}
                  target="_blank"
                  rel="noreferrer"
                  className="flex h-10 flex-1 items-center justify-center gap-1 rounded-xl bg-whatsapp-600 text-[13px] font-medium text-white"
                >
                  <MessageCircle className="h-3.5 w-3.5" /> Screenshot
                </a>
              </div>
            </div>
            {payeeName ? (
              <p className="mt-2 text-xs text-ink-secondary">
                Before entering your PIN, check your UPI app shows <strong>{payeeName}</strong>.
                If it shows a different name, do not pay — confirm with the shop first.
              </p>
            ) : null}
            {upiId ? (
              <button
                className="mt-2 flex items-center gap-1 text-xs text-ink-secondary"
                onClick={() => void copyUpi(upiId)}
              >
                {upiCopied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                {upiCopied ? "UPI ID copied" : "Copy UPI ID"}
              </button>
            ) : null}
          </section>
        ) : null}

        {notice ? (
          <p className="rounded-xl bg-positive-50 px-3 py-2 text-[13px] text-positive-700">
            {notice}
          </p>
        ) : null}

        {deliveryItems.length ? (
          <section className="rounded-xl border border-positive-200 bg-positive-50 p-3">
            <p className="text-[13px] font-semibold text-positive-700">Your files are ready</p>
            {deliveryItems.map((item, index) =>
              item.digital_delivery ? (
                <div key={index} className="mt-1 text-[13px]">
                  {item.digital_delivery.url ? (
                    <a href={item.digital_delivery.url} className="text-brand-700 underline">
                      Open {item.name}
                    </a>
                  ) : (
                    <p>{item.digital_delivery.instructions}</p>
                  )}
                </div>
              ) : null,
            )}
          </section>
        ) : null}

        {data.bookings.some((booking) => !booking.order_item_id) ? (
          <section className="space-y-1">
            {data.bookings
              .filter((booking) => !booking.order_item_id)
              .map((booking, index) => (
                <p key={index} className="text-[13px] text-ink-secondary">
                  {booking.starts_at
                    ? `Booked: ${formatDateTime(booking.starts_at)}`
                    : (booking.preferred_label ?? booking.schedule_label)}
                </p>
              ))}
          </section>
        ) : null}

        {data.payment_status === "paid" && data.merchant.google_review_url ? (
          <a
            href={data.merchant.google_review_url}
            target="_blank"
            rel="noreferrer"
            className="flex items-center justify-between gap-3 rounded-2xl border border-border-subtle bg-surface p-4 shadow-card"
          >
            <span>
              <span className="block text-[15px] font-medium">Loved our service?</span>
              <span className="block text-[13px] text-ink-secondary">
                Leave a quick Google review for {data.merchant.display_name}.
              </span>
            </span>
            <span className="shrink-0 text-[13px] font-medium text-brand-600">Review →</span>
          </a>
        ) : null}

        <button
          onClick={() => void share()}
          className="flex h-11 w-full items-center justify-center gap-1.5 rounded-xl border border-border-strong bg-surface text-[13px] font-medium"
        >
          {linkCopied ? <Check className="h-4 w-4" /> : <Share2 className="h-4 w-4" />}
          {linkCopied ? "Link copied" : "Share bill"}
        </button>
      </div>

      <PublicSheet
        open={claimOpen}
        onOpenChange={setClaimOpen}
        title="I've paid"
        description="Tell the shop how you paid. They will check and confirm."
        footer={
          <Button className="w-full" size="lg" loading={busy} onClick={() => void submitClaim()}>
            Send to shop
          </Button>
        }
      >
        <div className="space-y-3">
          <MoneyInput
            label="Amount paid"
            value={claim.amount}
            onChange={(event) => setClaim((current) => ({ ...current, amount: event.target.value }))}
          />
          <Select
            label="Paid by"
            value={claim.mode}
            onChange={(event) => setClaim((current) => ({ ...current, mode: event.target.value }))}
          >
            <option value="upi">UPI</option>
            <option value="cash">Cash</option>
            <option value="bank_transfer">Bank transfer</option>
            <option value="card">Card</option>
            <option value="other">Other</option>
          </Select>
          <TextInput
            label="UTR / reference"
            hint="optional"
            value={claim.utr}
            onChange={(event) => setClaim((current) => ({ ...current, utr: event.target.value }))}
          />
          {error ? (
            <p className="rounded-xl bg-danger-50 px-3 py-2 text-[13px] text-danger-700">{error}</p>
          ) : null}
        </div>
      </PublicSheet>
    </div>
  );
}
