import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  ExternalLink,
  MessageCircle,
  Pencil,
  ReceiptText,
  Wallet,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";

import { api, errorMessage } from "../../api/client";
import { useAuth } from "../../auth/AuthProvider";
import { AddressFields } from "../../components/ui/AddressFields";
import { AdaptiveSheet } from "../../components/ui/AdaptiveSheet";
import { Button } from "../../components/ui/Button";
import { ConfirmButton } from "../../components/ui/ConfirmButton";
import { ContactActions } from "../../components/ui/ContactActions";
import { MoneyAmount } from "../../components/ui/MoneyAmount";
import { MoneyInput, Select, TextInput } from "../../components/ui/Field";
import { StatusBadge } from "../../components/ui/StatusBadge";
import {
  addressBody,
  emptyAddress,
  formatAddress,
  type AddressValue,
} from "../../lib/address";
import { formatPaise, rupeesToPaise } from "../../lib/money";
import { hasPermission } from "../../lib/permissions";
import { cn, formatDateTime, titleCase } from "../../lib/utils";
import { copy } from "../../lib/copy";
import { formatBookingLabel } from "../../lib/slots";
import { OrderEditSheet } from "./OrderEditSheet";
import {
  useGstEnabled,
  useItems,
  useShopCapabilities,
  useWorkspace,
  type OrderDetailRow,
} from "./hooks";

/**
 * The full order view: status, timeline, customer note, items, payments and
 * every action. Shared by the Orders page and the Home dashboard so a tap on
 * an order always opens the same thing without losing the current screen.
 */
function statusLabel(status: string): string {
  return (
    (copy.status as Record<string, string>)[status] ??
    titleCase(status.replace(/_/g, " "))
  );
}

export function OrderDetailSheet({
  orderId,
  onOpenChange,
}: {
  orderId: string | null;
  onOpenChange: () => void;
}) {
  const { merchantId } = useWorkspace();
  const { membership } = useAuth();
  const { customerAddress } = useShopCapabilities(merchantId);
  const gstEnabled = useGstEnabled(merchantId);
  const queryClient = useQueryClient();
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [paymentBusy, setPaymentBusy] = useState<string | null>(null);
  const [customerEditing, setCustomerEditing] = useState(false);
  const [customerBaseline, setCustomerBaseline] = useState<{
    name: string;
    phone: string;
    address: AddressValue;
  } | null>(null);
  const [orderEditOpen, setOrderEditOpen] = useState(false);
  const [buyer, setBuyer] = useState({
    name: "",
    phone: "",
    orderNote: "",
    customerInternalNote: "",
  });
  const [address, setAddress] = useState<AddressValue>(emptyAddress());
  const [editingNote, setEditingNote] = useState<"order" | "internal" | null>(null);
  const [noteBaseline, setNoteBaseline] = useState({
    orderNote: "",
    customerInternalNote: "",
  });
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
      customerInternalNote: customer?.notes ?? "",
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
    const pending: Record<string, string> = {};
    for (const item of row.items ?? []) {
      if (item.id && item.is_price_finalized === false) {
        pending[item.id] =
          item.unit_price_paise != null ? String(item.unit_price_paise / 100) : "";
      }
    }
    setFinalPrices(pending);
    setEditingNote(null);
    setCustomerEditing(false);
    setCustomerBaseline(null);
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
  const startNoteEdit = (which: "order" | "internal") => {
    setNoteBaseline({
      orderNote: buyer.orderNote,
      customerInternalNote: buyer.customerInternalNote,
    });
    setEditingNote(which);
    setError("");
  };
  const cancelNoteEdit = () => {
    setBuyer((current) => ({ ...current, ...noteBaseline }));
    setEditingNote(null);
    setError("");
  };
  const { data: catalog } = useItems(merchantId, true, "", 200);
  const mediaByItemId = new Map(
    (catalog?.items ?? []).map((item) => [item.id, item.primary_media_url]),
  );
  const itemIds = new Set((row?.items ?? []).map((item) => item.id).filter(Boolean));
  const looseBookings = (row?.bookings ?? []).filter(
    (booking) => !booking.order_item_id || !itemIds.has(booking.order_item_id),
  );
  const pendingItems = (row?.items ?? []).filter(
    (item) => item.id && item.is_price_finalized === false,
  );
  const canFinalize = pendingItems.every((item) => {
    const value = finalPrices[item.id!] ?? "";
    return value.trim() !== "" && Number.isFinite(Number(value)) && Number(value) >= 0;
  });

  const saveCustomerDetails = async () => {
    if (!orderId) return;
    setBusy(true);
    setError("");
    try {
      const composedAddress = customerAddress ? formatAddress(address) || null : null;
      const { error: apiError } = await api.PATCH(
        "/api/v1/m/{merchant_id}/orders/{order_id}",
        {
          params: { path: { merchant_id: merchantId, order_id: orderId } },
          body: {
            buyer_name: buyer.name.trim() || null,
            buyer_phone: buyer.phone.trim() || null,
            ...(customerAddress ? { buyer_address: composedAddress } : {}),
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
              ...(customerAddress
                ? { address: composedAddress, ...addressBody(address) }
                : {}),
            },
          },
        );
        if (customerError) throw customerError;
      }
      setCustomerEditing(false);
      await queryClient.invalidateQueries();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const startCustomerEdit = () => {
    setCustomerBaseline({ name: buyer.name, phone: buyer.phone, address: { ...address } });
    setCustomerEditing(true);
    setError("");
  };

  const cancelCustomerEdit = () => {
    if (customerBaseline) {
      setBuyer((current) => ({
        ...current,
        name: customerBaseline.name,
        phone: customerBaseline.phone,
      }));
      setAddress(customerBaseline.address);
    }
    setCustomerEditing(false);
    setError("");
  };

  const saveNotes = async () => {
    if (!orderId) return;
    setBusy(true);
    setError("");
    try {
      if (editingNote === "order") {
        const { error: apiError } = await api.PATCH(
          "/api/v1/m/{merchant_id}/orders/{order_id}",
          {
            params: { path: { merchant_id: merchantId, order_id: orderId } },
            body: {
              customer_note: buyer.orderNote.trim() || null,
              // This screen no longer edits the order-level internal note, but
              // the endpoint replaces both fields - keep the existing value.
              internal_note: row?.internal_note ?? null,
            },
          },
        );
        if (apiError) throw apiError;
      } else if (editingNote === "internal") {
        if (!row?.customer) {
          setEditingNote(null);
          return;
        }
        const { error: apiError } = await api.PATCH(
          "/api/v1/m/{merchant_id}/customers/{customer_id}",
          {
            params: { path: { merchant_id: merchantId, customer_id: row.customer.id } },
            body: { notes: buyer.customerInternalNote.trim() || null },
          },
        );
        if (apiError) throw apiError;
      }
      setEditingNote(null);
      await queryClient.invalidateQueries();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const openPayment = () => {
    const balance = Math.max(
      (row?.grand_total_paise ?? 0) - (row?.paid_paise ?? 0),
      0,
    );
    setAmount(balance ? String(balance / 100) : "");
    setMode("cash");
    setPaymentOpen(true);
  };

  const createInvoice = async () => {
    if (!orderId) return;
    setBusy(true);
    setError("");
    try {
      const { error: apiError } = await api.POST(
        "/api/v1/m/{merchant_id}/orders/{order_id}/invoice",
        {
          params: { path: { merchant_id: merchantId, order_id: orderId } },
          body: { is_gst_invoice: gstEnabled },
        },
      );
      if (apiError) throw apiError;
      await queryClient.invalidateQueries();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const khataAvailable = Math.max(
    (row?.grand_total_paise ?? 0) -
      (row?.paid_paise ?? 0) -
      (row?.billed_to_khata_paise ?? 0),
    0,
  );

  const billToKhata = async () => {
    if (!orderId) return;
    setBusy(true);
    setError("");
    try {
      const { error: apiError } = await api.POST(
        "/api/v1/m/{merchant_id}/orders/{order_id}/bill-to-khata",
        {
          params: { path: { merchant_id: merchantId, order_id: orderId } },
          body: { amount_paise: khataAvailable },
        },
      );
      if (apiError) throw apiError;
      await queryClient.invalidateQueries();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const decidePayment = async (
    paymentId: string,
    action: "verify" | "reject" | "void",
  ) => {
    if (!orderId) return;
    setPaymentBusy(`${paymentId}:${action}`);
    setError("");
    try {
      const path = { merchant_id: merchantId, order_id: orderId, payment_id: paymentId };
      const { error: apiError } =
        action === "verify"
          ? await api.POST(
              "/api/v1/m/{merchant_id}/orders/{order_id}/payments/{payment_id}/verify",
              { params: { path }, body: {} },
            )
          : action === "reject"
            ? await api.POST(
                "/api/v1/m/{merchant_id}/orders/{order_id}/payments/{payment_id}/reject",
                { params: { path }, body: { reason: "Could not find this payment" } },
              )
            : await api.POST(
                "/api/v1/m/{merchant_id}/orders/{order_id}/payments/{payment_id}/void",
                { params: { path } },
              );
      if (apiError) throw apiError;
      await queryClient.invalidateQueries();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setPaymentBusy(null);
    }
  };

  const canProgress =
    membership?.role === "owner" || membership?.role === "manager" || membership?.role === "staff";
  const canEditOrder =
    row != null &&
    !row.invoice_number &&
    !["completed", "canceled", "declined"].includes(row.order_status) &&
    membership != null;
  const canInvoice =
    row != null &&
    !row.invoice_number &&
    !["declined", "canceled"].includes(row.order_status) &&
    membership?.role === "owner";
  const canBillToKhata =
    row != null &&
    Boolean(row.customer) &&
    khataAvailable > 0 &&
    hasPermission(membership, "orders.create_and_progress");
  const canVerifyPayment = hasPermission(membership, "orders.payment.verify");
  const canVoidPayment = hasPermission(membership, "orders.payment.refund_void");

  return (
    <AdaptiveSheet
      open={orderId !== null}
      onOpenChange={(open) => {
        if (!open) onOpenChange();
      }}
      title={row ? `Order ${row.order_number}` : "Order"}
      description={
        row
          ? [
              formatDateTime(row.created_at),
              row.invoice_number ? `Invoice ${row.invoice_number}` : "",
            ]
              .filter(Boolean)
              .join(" · ")
          : undefined
      }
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
              <Button variant="secondary" className="flex-1" onClick={openPayment}>
                Log Payment
              </Button>
            ) : null}
            {row.order_status === "completed" && row.payment_status !== "paid" ? (
              <Button variant="secondary" className="flex-1" onClick={openPayment}>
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

          {/* Exactly two notes: one scoped to this order, one carried by the
              customer across every order. Both stay visible when empty, each
              with its own edit / cancel / done controls. */}
          <div className="space-y-2">
            <NoteSection
              tone="customer"
              label="Order Note"
              hint="this order only"
              value={buyer.orderNote}
              editing={editingNote === "order"}
              busy={busy}
              placeholder="What the customer asked for this order"
              empty="No note from the customer on this order."
              onChange={(value) => setBuyer((current) => ({ ...current, orderNote: value }))}
              onEdit={() => startNoteEdit("order")}
              onCancel={cancelNoteEdit}
              onDone={() => void saveNotes()}
            />
            <NoteSection
              tone="internal"
              label="Customer Internal"
              hint="all orders · team only"
              value={buyer.customerInternalNote}
              editing={editingNote === "internal"}
              busy={busy}
              canEdit={Boolean(row.customer)}
              placeholder="Preferences, follow-up, anything the team should know"
              empty={
                row.customer
                  ? "No internal note for this customer."
                  : "Link a customer to keep a team-wide note."
              }
              onChange={(value) =>
                setBuyer((current) => ({ ...current, customerInternalNote: value }))
              }
              onEdit={() => startNoteEdit("internal")}
              onCancel={cancelNoteEdit}
              onDone={() => void saveNotes()}
            />
          </div>
          {row.public_token || canEditOrder ? (
            <div className="flex gap-2">
              {row.public_token ? (
                <a
                  href={`https://wa.me/?text=${encodeURIComponent(
                    `Order ${row.order_number} at ${membership?.display_name ?? "our shop"}: ${window.location.origin}/o/${row.public_token}`,
                  )}`}
                  target="_blank"
                  rel="noreferrer"
                  className="flex min-h-14 flex-1 flex-col items-center justify-center gap-1 rounded-xl bg-whatsapp-600 px-1 py-2 text-center text-[11px] font-medium leading-tight text-white"
                >
                  <MessageCircle className="h-4 w-4" /> Share Order Tracking
                </a>
              ) : null}
              {row.public_token ? (
                <Button
                  variant="secondary"
                  className="h-auto min-h-14 flex-1 flex-col gap-1 px-1 py-2 text-[11px] leading-tight"
                  leading={<ExternalLink className="h-4 w-4" />}
                  onClick={() =>
                    window.open(
                      `${window.location.origin}/o/${row.public_token}`,
                      "_blank",
                      "noopener,noreferrer",
                    )
                  }
                >
                  Open Tracking
                </Button>
              ) : null}
              {canEditOrder ? (
                <Button
                  variant="secondary"
                  className="h-auto min-h-14 flex-1 flex-col gap-1 px-1 py-2 text-[11px] leading-tight"
                  leading={<Pencil className="h-4 w-4" />}
                  onClick={() => setOrderEditOpen(true)}
                >
                  Edit order
                </Button>
              ) : null}
            </div>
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
                    Qty {Number(item.qty)}
                    {/* With a variant, qty counts variants - the item unit
                        would misread as "1 × 2 rotis". */}
                    {item.variant_label ? "" : ` ${String(item.unit_label ?? "")}`} ×{" "}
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
                  {(row.bookings ?? [])
                    .filter(
                      (booking) =>
                        booking.order_item_id && booking.order_item_id === item.id,
                    )
                    .map((booking, bookingIndex) => (
                      <p
                        key={bookingIndex}
                        className="text-[12px] font-medium text-brand-700"
                      >
                        {formatBookingLabel(booking) ??
                          String(
                            booking.preferred_label ??
                              booking.schedule_label ??
                              "Requested slot",
                          )}
                        {booking.booking_status
                          ? ` · ${statusLabel(String(booking.booking_status))}`
                          : ""}
                      </p>
                    ))}
                  </div>
                </div>
                {item.line_total_paise != null ? (
                  <MoneyAmount paise={Number(item.line_total_paise)} size="sm" />
                ) : null}
              </div>
            ))}
          </div>
          {looseBookings.length ? (
            <div className="rounded-xl border border-border-subtle p-3 text-[13px]">
              <p className="mb-1 font-medium text-ink-secondary">Booking</p>
              {looseBookings.map((booking, index) => (
                <p key={index} className="text-ink-secondary">
                  {booking.starts_at
                    ? formatDateTime(String(booking.starts_at))
                    : String(
                        booking.preferred_label ?? booking.schedule_label ?? "Requested slot",
                      )}
                  {booking.booking_status
                    ? ` · ${statusLabel(String(booking.booking_status))}`
                    : ""}
                </p>
              ))}
            </div>
          ) : null}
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
          {canInvoice || canBillToKhata ? (
            <div className="flex flex-wrap gap-2">
              {canInvoice ? (
                <Button
                  variant="secondary"
                  className="flex-1"
                  loading={busy}
                  leading={<ReceiptText className="h-4 w-4" />}
                  onClick={() => void createInvoice()}
                >
                  Create invoice
                </Button>
              ) : null}
              {canBillToKhata ? (
                <Button
                  variant="secondary"
                  className="flex-1"
                  loading={busy}
                  leading={<Wallet className="h-4 w-4" />}
                  onClick={() => void billToKhata()}
                >
                  Give {formatPaise(khataAvailable)} on credit
                </Button>
              ) : null}
            </div>
          ) : null}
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
          <section
            aria-label="Customer details"
            className="rounded-xl border border-border-subtle bg-surface-subtle px-3 py-2"
          >
            <div className="flex items-center justify-between gap-2">
              <p className="min-w-0 truncate text-[11px] font-semibold tracking-wide text-ink-secondary">
                Customer Details
              </p>
              {customerEditing ? (
                <div className="flex items-center gap-1">
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="Cancel editing customer details"
                    className="h-7 w-7 min-h-7 min-w-7 rounded-full"
                    onClick={cancelCustomerEdit}
                  >
                    <X className="h-4 w-4" />
                  </Button>
                  <Button
                    size="icon"
                    aria-label="Done editing customer details"
                    loading={busy}
                    className="h-7 w-7 min-h-7 min-w-7 rounded-full"
                    onClick={() => void saveCustomerDetails()}
                  >
                    <Check className="h-4 w-4" />
                  </Button>
                </div>
              ) : (
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Edit customer details"
                  className="h-7 w-7 min-h-7 min-w-7 rounded-full"
                  onClick={startCustomerEdit}
                >
                  <Pencil className="h-3.5 w-3.5" />
                </Button>
              )}
            </div>
            {customerEditing ? (
              <div className="mt-2 space-y-2">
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
                {customerAddress ? (
                  <AddressFields value={address} onChange={setAddress} compact />
                ) : null}
              </div>
            ) : (
              <div className="mt-0.5 space-y-0.5 text-[13px] leading-snug">
                <p className="truncate font-medium">{buyer.name || "No name"}</p>
                {buyer.phone ? <p className="text-ink-secondary">{buyer.phone}</p> : null}
                {customerAddress || row.buyer_address ? (
                  <p className="line-clamp-2 text-ink-secondary">
                    {(customerAddress ? formatAddress(address) : "") ||
                      row.buyer_address ||
                      "No address"}
                  </p>
                ) : null}
                {row.customer ? (
                  <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <Link
                      to={`/app/customers?customer=${row.customer.id}`}
                      className="text-brand-600 underline"
                    >
                      View customer
                    </Link>
                    {Number(row.customer.balance_paise ?? 0) !== 0 ? (
                      <span className="text-ink-muted">
                        Khata {formatPaise(Number(row.customer.balance_paise))}
                      </span>
                    ) : null}
                  </p>
                ) : null}
              </div>
            )}
          </section>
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
                      <span className="flex shrink-0 flex-col items-end gap-1">
                        <MoneyAmount
                          paise={Number(payment.amount_paise)}
                          size="sm"
                          tone={inflow ? "positive" : "due"}
                        />
                        {String(payment.status) === "claimed" && canVerifyPayment ? (
                          <span className="flex gap-1">
                            <button
                              type="button"
                              className="rounded-full border border-border-strong px-2 py-0.5 text-[11px] font-medium text-ink-secondary disabled:opacity-50"
                              disabled={paymentBusy !== null}
                              onClick={() =>
                                void decidePayment(String(payment.id), "reject")
                              }
                            >
                              Reject
                            </button>
                            <button
                              type="button"
                              className="rounded-full bg-brand-600 px-2 py-0.5 text-[11px] font-medium text-white disabled:opacity-50"
                              disabled={paymentBusy !== null}
                              onClick={() =>
                                void decidePayment(String(payment.id), "verify")
                              }
                            >
                              Verify
                            </button>
                          </span>
                        ) : String(payment.status) === "verified" && canVoidPayment ? (
                          <ConfirmButton
                            variant="danger"
                            className="h-7 min-h-7 px-2 text-[11px]"
                            confirmLabel="Tap to void"
                            onConfirm={() =>
                              void decidePayment(String(payment.id), "void")
                            }
                          >
                            Void
                          </ConfirmButton>
                        ) : null}
                      </span>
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

const noteTones = {
  customer: {
    box: "border-attention-200 bg-attention-50 text-attention-700",
    field: "border-attention-200 focus:border-attention-700 focus:ring-attention-200",
  },
  internal: {
    box: "border-brand-200 bg-brand-50 text-brand-700",
    field: "border-brand-200 focus:border-brand-600 focus:ring-brand-200",
  },
} as const;

/**
 * One note, always visible even when empty. Read-only by default with a
 * pencil; editing swaps in a field with cancel / done arrows of its own.
 */
function NoteSection({
  tone,
  label,
  hint,
  value,
  editing,
  busy,
  canEdit = true,
  placeholder,
  empty,
  onChange,
  onEdit,
  onCancel,
  onDone,
}: {
  tone: keyof typeof noteTones;
  label: string;
  hint: string;
  value: string;
  editing: boolean;
  busy: boolean;
  canEdit?: boolean;
  placeholder: string;
  empty: string;
  onChange: (value: string) => void;
  onEdit: () => void;
  onCancel: () => void;
  onDone: () => void;
}) {
  const palette = noteTones[tone];
  const trimmed = value.trim();
  return (
    <section aria-label={label} className={cn("rounded-xl border px-3 py-2", palette.box)}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-baseline gap-1.5">
          <p className="shrink-0 text-[11px] font-semibold tracking-wide opacity-80">{label}</p>
          <p className="truncate text-[11px] opacity-55">{hint}</p>
        </div>
        {editing ? (
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="icon"
              aria-label={`Cancel editing ${label}`}
              className="h-7 w-7 min-h-7 min-w-7 rounded-full text-current"
              onClick={onCancel}
            >
              <X className="h-4 w-4" />
            </Button>
            <Button
              size="icon"
              aria-label={`Done editing ${label}`}
              loading={busy}
              className="h-7 w-7 min-h-7 min-w-7 rounded-full"
              onClick={onDone}
            >
              <Check className="h-4 w-4" />
            </Button>
          </div>
        ) : canEdit ? (
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Edit ${label}`}
            className="h-7 w-7 min-h-7 min-w-7 rounded-full text-current"
            onClick={onEdit}
          >
            <Pencil className="h-3.5 w-3.5" />
          </Button>
        ) : null}
      </div>
      {editing ? (
        <textarea
          autoFocus
          rows={2}
          value={value}
          placeholder={placeholder}
          onChange={(event) => onChange(event.target.value)}
          className={cn(
            "mt-1 w-full resize-y rounded-lg border bg-surface px-2 py-1.5 text-[13px] text-ink-primary outline-none focus:ring-2",
            palette.field,
          )}
        />
      ) : trimmed ? (
        <p
          title={trimmed}
          className="line-clamp-4 whitespace-pre-wrap break-words text-[13px] leading-snug"
        >
          {trimmed}
        </p>
      ) : (
        <p className="text-[13px] italic leading-snug opacity-60">{empty}</p>
      )}
    </section>
  );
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
