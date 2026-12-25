import { QRCodeSVG } from "qrcode.react";
import { Check, Copy, MessageCircle, ReceiptText, Share2 } from "lucide-react";
import { useState } from "react";
import { Link, useParams } from "react-router-dom";

import { PlatformBrandingFooter } from "../../components/PlatformBrandingFooter";
import { Button } from "../../components/ui/Button";
import { PublicSheet } from "../../components/ui/PublicSheet";
import { MoneyInput, Select, TextInput } from "../../components/ui/Field";
import { MoneyAmount } from "../../components/ui/MoneyAmount";
import { waLink } from "../../lib/customerLinks";
import { rupeesToPaise, formatPaise } from "../../lib/money";
import { formatBookingLabel } from "../../lib/slots";
import { buildCustomerMessage } from "../../lib/templates";
import { useCopy } from "../../lib/useCopy";
import { useWakeLock } from "../../lib/useWakeLock";
import { cn, formatDateTime } from "../../lib/utils";
import { usePublicOrder } from "./usePublicOrder";

const steps = ["requested", "confirmed", "completed"] as const;
const stepLabels: Record<(typeof steps)[number], string> = {
  requested: "Requested",
  confirmed: "Confirmed",
  completed: "Done",
};

export function TrackingPage() {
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

  if (order.isLoading) {
    return <div className="grid min-h-dvh place-items-center bg-canvas text-sm text-ink-muted">Loading…</div>;
  }
  if (order.error || !order.data) {
    return (
      <div className="grid min-h-dvh place-items-center bg-canvas px-6 text-center">
        <div>
          <p className="text-lg font-semibold">Order not found</p>
          <p className="mt-1 text-[15px] text-ink-secondary">Check the link with the shop.</p>
        </div>
      </div>
    );
  }

  const data = order.data;
  const currentStep = data.order_status === "completed" ? 2 : data.order_status === "confirmed" || data.order_status === "in_progress" ? 1 : 0;
  const closed = ["declined", "canceled"].includes(data.order_status);

  const share = async () => {
    const payload = { title: `Order ${data.order_number}`, url: window.location.href };
    if (navigator.share) {
      try {
        await navigator.share(payload);
        return;
      } catch (err) {
        // Dismissed by the user: do nothing. Any other failure falls back to copy.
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

  return (
    <div className="min-h-dvh bg-canvas px-4 py-6">
      <div className="mx-auto max-w-md">
        <div className="rounded-t-2xl border border-b-0 border-dashed border-border-strong bg-surface px-5 pt-6 pb-3">
          <p className="text-center text-[13px] uppercase tracking-widest text-ink-muted">
            {data.merchant.display_name}
          </p>
          <h1 className="mt-1 text-center text-xl font-semibold tracking-tight">
            Order #{data.order_number}
          </h1>
          <p className="text-center text-[13px] text-ink-secondary">{formatDateTime(data.created_at)}</p>

          <div className="mt-4 flex items-center">
            {steps.map((step, index) => (
              <div key={step} className="flex flex-1 items-center last:flex-none">
                <div className="flex flex-col items-center">
                  <span
                    className={cn(
                      "grid h-7 w-7 place-items-center rounded-full text-xs font-semibold",
                      index <= currentStep
                        ? "bg-brand-600 text-white"
                        : "bg-surface-subtle text-ink-muted",
                    )}
                  >
                    {index < currentStep ? <Check className="h-4 w-4" /> : index + 1}
                  </span>
                  <span className="mt-1 text-xs text-ink-secondary">{stepLabels[step]}</span>
                </div>
                {index < steps.length - 1 ? (
                  <span
                    className={cn(
                      "mx-1 mb-4 h-0.5 flex-1",
                      index < currentStep ? "bg-brand-600" : "bg-border-subtle",
                    )}
                  />
                ) : null}
              </div>
            ))}
          </div>
          {closed ? (
            <p className="mt-2 rounded-lg bg-danger-50 px-3 py-2 text-center text-[13px] text-danger-700">
              This order was {data.order_status}. {data.status_reason ?? ""}
            </p>
          ) : null}
        </div>

        <div className="border border-y-0 border-dashed border-border-strong bg-surface px-5">
          <ul className="divide-y divide-border-subtle">
            {data.items.map((item, index) => {
              const bookingLabel = item.booking
                ? formatBookingLabel(item.booking, data.merchant.timezone)
                : null;
              return (
                <li
                  key={`${item.name}-${index}`}
                  className="flex items-start justify-between gap-2 py-2.5"
                >
                  <div className="min-w-0">
                    <p className="text-[15px]">
                      {item.qty} × {item.name}
                    </p>
                    {item.variant_label ? (
                      <p className="text-[13px] text-ink-secondary">{item.variant_label}</p>
                    ) : null}
                    {item.selected_modifiers.length ? (
                      <p className="text-[13px] text-ink-secondary">
                        {item.selected_modifiers
                          .map((modifier) => modifier.option_label)
                          .filter(Boolean)
                          .join(", ")}
                      </p>
                    ) : null}
                    {bookingLabel ? (
                      <p className="mt-0.5 text-[12px] font-medium text-brand-700">
                        {bookingLabel}
                      </p>
                    ) : null}
                  </div>
                  <div className="text-right">
                    {item.is_price_finalized === false ? (
                      <span className="text-[13px] font-medium text-attention-700">
                        {item.pricing_mode_snapshot === "ask_price"
                          ? "Ask for Price"
                          : `Starts from ${formatPaise(item.unit_price_paise ?? 0)}`}
                      </span>
                    ) : (
                      <MoneyAmount paise={item.line_total_paise ?? 0} size="sm" />
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
          <dl className="space-y-1 border-t border-border-subtle py-3 text-[15px]">
            <Row label="Subtotal" paise={data.subtotal_paise} />
            {data.discount_paise ? <Row label="Discount" paise={-data.discount_paise} /> : null}
            {data.extra_charges_paise ? <Row label="Extra charges" paise={data.extra_charges_paise} /> : null}
            {data.total_tax_paise ? (
              <Row
                label={`GST${data.igst_paise ? " (IGST)" : data.cgst_paise ? " (CGST+SGST)" : ""}`}
                paise={data.total_tax_paise}
              />
            ) : null}
            {data.round_off_paise ? <Row label="Round off" paise={data.round_off_paise} /> : null}
            <div className="flex justify-between pt-1 text-base font-semibold">
              <span>{data.has_unfinalized_pricing ? "Estimate" : "Total"}</span>
              <MoneyAmount paise={data.grand_total_paise} />
            </div>
            {data.paid_paise ? <Row label="Paid" paise={-data.paid_paise} tone="positive" /> : null}
            {!data.has_unfinalized_pricing && data.balance_due_paise > 0 ? (
              <div className="flex justify-between text-base font-semibold text-danger-700">
                <span>Balance Due</span>
                <MoneyAmount paise={data.balance_due_paise} tone="due" />
              </div>
            ) : null}
          </dl>
        </div>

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
            <span className="shrink-0 text-[13px] font-medium text-brand-600">
              Review →
            </span>
          </a>
        ) : null}

        <div className="rounded-b-2xl border border-t-0 border-dashed border-border-strong bg-surface px-5 pb-5">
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
            <section className="rounded-xl border border-border-subtle p-3">
              <p className="text-[13px] font-medium text-ink-secondary">Pay the shop</p>
              <div className="mt-2 flex items-center gap-3">
                {data.upi_link ? (
                  <div className="rounded-lg bg-white p-1">
                    <QRCodeSVG value={data.upi_link} size={92} />
                  </div>
                ) : null}
                <div className="min-w-0 flex-1 space-y-2">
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
              </div>
              {data.upi_link ? (
                <p className="mt-2 text-xs text-ink-secondary">
                  Before entering your PIN, check your UPI app shows{" "}
                  <strong>
                    {new URLSearchParams(data.upi_link.split("?")[1]).get("pn") ||
                      data.merchant.display_name}
                  </strong>
                  . If it shows a different name, do not pay — confirm with the shop first.
                </p>
              ) : null}
              {data.upi_link ? (
                <button
                  className="mt-2 flex items-center gap-1 text-xs text-ink-secondary"
                  onClick={() => {
                    const upiId = new URLSearchParams(data.upi_link!.split("?")[1]).get("pa");
                    if (upiId) void copyUpi(upiId);
                  }}
                >
                  {upiCopied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                  {upiCopied ? "UPI ID copied" : "Copy UPI ID"}
                </button>
              ) : null}
            </section>
          ) : null}

          {notice ? (
            <p className="mt-3 rounded-xl bg-positive-50 px-3 py-2 text-[13px] text-positive-700">
              {notice}
            </p>
          ) : null}

          {data.items.some((item) => item.digital_delivery) ? (
            <section className="mt-3 rounded-xl border border-positive-200 bg-positive-50 p-3">
              <p className="text-[13px] font-semibold text-positive-700">Your files are ready</p>
              {data.items.map((item, index) =>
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
            <section className="mt-3 space-y-1">
              {data.bookings
                .filter((booking) => !booking.order_item_id)
                .map((booking, index) => (
                <p key={index} className="text-[13px] text-ink-secondary">
                  {booking.starts_at
                    ? `Booked: ${formatDateTime(booking.starts_at)}`
                    : booking.preferred_label ?? booking.schedule_label}
                </p>
              ))}
            </section>
          ) : null}

          <div className="mt-4 flex gap-2">
            <Link
              to={`/o/${token}/bill`}
              className="flex h-11 flex-1 items-center justify-center gap-1.5 rounded-xl border border-border-strong text-[13px] font-medium"
            >
              <ReceiptText className="h-4 w-4" /> View Bill
            </Link>
            <button
              onClick={() => void share()}
              className="flex h-11 flex-1 items-center justify-center gap-1.5 rounded-xl border border-border-strong text-[13px] font-medium"
            >
              {linkCopied ? <Check className="h-4 w-4" /> : <Share2 className="h-4 w-4" />}
              {linkCopied ? "Link copied" : "Share"}
            </button>
          </div>
        </div>

        <PlatformBrandingFooter surface="tracking" merchantSlug={data.merchant.slug} />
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

function Row({
  label,
  paise,
  tone = "default",
}: {
  label: string;
  paise: number;
  tone?: "default" | "positive";
}) {
  return (
    <div className="flex justify-between text-ink-secondary">
      <dt>{label}</dt>
      <dd>
        <MoneyAmount paise={paise} tone={tone} size="sm" />
      </dd>
    </div>
  );
}
