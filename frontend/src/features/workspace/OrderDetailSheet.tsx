import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  ChevronRight,
  ExternalLink,
  MessageSquare,
  Pencil,
  ReceiptText,
  Share2,
  UserRound,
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
import { rupeesToPaise } from "../../lib/money";
import { useShare } from "../../lib/useShare";
import { formatDateTime, titleCase } from "../../lib/utils";
import { OrderEditSheet } from "./OrderEditSheet";
import { useWorkspace, type OrderDetailRow } from "./hooks";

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
  const { shared: linkShared, share: shareTracking } = useShare();
  const [amount, setAmount] = useState("");
  const [mode, setMode] = useState("cash");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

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
    setEditOpen(true);
    setOrderEditOpen(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderId, orderDataId]);

  const runAction = async (action: "confirm" | "decline" | "start" | "complete" | "cancel") => {
    if (!orderId) return;
    setBusy(true);
    setError("");
    try {
      const { error: apiError } = await api.POST(
        "/api/v1/m/{merchant_id}/orders/{order_id}/actions/{action}",
        {
          params: { path: { merchant_id: merchantId, order_id: orderId, action } },
          body: { reason: null },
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
                  onClick={() => void runAction("decline")}
                >
                  Decline
                </Button>
                <Button
                  className="flex-1"
                  loading={busy}
                  onClick={() => void runAction("confirm")}
                >
                  Confirm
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
            <span className="rounded-full bg-surface-subtle px-2 py-0.5">
              {row.source === "storefront" ? "Storefront order" : "Counter bill"}
            </span>
            {row.invoice_number ? (
              <span className="rounded-full bg-surface-subtle px-2 py-0.5">
                Invoice {row.invoice_number}
              </span>
            ) : null}
          </div>
          {row.customer_note ? (
            <div className="rounded-xl border border-attention-200 bg-attention-50 p-3">
              <p className="flex items-center gap-1.5 text-[13px] font-semibold text-attention-700">
                <MessageSquare className="h-4 w-4" /> Customer note
              </p>
              <p className="mt-1 whitespace-pre-wrap text-[15px] text-ink-primary">
                {row.customer_note}
              </p>
            </div>
          ) : null}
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
              <Button
                variant="secondary"
                className="flex-1"
                leading={linkShared ? <Check className="h-4 w-4" /> : <Share2 className="h-4 w-4" />}
                onClick={() =>
                  void shareTracking({
                    title: `Order ${row.order_number}`,
                    url: `${window.location.origin}/o/${row.public_token}`,
                  })
                }
              >
                {linkShared ? "Link copied!" : "Share tracking link"}
              </Button>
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
                    <MoneyAmount
                      paise={Number(item.unit_price_paise)}
                      size="sm"
                      tone="muted"
                    />
                  </p>
                  {item.customer_note ? (
                    <p className="text-xs text-attention-700">
                      Note: {String(item.customer_note)}
                    </p>
                  ) : null}
                </div>
                <MoneyAmount paise={Number(item.line_total_paise)} size="sm" />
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
                <TextArea
                  label="Order note (from customer)"
                  placeholder="What the customer asked for this order"
                  value={buyer.orderNote}
                  onChange={(event) =>
                    setBuyer((current) => ({ ...current, orderNote: event.target.value }))
                  }
                />
                {row.customer ? (
                  <TextArea
                    label="Customer note"
                    hint="saved on the customer"
                    placeholder="Regular customer, prefers evening delivery"
                    value={customerNote}
                    onChange={(event) => setCustomerNote(event.target.value)}
                  />
                ) : null}
                <TextArea
                  label="Internal note"
                  hint="only your team"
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
                  Save customer details
                </Button>
              </div>
            ) : null}
          </div>
          <div>
            <p className="mb-1 text-[13px] font-medium text-ink-secondary">Payments</p>
            {(row.payments ?? []).length === 0 ? (
              <p className="text-[13px] text-ink-muted">No payments yet.</p>
            ) : (
              <ul className="space-y-1">
                {(row.payments ?? []).map((payment, index) => (
                  <li
                    key={String(payment.id ?? index)}
                    className="flex items-center justify-between rounded-lg bg-surface-subtle px-3 py-1.5 text-[13px]"
                  >
                    <span className="capitalize">
                      {titleCase(String(payment.payment_mode ?? ""))} ·{" "}
                      {String(payment.status)}
                    </span>
                    <MoneyAmount paise={Number(payment.amount_paise)} size="sm" />
                  </li>
                ))}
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
