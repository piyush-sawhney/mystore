import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ChevronRight,
  ExternalLink,
  MessageCircle,
  MessageSquare,
  Pencil,
  ReceiptText,
  UserRound,
  Wallet,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";

import { api, errorMessage } from "../../api/client";
import { useAuth } from "../../auth/AuthProvider";
import { AddressFields } from "../../components/ui/AddressFields";
import { AdaptiveSheet } from "../../components/ui/AdaptiveSheet";
import { Button } from "../../components/ui/Button";
import { ContactActions } from "../../components/ui/ContactActions";
import { MoneyAmount } from "../../components/ui/MoneyAmount";
import { MoneyInput, Select, TextArea, TextInput } from "../../components/ui/Field";
import { StatusBadge } from "../../components/ui/StatusBadge";
import {
  addressBody,
  emptyAddress,
  formatAddress,
  type AddressValue,
} from "../../lib/address";
import { formatPaise, rupeesToPaise } from "../../lib/money";
import { formatDateTime, titleCase } from "../../lib/utils";
import { OrderEditSheet } from "./OrderEditSheet";
import { useItems, useWorkspace, type OrderDetailRow } from "./hooks";

/**
 * The full order view: status, timeline, customer note, items, payments and
 * every action. Shared by the Orders page and the Home dashboard so a tap on
 * an order always opens the same thing without losing the current screen.
 */
export function OrderDetailSheet({
  orderId,
  onOpenChange,
}: {
  orderId: string | null;
  onOpenChange: () => void;
}) {
  const { merchantId } = useWorkspace();
  const { membership } = useAuth();
  const queryClient = useQueryClient();
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(true);
  const [orderEditOpen, setOrderEditOpen] = useState(false);
  const [buyer, setBuyer] = useState({
    name: "",
    phone: "",
    orderNote: "",
    internalNote: "",
  });
  const [address, setAddress] = useState<AddressValue>(emptyAddress());
  const [customerNote, setCustomerNote] = useState("");
  const [amount, setAmount] = useState("");
  const [mode, setMode] = useState("cash");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [finalPrices, setFinalPrices] = useState<Record<string, string>>({});

  const { data: order } = useOrderQuery(orderId);
  const orderDataId = (order as { id?: string } | undefined)?.id;

  useEffect(() => {
    const row = order as unknown as OrderDetailRow | null;
    if (!row) return;
    const customer = row.customer;
    setBuyer({
      name: row.buyer_name ?? "",
      phone: row.buyer_phone ?? "",
      orderNote: row.customer_note ?? "",
      internalNote: row.internal_note ?? "",
    });
    const structured = Boolean(
      customer && (customer.address_line1 || customer.city || customer.pincode),
    );
    setAddress(
      emptyAddress({
        address_line1: structured ? customer?.address_line1 ?? "" : row.buyer_address ?? "",
        address_line2: structured ? customer?.address_line2 ?? "" : "",
        locality: structured ? customer?.locality ?? "" : "",
        city: structured ? customer?.city ?? "" : "",
        state: structured ? customer?.state ?? "" : "",
        country: customer?.country ?? "India",
        pincode: structured ? customer?.pincode ?? "" : "",
      }),
    );
    setCustomerNote(customer?.notes ?? "");
    const pending: Record<string, string> = {};
    for (const item of row.items ?? []) {
      if (item.id && item.is_price_finalized === false) {
        pending[item.id] =
          item.unit_price_paise != null ? String(item.unit_price_paise / 100) : "";
      }
    }
    setFinalPrices(pending);
    setEditOpen(true);
    setOrderEditOpen(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderId, orderDataId]);

  const runAction = async (
    action: "confirm" | "decline" | "start" | "complete" | "cancel",
    reason?: string,
  ) => {
    if (!orderId) return;
    const current = order as unknown as OrderDetailRow | null;
    const shouldNotify = action === "confirm" || action === "decline";
    // Open the window inside the click gesture so WhatsApp is not popup-blocked.
    const waWindow = shouldNotify ? window.open("", "_blank") : null;
    setBusy(true);
    setError("");
    try {
      const pending = (current?.items ?? []).filter(
        (item) => item.id && item.is_price_finalized === false,
      );
      const { error: apiError } = await api.POST(
        "/api/v1/m/{merchant_id}/orders/{order_id}/actions/{action}",
        {
          params: { path: { merchant_id: merchantId, order_id: orderId, action } },
          body: {
            reason: reason ?? null,
            finalized_item_prices:
              action === "confirm"
                ? pending.map((item) => ({
                    order_item_id: item.id!,
                    unit_price_paise: rupeesToPaise(finalPrices[item.id!] ?? ""),
                  }))
                : [],
          },
        },
      );
      if (apiError) throw apiError;
      if (shouldNotify) {
        const tracking = current?.public_token
          ? `${window.location.origin}/o/${current.public_token}`
          : "";
        const shop = membership?.display_name ?? "the shop";
        const total = current?.grand_total_paise
          ? ` Total: ${formatPaise(current.grand_total_paise)}.`
          : "";
        const text =
          action === "confirm"
            ? `Hello ${current?.buyer_name ?? "there"}, your order ${current?.order_number} at ${shop} is confirmed.${total}${tracking ? ` Track: ${tracking}` : ""}`
            : `Hello ${current?.buyer_name ?? "there"}, sorry - order ${current?.order_number} at ${shop} could not be accepted.${reason ? ` Reason: ${reason}` : ""}`;
        const digits = (current?.buyer_phone ?? "").replace(/\D/g, "");
        const waUrl = `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
        if (waWindow) waWindow.location.href = waUrl;
        else window.open(waUrl, "_blank", "noopener,noreferrer");
      }
      await queryClient.invalidateQueries();
    } catch (err) {
      waWindow?.close();
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const pay = async () => {
    if (!orderId) return;
    setBusy(true);
    setError("");
    try {
      const { error: apiError } = await api.POST(
        "/api/v1/m/{merchant_id}/orders/{order_id}/payments",
        {
          params: { path: { merchant_id: merchantId, order_id: orderId } },
          body: {
            amount_paise: rupeesToPaise(amount),
            payment_mode: mode as "upi" | "cash" | "bank_transfer" | "card" | "other",
            direction: "inflow",
            verified: true,
          },
        },
      );
      if (apiError) throw apiError;
      setPaymentOpen(false);
      setAmount("");
      await queryClient.invalidateQueries();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const row = order as unknown as OrderDetailRow | null;
  const { data: catalog } = useItems(merchantId);
  const mediaByItemId = new Map(
    (catalog?.items ?? []).map((item) => [item.id, item.primary_media_url]),
  );
  const pendingItems = (row?.items ?? []).filter(
    (item) => item.id && item.is_price_finalized === false,
  );
  const canFinalize = pendingItems.every((item) => {
    const value = finalPrices[item.id!] ?? "";
    return value.trim() !== "" && Number.isFinite(Number(value)) && Number(value) >= 0;
  });

  const saveBuyer = async () => {
    if (!orderId) return;
    setBusy(true);
    setError("");
    try {
      const composedAddress = formatAddress(address) || null;
      const { error: apiError } = await api.PATCH(
        "/api/v1/m/{merchant_id}/orders/{order_id}",
        {
          params: { path: { merchant_id: merchantId, order_id: orderId } },
          body: {
            buyer_name: buyer.name.trim() || null,
            buyer_phone: buyer.phone.trim() || null,
            buyer_address: composedAddress,
            customer_note: buyer.orderNote.trim() || null,
            internal_note: buyer.internalNote.trim() || null,
          },
        },
      );
      if (apiError) throw apiError;
      if (row?.customer) {
        const { error: customerError } = await api.PATCH(
          "/api/v1/m/{merchant_id}/customers/{customer_id}",
          {
            params: { path: { merchant_id: merchantId, customer_id: row.customer.id } },
            body: {
              name: buyer.name.trim() || row.customer.name,
              phone: buyer.phone.trim() || null,
              address: composedAddress,
              ...addressBody(address),
              notes: customerNote.trim() || null,
            },
          },
        );
        if (customerError) throw customerError;
      }
      setEditOpen(false);
      await queryClient.invalidateQueries();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const canProgress =
    membership?.role === "owner" || membership?.role === "manager" || membership?.role === "staff";
  const canEditOrder =
    row != null &&
    !row.invoice_number &&
    !["completed", "canceled", "declined"].includes(row.order_status) &&
    membership != null;

  return (
    <AdaptiveSheet
      open={orderId !== null}
      onOpenChange={(open) => {
        if (!open) onOpenChange();
      }}
      title={row ? `Order ${row.order_number}` : "Order"}
      desktop="drawer"
      footer={
        row ? (
          <div className="flex flex-wrap gap-2">
            {row.order_status === "requested" && canProgress ? (
              <>
                <Button
                  variant="secondary"
                  className="flex-1"
                  loading={busy}
                  onClick={() => void runAction("decline", "Declined by shop")}
                >
                  Decline
                </Button>
                <Button
                  className="flex-1"
                  loading={busy}
                  disabled={!canFinalize}
                  onClick={() => void runAction("confirm")}
                >
                  {pendingItems.length ? "Confirm & finalize" : "Confirm"}
                </Button>
              </>
            ) : null}
            {row.order_status === "confirmed" ? (
              <Button className="flex-1" loading={busy} onClick={() => void runAction("start")}>
                Start
              </Button>
            ) : null}
            {row.order_status === "in_progress" ? (
              <Button className="flex-1" loading={busy} onClick={() => void runAction("complete")}>
                Mark Done
              </Button>
            ) : null}
            {["confirmed", "in_progress"].includes(row.order_status) ? (
              <Button variant="secondary" className="flex-1" onClick={() => setPaymentOpen(true)}>
                Log Payment
              </Button>
            ) : null}
            {row.order_status === "completed" && row.payment_status !== "paid" ? (
              <Button variant="secondary" className="flex-1" onClick={() => setPaymentOpen(true)}>
                Log Payment
              </Button>
            ) : null}
            {["confirmed", "in_progress"].includes(row.order_status) && canProgress ? (
              <Button
                variant="danger"
                className="flex-1"
                loading={busy}
                onClick={() => void runAction("cancel")}
              >
                Cancel
              </Button>
            ) : null}
          </div>
        ) : null
      }
    >
      {!row ? (
        <p className="text-sm text-ink-muted">Loading…</p>
      ) : (
        <div className="space-y-3 pb-2">
          <div className="flex flex-wrap gap-1.5">
            <StatusBadge status={row.order_status} />
            <StatusBadge status={row.payment_status} />
          </div>
          <div className="flex flex-wrap gap-1.5 text-xs text-ink-secondary">
            <span className="rounded-full bg-surface-subtle px-2 py-0.5">
              {formatDateTime(row.created_at)}
            </span>
            {row.invoice_number ? (
              <span className="rounded-full bg-surface-subtle px-2 py-0.5">
                Invoice {row.invoice_number}
              </span>
            ) : null}
          </div>

          {/* Notes live at the top, once: order note, the customer's saved
              note (only when a customer exists) and the internal note. */}
          <section className="rounded-xl border border-border-subtle">
            <p className="flex items-center gap-1.5 border-b border-border-subtle px-3 py-2 text-[13px] font-semibold text-ink-secondary">
              <MessageSquare className="h-4 w-4" /> Notes
            </p>
            <div className="space-y-2 p-3">
              <TextArea
                label="Order note (from customer)"
                rows={2}
                placeholder="What the customer asked for this order"
                value={buyer.orderNote}
                onChange={(event) =>
                  setBuyer((current) => ({ ...current, orderNote: event.target.value }))
                }
              />
              {row.customer ? (
                <TextArea
                  label="Customer note"
                  hint="only your team"
                  rows={2}
                  placeholder="Regular customer, prefers evening delivery"
                  value={customerNote}
                  onChange={(event) => setCustomerNote(event.target.value)}
                />
              ) : null}
              <TextArea
                label="Internal note"
                hint="only your team"
                rows={2}
                placeholder="Pack carefully"
                value={buyer.internalNote}
                onChange={(event) =>
                  setBuyer((current) => ({ ...current, internalNote: event.target.value }))
                }
              />
              <Button
                variant="secondary"
                className="w-full"
                loading={busy}
                onClick={() => void saveBuyer()}
              >
                Save notes
              </Button>
            </div>
          </section>
          {row.buyer_address ? (
            <p className="rounded-xl bg-surface-subtle px-3 py-2 text-[13px] text-ink-secondary">
              {row.buyer_address}
            </p>
          ) : null}
          {(row.bookings ?? []).length ? (
            <div className="rounded-xl border border-border-subtle p-3 text-[13px]">
              <p className="mb-1 font-medium text-ink-secondary">Booking</p>
              {(row.bookings ?? []).map((booking, index) => (
                <p key={index} className="text-ink-secondary">
                  {booking.starts_at
                    ? formatDateTime(String(booking.starts_at))
                    : String(
                        booking.preferred_label ?? booking.schedule_label ?? "Requested slot",
                      )}
                  {booking.booking_status
                    ? ` · ${titleCase(String(booking.booking_status))}`
                    : ""}
                </p>
              ))}
            </div>
          ) : null}
          {row.customer ? (
            <Link
              to={`/app/customers?customer=${row.customer.id}`}
              onClick={onOpenChange}
              className="flex items-center justify-between rounded-xl border border-border-subtle px-3 py-2 text-[13px] hover:bg-surface-subtle"
            >
              <span className="flex items-center gap-2">
                <UserRound className="h-4 w-4 text-ink-secondary" />
                {row.customer.name}
                {row.customer.phone ? (
                  <span className="text-ink-muted">· {row.customer.phone}</span>
                ) : null}
              </span>
              <ChevronRight className="h-4 w-4 text-ink-muted" />
            </Link>
          ) : null}
          {row.public_token ? (
            <div className="flex gap-2">
              <a
                href={`https://wa.me/?text=${encodeURIComponent(
                  `Order ${row.order_number} at ${membership?.display_name ?? "our shop"}: ${window.location.origin}/o/${row.public_token}`,
                )}`}
                target="_blank"
                rel="noreferrer"
                className="flex h-11 flex-1 items-center justify-center gap-1.5 rounded-xl bg-whatsapp-600 text-[13px] font-medium text-white"
              >
                <MessageCircle className="h-4 w-4" /> Share on WhatsApp
              </a>
              <Button
                variant="secondary"
                className="flex-1"
                leading={<ExternalLink className="h-4 w-4" />}
                onClick={() =>
                  window.open(
                    `${window.location.origin}/o/${row.public_token}`,
                    "_blank",
                    "noopener,noreferrer",
                  )
                }
              >
                Open tracking
              </Button>
            </div>
          ) : null}
          {canEditOrder ? (
            <Button
              variant="secondary"
              className="w-full"
              leading={<Pencil className="h-4 w-4" />}
              onClick={() => setOrderEditOpen(true)}
            >
              Edit order
            </Button>
          ) : null}
          <div className="rounded-xl border border-border-subtle">
            {(row.items ?? []).map((item, index) => (
              <div
                key={String(item.id ?? index)}
                className="flex items-center justify-between gap-2 border-b border-border-subtle px-3 py-2 last:border-0"
              >
                <div className="flex min-w-0 items-center gap-2">
                  {item.catalog_item_id && mediaByItemId.get(item.catalog_item_id) ? (
                    <img
                      src={mediaByItemId.get(item.catalog_item_id)!}
                      alt=""
                      className="h-10 w-10 shrink-0 rounded-lg object-cover"
                    />
                  ) : (
                    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-surface-subtle text-[13px] font-semibold text-ink-muted">
                      {String(item.name ?? "?").slice(0, 1).toUpperCase()}
                    </span>
                  )}
                  <div className="min-w-0">
                  <p className="truncate text-[15px]">{String(item.name)}</p>
                  {item.variant_label ? (
                    <p className="text-[13px] text-ink-secondary">
                      {String(item.variant_label)}
                    </p>
                  ) : null}
                  {modifierLabel(item.selected_modifiers) ? (
                    <p className="text-[13px] text-ink-secondary">
                      {modifierLabel(item.selected_modifiers)}
                    </p>
                  ) : null}
                  <p className="text-[13px] text-ink-secondary">
                    {Number(item.qty)} {String(item.unit_label ?? "")} ×{" "}
                    {item.unit_price_paise != null ? (
                      <MoneyAmount
                        paise={Number(item.unit_price_paise)}
                        size="sm"
                        tone="muted"
                      />
                    ) : (
                      <span className="text-attention-700">price to set</span>
                    )}
                  </p>
                  {item.is_price_finalized === false && item.id ? (
                    <div className="mt-1.5 flex items-center gap-2 rounded-lg bg-attention-50 px-2 py-1.5">
                      <span className="shrink-0 rounded-full bg-attention-200 px-2 py-0.5 text-[11px] font-semibold text-attention-700">
                        Set final price
                      </span>
                      <input
                        inputMode="decimal"
                        aria-label={`Final price for ${String(item.name)}`}
                        placeholder="₹"
                        value={finalPrices[item.id] ?? ""}
                        onChange={(event) =>
                          setFinalPrices((current) => ({
                            ...current,
                            [item.id!]: event.target.value,
                          }))
                        }
                        className="h-9 w-full min-w-0 rounded-lg border border-attention-200 bg-surface px-2 text-[15px] tabular-nums outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-200"
                      />
                    </div>
                  ) : null}
                  {item.customer_note ? (
                    <p className="text-xs text-attention-700">
                      Note: {String(item.customer_note)}
                    </p>
                  ) : null}
                  </div>
                </div>
                {item.line_total_paise != null ? (
                  <MoneyAmount paise={Number(item.line_total_paise)} size="sm" />
                ) : null}
              </div>
            ))}
          </div>
          <div className="space-y-1 text-[15px]">
            <div className="flex justify-between">
              <span className="text-ink-secondary">Total</span>
              <MoneyAmount paise={row.grand_total_paise} />
            </div>
            <div className="flex justify-between">
              <span className="text-ink-secondary">Paid</span>
              <MoneyAmount paise={row.paid_paise} tone="positive" />
            </div>
            <div className="flex justify-between font-semibold">
              <span>Balance</span>
              <MoneyAmount
                paise={Math.max(row.grand_total_paise - row.paid_paise, 0)}
                tone="due"
              />
            </div>
          </div>
          {row.invoice_number && row.public_token ? (
            <a
              href={`/o/${row.public_token}/bill`}
              target="_blank"
              rel="noreferrer"
              className="flex h-11 items-center justify-center gap-2 rounded-xl border border-border-strong text-[15px] font-medium"
            >
              <ReceiptText className="h-4 w-4" /> View bill
            </a>
          ) : null}
          {row.buyer_phone ? (
            <ContactActions phone={row.buyer_phone} name={row.buyer_name} />
          ) : null}
          <div className="rounded-xl border border-border-subtle">
            <button
              onClick={() => setEditOpen((value) => !value)}
              className="flex w-full items-center justify-between px-3 py-2 text-[13px] font-medium text-ink-secondary"
            >
              <span>Customer details</span>
              <span className="text-brand-600">{editOpen ? "Close" : "Edit"}</span>
            </button>
            {editOpen ? (
              <div className="space-y-2 border-t border-border-subtle p-3">
                <TextInput
                  label="Name"
                  value={buyer.name}
                  onChange={(event) =>
                    setBuyer((current) => ({ ...current, name: event.target.value }))
                  }
                />
                <TextInput
                  label="WhatsApp number"
                  type="tel"
                  inputMode="tel"
                  value={buyer.phone}
                  onChange={(event) =>
                    setBuyer((current) => ({ ...current, phone: event.target.value }))
                  }
                />
                <AddressFields value={address} onChange={setAddress} compact />
                <Button
                  variant="secondary"
                  className="w-full"
                  loading={busy}
                  onClick={() => void saveBuyer()}
                >
                  Save customer details
                </Button>
              </div>
            ) : null}
          </div>
          <div>
            <div className="mb-2 flex items-center justify-between">
              <p className="text-[13px] font-medium text-ink-secondary">Payments</p>
              <span className="text-xs text-ink-muted">
                {(row.payments ?? []).length} recorded
              </span>
            </div>
            {(row.payments ?? []).length === 0 ? (
              <p className="rounded-xl border border-dashed border-border-strong px-3 py-3 text-center text-[13px] text-ink-muted">
                No payments yet.
              </p>
            ) : (
              <ul className="space-y-2">
                {(row.payments ?? []).map((payment, index) => {
                  const inflow = String(payment.direction ?? "inflow") === "inflow";
                  const when = payment.occurred_at ?? payment.created_at;
                  return (
                    <li
                      key={String(payment.id ?? index)}
                      className="flex items-center gap-3 rounded-xl border border-border-subtle bg-surface px-3 py-2.5"
                    >
                      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-surface-subtle text-ink-secondary">
                        <Wallet className="h-4 w-4" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[14px] font-medium">
                          {titleCase(String(payment.payment_mode ?? "other"))}
                        </span>
                        <span className="block truncate text-xs text-ink-muted">
                          {titleCase(String(payment.status ?? ""))}
                          {payment.utr_reference
                            ? ` · UTR ${String(payment.utr_reference)}`
                            : ""}
                          {when ? ` · ${formatDateTime(String(when))}` : ""}
                        </span>
                      </span>
                      <MoneyAmount
                        paise={Number(payment.amount_paise)}
                        size="sm"
                        tone={inflow ? "positive" : "due"}
                      />
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
          {error ? (
            <p className="rounded-xl bg-danger-50 px-3 py-2 text-[13px] text-danger-700">{error}</p>
          ) : null}
        </div>
      )}

      <OrderEditSheet order={row} open={orderEditOpen} onOpenChange={setOrderEditOpen} />

      <AdaptiveSheet
        open={paymentOpen}
        onOpenChange={setPaymentOpen}
        title="Log Payment"
        footer={
          <Button className="w-full" size="lg" loading={busy} onClick={() => void pay()}>
            Save Payment
          </Button>
        }
      >
        <div className="space-y-3">
          <MoneyInput
            label="Amount received"
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
            autoFocus
          />
          <Select label="Mode" value={mode} onChange={(event) => setMode(event.target.value)}>
            <option value="cash">Cash</option>
            <option value="upi">UPI</option>
            <option value="bank_transfer">Bank transfer</option>
            <option value="card">Card</option>
            <option value="other">Other</option>
          </Select>
        </div>
      </AdaptiveSheet>
    </AdaptiveSheet>
  );
}

function useOrderQuery(orderId: string | null) {
  const { merchantId } = useWorkspace();
  return useQuery({
    queryKey: ["order", merchantId, orderId],
    enabled: Boolean(orderId),
    queryFn: async () => {
      const { data, error } = await api.GET("/api/v1/m/{merchant_id}/orders/{order_id}", {
        params: { path: { merchant_id: merchantId, order_id: orderId! } },
      });
      if (error) throw error;
      return data as unknown as Record<string, unknown>;
    },
  });
}

/** Modifiers are stored as jsonb; accept plain strings or {option_label} rows. */
function modifierLabel(value: unknown): string {
  if (!Array.isArray(value)) return "";
  return value
    .map((entry) => {
      if (typeof entry === "string") return entry;
      if (entry && typeof entry === "object") {
        const record = entry as Record<string, unknown>;
        return String(record.option_label ?? record.label ?? record.name ?? "");
      }
      return "";
    })
    .filter(Boolean)
    .join(", ");
}
