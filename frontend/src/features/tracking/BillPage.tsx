import { ArrowLeft, CalendarPlus, Check, Printer, Share2 } from "lucide-react";
import { useState } from "react";
import { Link, useParams } from "react-router-dom";

import { PlatformBrandingFooter } from "../../components/PlatformBrandingFooter";
import { ThermalPrintButton } from "../growth/ThermalPrintButton";
import { waLink } from "../../lib/customerLinks";
import {
  downloadIcs,
  googleCalendarUrl,
  type CalendarEvent,
} from "../../lib/calendar";
import { formatItemPriceLabel, formatPaise } from "../../lib/money";
import { formatBookingLabel } from "../../lib/slots";
import { buildCustomerMessage } from "../../lib/templates";
import { useCopy } from "../../lib/useCopy";
import { useWakeLock } from "../../lib/useWakeLock";
import { useShare } from "../../lib/useShare";
import { formatDateTime } from "../../lib/utils";
import { BillView, type BillViewItem } from "./BillView";
import { usePublicOrder } from "./usePublicOrder";

/**
 * The Digital Parchi is the bill — opening an order's tracking link lands
 * here: comprehensive bill (BillView) with left-aligned UPI QR, a single
 * "inform the shop" WhatsApp action, digital delivery, print/PDF. Pure
 * semantic HTML + print CSS for the bill itself.
 */
export function BillPage() {
  const { token = "" } = useParams();
  const order = usePublicOrder(token);
  const { copied: upiCopied, copy: copyUpi } = useCopy();
  const { shared: billShared, share: shareBill } = useShare();
  // "I've paid": one tap submits the claim for the full balance due and
  // opens WhatsApp to the merchant with the proof message.
  const [claimBusy, setClaimBusy] = useState(false);
  const [claimError, setClaimError] = useState("");
  const [claimSent, setClaimSent] = useState(false);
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
  const orderStatus: "requested" | "accepted" | "completed" | "cancelled" =
    data.order_status === "cancelled"
      ? "cancelled"
      : data.order_status === "completed"
        ? "completed"
        : data.order_status === "accepted"
          ? "accepted"
          : "requested";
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
      amountLabel: "On acceptance",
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
          .map((row) => ({ name: row.label ?? "Extras", amountPaise: row.total_paise })),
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
        modifiers ? `Extras: ${modifiers}` : null,
        bookingLabel,
        item.tax_rate_bps
          ? `GST ${item.tax_rate_bps / 100}%${item.hsn_sac_code ? ` · HSN ${item.hsn_sac_code}` : ""}`
          : null,
        item.line_discount_paise ? `Discount −${formatPaise(item.line_discount_paise)}` : null,
      ].filter((v): v is string => Boolean(v)),
    };
  });

  const share = () =>
    shareBill({ title: `Order ${data.order_number}`, url: window.location.href });

  const canClaim =
    !data.has_unfinalized_pricing && data.balance_due_paise > 0 && !closed;
  // One pending confirmation at a time: while a claim awaits verification
  // the button stays in its sent state (even after refresh/reopen), so a
  // second tap can't create a duplicate. After verify/reject it returns.
  const hasPendingClaim = data.payments.some((payment) => payment.status === "claimed");
  const submitClaim = async () => {
    // Open the WhatsApp window synchronously inside the tap gesture, then
    // submit the claim; on failure close it and show the error in the bill.
    const waWindow = window.open("", "_blank");
    setClaimBusy(true);
    setClaimError("");
    try {
      const response = await fetch(`/api/v1/public/o/${token}/claim`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          amount_paise: data.balance_due_paise,
          payment_mode: data.upi_link ? "upi" : "other",
          utr_reference: null,
        }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as {
          detail?: string;
          message?: string;
        } | null;
        throw new Error(
          body?.message ||
            body?.detail ||
            (response.status === 409
              ? "The shop is already checking your earlier payment claims."
              : "Could not send the claim. Try again."),
        );
      }
      setClaimSent(true);
      void order.refetch();
      if (data.merchant.whatsapp_number) {
        const href = waLink(
          data.merchant.whatsapp_number,
          buildCustomerMessage("cust_payment_proof", "en", {
            shop_name: data.merchant.display_name,
            amount: formatPaise(data.balance_due_paise),
            order_no: data.order_number,
            utr_note: "",
          }),
        );
        if (waWindow) waWindow.location.href = href;
        else window.open(href, "_blank", "noopener,noreferrer");
      } else {
        waWindow?.close();
      }
    } catch (err) {
      waWindow?.close();
      setClaimError(err instanceof Error ? err.message : "Could not send the claim.");
    } finally {
      setClaimBusy(false);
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
          className="flex h-10 items-center gap-1.5 spatial-key spatial-key-primary rounded-xl px-4 text-[13px] font-medium text-ink-inverse"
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
        phone={data.merchant.whatsapp_number}
        address={data.merchant.full_address || data.merchant.location_label}
        docLabel={
          data.credit_note_number
            ? "Credit Note"
            : data.invoice_number
              ? "Tax Invoice"
              : "Bill"
        }
        billNo={data.credit_note_number ?? data.invoice_number ?? data.order_number}
        footerNote={
          data.credit_note_number && data.invoice_number
            ? `Credit note against invoice ${data.invoice_number}`
            : undefined
        }
        dateIso={data.created_at}
        customerName={data.buyer_name}
        customerPhone={data.buyer_phone}
        customerAddress={data.buyer_address}
        fulfillmentLabel={fulfillmentLabel}
        fulfillmentDate={data.fulfillment_date}
        orderStatus={orderStatus}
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
        payments={data.payments.map((payment) => ({
          label: `${payment.payment_mode} · ${formatDateTime(payment.occurred_at)}${payment.utr_reference ? ` · ${payment.utr_reference}` : ""}${payment.status === "claimed" ? " · awaiting verification" : ""}`,
          amountPaise:
            payment.direction === "inflow" ? payment.amount_paise : -payment.amount_paise,
        }))}
        upiQrValue={data.upi_link}
        upiQrLabel={`Scan to pay ${formatPaise(data.balance_due_paise)}`}
        upiId={upiId}
        payeeName={payeeName}
        onCopyUpi={upiId ? () => void copyUpi(upiId) : undefined}
        upiCopied={upiCopied}
        paidAction={
          canClaim || hasPendingClaim
            ? {
                label: `I've paid ${formatPaise(data.balance_due_paise)}`,
                busy: claimBusy,
                done: claimSent || hasPendingClaim,
                error: claimError || undefined,
                onClick: () => void submitClaim(),
              }
            : null
        }
        branding={<PlatformBrandingFooter surface="bill" merchantSlug={data.merchant.slug} />}
      />

      <div className="mx-auto mt-3 max-w-md space-y-3 no-print">
        {data.has_unfinalized_pricing && !closed ? (
          <section className="rounded-xl border border-border-subtle bg-surface p-3">
            <p className="text-[13px] font-semibold text-ink-primary">
              Prices finalised on acceptance
            </p>
            <p className="mt-1 text-[13px] text-ink-secondary">
              Some items are priced when {data.merchant.display_name} accepts
              the order. The shop will finalize the total shortly, then you
              can pay.
            </p>
          </section>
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

        {data.bookings.filter((booking) => booking.starts_at).length ? (
          <section className="space-y-2">
            {data.bookings
              .filter((booking) => booking.starts_at)
              .map((booking, index) => {
                const item = booking.order_item_id
                  ? data.items.find((entry) => entry.id === booking.order_item_id)
                  : null;
                const event: CalendarEvent = {
                  uid: `${data.public_token}-${booking.order_item_id ?? index}`,
                  title: item
                    ? `${item.name} at ${data.merchant.display_name}`
                    : `Appointment at ${data.merchant.display_name}`,
                  start: booking.starts_at!,
                  end: booking.service_ends_at ?? booking.ends_at ?? booking.starts_at!,
                  details: `Order ${data.order_number} at ${data.merchant.display_name}\n${window.location.origin}/o/${data.public_token}`,
                  location: data.merchant.display_name,
                };
                return (
                  <div
                    key={index}
                    className="flex flex-wrap items-center gap-2 spatial-card rounded-2xl p-3 shadow-e3"
                  >
                    <span className="min-w-0 flex-1 text-[13px] text-ink-secondary">
                      {formatBookingLabel(booking, data.merchant.timezone)}
                    </span>
                    <button
                      type="button"
                      onClick={() => downloadIcs(event)}
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border-strong px-2.5 text-[13px] font-medium"
                    >
                      <CalendarPlus className="h-4 w-4" /> Add to calendar
                    </button>
                    <a
                      href={googleCalendarUrl(event)}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex h-9 items-center rounded-lg border border-border-strong px-2.5 text-[13px] font-medium"
                    >
                      Google Calendar
                    </a>
                  </div>
                );
              })}
          </section>
        ) : null}

        {data.bookings.some((booking) => !booking.order_item_id && !booking.starts_at) ? (
          <section className="space-y-1">
            {data.bookings
              .filter((booking) => !booking.order_item_id && !booking.starts_at)
              .map((booking, index) => (
                <p key={index} className="text-[13px] text-ink-secondary">
                  {booking.preferred_label ?? booking.schedule_label}
                </p>
              ))}
          </section>
        ) : null}

        {data.payment_status === "paid" && data.merchant.google_review_url ? (
          <a
            href={data.merchant.google_review_url}
            target="_blank"
            rel="noreferrer"
            className="flex items-center justify-between gap-3 spatial-card rounded-2xl p-4 shadow-e3"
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
          className="spatial-key spatial-key-secondary flex h-11 w-full items-center justify-center gap-1.5 rounded-xl border border-border-strong bg-surface text-[13px] font-medium"
        >
          {billShared ? <Check className="h-4 w-4" /> : <Share2 className="h-4 w-4" />}
          {billShared ? "Link copied" : "Share bill"}
        </button>
      </div>

    </div>
  );
}
