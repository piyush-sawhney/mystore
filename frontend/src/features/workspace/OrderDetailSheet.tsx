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
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";

import { api, errorMessage } from "../../api/client";
import { useAuth } from "../../auth/AuthProvider";
import { AdaptiveSheet } from "../../components/ui/AdaptiveSheet";
import { Button } from "../../components/ui/Button";
import { ConfirmButton } from "../../components/ui/ConfirmButton";
import { ContactActions } from "../../components/ui/ContactActions";
import { MoneyAmount } from "../../components/ui/MoneyAmount";
import { DateInput, MoneyInput, Select, TextInput } from "../../components/ui/Field";
import { StatusBadge } from "../../components/ui/StatusBadge";
import { SwitchRow } from "../../components/ui/Switches";
import { UndoToast, type UndoToastState } from "../../components/ui/UndoToast";
import {
  emptyAddress,
  formatAddress,
  type AddressValue,
} from "../../lib/address";
import { waShareLink } from "../../lib/customerLinks";
import { formatPaise, rupeesToPaise } from "../../lib/money";
import { hasPermission } from "../../lib/permissions";
import { cn, formatDate, formatDateTime, formatDmy, titleCase } from "../../lib/utils";
import { copy } from "../../lib/copy";
import { formatBookingLabel } from "../../lib/slots";
import {
  MoneyEntrySheet,
  PAYMENT_MODES,
  todayLocalDate,
} from "./money/MoneyEntrySheet";
import { useMoneyCategories } from "./money/queries";
import type { LinkedCustomer, LinkedOrder } from "./money/types";
import { OrderEditSheet } from "./OrderEditSheet";
import { PaymentDetailSheet } from "./PaymentDetailSheet";
import { paymentDecisionWaLink } from "./paymentNotify";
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

type StatusConfirmAction = "accept" | "cancel" | "restore";

export function OrderDetailSheet({
  orderId,
  onOpenChange,
  initialPaymentId,
}: {
  orderId: string | null;
  onOpenChange: () => void;
  initialPaymentId?: string | null;
}) {
  const { merchantId } = useWorkspace();
  const { membership } = useAuth();
  const { customerAddress, customerGst } = useShopCapabilities(merchantId);
  const gstEnabled = useGstEnabled(merchantId);
  const queryClient = useQueryClient();
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [paymentDetailId, setPaymentDetailId] = useState<string | null>(null);
  const initialPaymentHandled = useRef<string | null>(null);
  const [completeOpen, setCompleteOpen] = useState(false);
  const [createInvoiceOnComplete, setCreateInvoiceOnComplete] = useState(false);
  const [statusConfirm, setStatusConfirm] = useState<StatusConfirmAction | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [undoToast, setUndoToast] = useState<UndoToastState | null>(null);
  const [paymentBusy, setPaymentBusy] = useState<string | null>(null);
  const [voidingPaymentId, setVoidingPaymentId] = useState<string | null>(null);
  const [voidReason, setVoidReason] = useState("");
  const [orderEditOpen, setOrderEditOpen] = useState(false);
  const [expenseOpen, setExpenseOpen] = useState(false);
  const canViewExpenses =
    hasPermission(membership, "money.ledger.read_operating") ||
    hasPermission(membership, "money.non_operating.manage");
  const expenseCategories = useMoneyCategories(merchantId, canViewExpenses);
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
  const [paymentDate, setPaymentDate] = useState(todayLocalDate());
  const [paymentReference, setPaymentReference] = useState("");
  const [paymentNote, setPaymentNote] = useState("");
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
    setOrderEditOpen(false);
    setExpenseOpen(false);
    setCompleteOpen(false);
    setCreateInvoiceOnComplete(false);
    setPaymentDetailId(null);
    setStatusConfirm(null);
    setCancelReason("");
    setUndoToast(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderId, orderDataId]);

  useEffect(() => {
    if (!initialPaymentId) {
      initialPaymentHandled.current = null;
      return;
    }
    const current = order as unknown as OrderDetailRow | null;
    if (!current) return;
    const token = `${orderId ?? ""}:${initialPaymentId}`;
    if (initialPaymentHandled.current === token) return;
    if (
      (current.payments ?? []).some(
        (payment) => String(payment.id) === initialPaymentId,
      )
    ) {
      initialPaymentHandled.current = token;
      setPaymentDetailId(initialPaymentId);
    }
  }, [initialPaymentId, order, orderId]);

  const runAction = async (
    action: "accept" | "complete" | "cancel" | "restore",
    reason?: string,
    options?: { createInvoice?: boolean },
  ): Promise<boolean> => {
    if (!orderId) return false;
    const current = order as unknown as OrderDetailRow | null;
    const wasRequested = current?.order_status === "requested";
    const shouldNotify =
      action === "accept" ||
      action === "complete" ||
      (action === "cancel" && wasRequested);
    // Open the window inside the click gesture so WhatsApp is not popup-blocked.
    const waWindow = shouldNotify ? window.open("", "_blank") : null;
    setBusy(true);
    setError("");
    try {
      const pending = (current?.items ?? []).filter(
        (item) => item.id && item.is_price_finalized === false,
      );
      const { data: actionData, error: apiError } = await api.POST(
        "/api/v1/m/{merchant_id}/orders/{order_id}/actions/{action}",
        {
          params: { path: { merchant_id: merchantId, order_id: orderId, action } },
          body: {
            reason: reason ?? null,
            finalized_item_prices:
              action === "accept"
                ? pending.map((item) => ({
                    order_item_id: item.id!,
                    unit_price_paise: rupeesToPaise(finalPrices[item.id!] ?? ""),
                  }))
                : [],
          },
        },
      );
      if (apiError) throw apiError;
      let invoiceFailure = "";
      if (
        action === "complete" &&
        options?.createInvoice &&
        current &&
        !current.invoice_number
      ) {
        // Completion has already committed. A missing GST profile or invoice
        // permission must not undo the handover; surface it and let the
        // merchant retry from the completed order instead.
        const { error: invoiceError } = await api.POST(
          "/api/v1/m/{merchant_id}/orders/{order_id}/invoice",
          {
            params: { path: { merchant_id: merchantId, order_id: orderId } },
            body: { is_gst_invoice: gstEnabled },
          },
        );
        if (invoiceError) invoiceFailure = errorMessage(invoiceError);
      }
      if (shouldNotify) {
        const tracking = current?.public_token
          ? `${window.location.origin}/o/${current.public_token}`
          : "";
        const shop = membership?.display_name ?? "the shop";
        const total = current?.grand_total_paise
          ? ` Total: ${formatPaise(current.grand_total_paise)}.`
          : "";
        const text =
          action === "accept"
            ? `Hello ${current?.buyer_name ?? "there"}, your order ${current?.order_number} at ${shop} has been accepted.${total}${tracking ? ` Track: ${tracking}` : ""}`
            : action === "complete"
              ? `Hello ${current?.buyer_name ?? "there"}, your order ${current?.order_number} at ${shop} is completed.${tracking ? ` Track: ${tracking}` : ""}`
              : `Hello ${current?.buyer_name ?? "there"}, sorry - order ${current?.order_number} at ${shop} could not be accepted.${reason ? ` Reason: ${reason}` : ""}`;
        const digits = (current?.buyer_phone ?? "").replace(/\D/g, "");
        const waUrl = `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
        if (waWindow) waWindow.location.href = waUrl;
        else window.open(waUrl, "_blank", "noopener,noreferrer");
      }
      await queryClient.invalidateQueries();
      if (invoiceFailure) {
        setError(
          `Order marked completed, but the invoice could not be created: ${invoiceFailure}`,
        );
      }
      if (action === "cancel") {
        const cancelled = actionData as unknown as OrderDetailRow | null;
        const canUndo =
          cancelled?.order_status === "cancelled" &&
          !cancelled.invoice_number &&
          !cancelled.credit_note_number;
        setUndoToast(
          canUndo
            ? {
                message: "Order cancelled",
                onUndo: () => {
                  void runAction("restore");
                },
              }
            : null,
        );
      } else if (action === "restore") {
        setUndoToast({ message: "Order restored" });
      } else {
        setUndoToast(null);
      }
      return true;
    } catch (err) {
      waWindow?.close();
      setError(errorMessage(err));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const completeOrder = async () => {
    const ok = await runAction("complete", undefined, {
      createInvoice: createInvoiceOnComplete,
    });
    if (ok) setCompleteOpen(false);
  };

  const confirmStatusAction = async () => {
    if (!statusConfirm) return;
    const action = statusConfirm;
    const ok = await runAction(
      action,
      action === "cancel" ? cancelReason.trim() || undefined : undefined,
    );
    if (ok) {
      setStatusConfirm(null);
      setCancelReason("");
    }
  };

  const openStatusConfirm = (action: StatusConfirmAction) => {
    setError("");
    setCancelReason("");
    setStatusConfirm(action);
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
            occurred_at: paymentDate
              ? new Date(`${paymentDate}T12:00:00`).toISOString()
              : null,
            utr_reference: paymentReference.trim() || null,
            note: paymentNote.trim() || null,
          },
        },
      );
      if (apiError) throw apiError;
      setPaymentOpen(false);
      setAmount("");
      setPaymentReference("");
      setPaymentNote("");
      await queryClient.invalidateQueries();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const row = order as unknown as OrderDetailRow | null;
  const paymentRequestCount = (row?.payments ?? []).filter(
    (payment) => String(payment.status) === "claimed",
  ).length;
  const detailPayment =
    (row?.payments ?? []).find(
      (payment) => String(payment.id) === paymentDetailId,
    ) ?? null;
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

  const saveNotes = async () => {
    if (!orderId) return;
    setBusy(true);
    setError("");
    try {
      if (editingNote === "internal") {
        // Customer Note (internal): carried by the customer across orders.
        const customerId = row?.customer?.id;
        if (!customerId) throw new Error("Link a customer first.");
        const { error: apiError } = await api.PATCH(
          "/api/v1/m/{merchant_id}/customers/{customer_id}",
          {
            params: { path: { merchant_id: merchantId, customer_id: customerId } },
            body: { notes: buyer.customerInternalNote.trim() || null },
          },
        );
        if (apiError) throw apiError;
      } else {
        // Order Note: scoped to this order only.
        const { error: apiError } = await api.PATCH(
          "/api/v1/m/{merchant_id}/orders/{order_id}",
          {
            params: { path: { merchant_id: merchantId, order_id: orderId } },
            body: { customer_note: buyer.orderNote.trim() || null },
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
    setPaymentDate(todayLocalDate());
    setPaymentReference("");
    setPaymentNote("");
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

  const createCreditNote = async () => {
    if (!orderId) return;
    setBusy(true);
    setError("");
    try {
      const { error: apiError } = await api.POST(
        "/api/v1/m/{merchant_id}/orders/{order_id}/invoice/credit-note",
        { params: { path: { merchant_id: merchantId, order_id: orderId } } },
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
  ): Promise<boolean> => {
    if (!orderId) return false;
    const current = order as unknown as OrderDetailRow | null;
    const payment = (current?.payments ?? []).find(
      (entry) => String(entry.id) === paymentId,
    );
    const notify = action === "verify" || action === "reject";
    const waWindow = notify ? window.open("", "_blank") : null;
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
                { params: { path }, body: { reason: voidReason.trim() } },
              );
      if (apiError) throw apiError;
      if (notify) {
        const url = paymentDecisionWaLink({
          decision: action === "verify" ? "received" : "not_received",
          buyerName: current?.buyer_name ?? null,
          buyerPhone: current?.buyer_phone ?? null,
          amountPaise: Number(payment?.amount_paise ?? 0),
          orderNumber: current?.order_number ?? null,
          balanceDuePaise: Number(
            current?.balance_due_paise ??
              Math.max(
                (current?.grand_total_paise ?? 0) - (current?.paid_paise ?? 0),
                0,
              ),
          ),
          shopName: membership?.display_name ?? null,
        });
        if (waWindow) waWindow.location.href = url;
        else window.open(url, "_blank", "noopener,noreferrer");
      }
      if (action === "void") {
        setVoidingPaymentId(null);
        setVoidReason("");
      }
      await queryClient.invalidateQueries();
      return true;
    } catch (err) {
      waWindow?.close();
      setError(errorMessage(err));
      return false;
    } finally {
      setPaymentBusy(null);
    }
  };

  const canProgress =
    membership?.role === "owner" || membership?.role === "manager" || membership?.role === "staff";
  const canEditOrder =
    row != null &&
    !row.invoice_number &&
    (row.order_status === "requested" || row.order_status === "accepted") &&
    membership != null;
  const canInvoice =
    row != null &&
    !row.invoice_number &&
    (row.order_status === "accepted" || row.order_status === "completed") &&
    hasPermission(membership, "orders.invoice.finalize");
  const canCreditInvoice =
    row != null &&
    Boolean(row.invoice_number) &&
    !row.credit_note_number &&
    hasPermission(membership, "orders.invoice.finalize");
  const canCancelOrder = hasPermission(membership, "orders.cancel_accepted");
  const canRestoreOrder =
    row != null &&
    row.order_status === "cancelled" &&
    Boolean(row.cancelled_from_status) &&
    !row.invoice_number &&
    !row.credit_note_number &&
    canCancelOrder;
  const canVerifyPayment = hasPermission(membership, "orders.payment.verify");
  const canVoidPayment = hasPermission(membership, "orders.payment.refund_void");
  const balanceDuePaise = row
    ? (row.balance_due_paise ??
      Math.max(row.grand_total_paise - row.paid_paise, 0))
    : 0;
  const orderCancelled = row?.order_status === "cancelled";
  const confirmNextStatus =
    statusConfirm === "accept"
      ? "accepted"
      : statusConfirm === "cancel"
        ? "cancelled"
        : statusConfirm === "restore"
          ? (row?.cancelled_from_status ?? null)
          : null;
  const confirmTitle =
    statusConfirm === "accept"
      ? "Accept this order?"
      : statusConfirm === "cancel"
        ? "Cancel this order?"
        : statusConfirm === "restore"
          ? "Restore this order?"
          : "";
  const confirmButtonLabel =
    statusConfirm === "accept"
      ? "Confirm accept"
      : statusConfirm === "cancel"
        ? "Confirm cancellation"
        : "Confirm restore";
  const restoreTarget =
    row?.cancelled_from_status === "requested" ? "Requested" : "Accepted";
  const linkedEntries = row?.expenses ?? [];
  const linkedOutTotal = linkedEntries
    .filter((entry) => entry.entry_type !== "other_income")
    .reduce((sum, entry) => sum + Number(entry.amount_paise ?? 0), 0);
  const linkedInTotal = linkedEntries
    .filter((entry) => entry.entry_type === "other_income")
    .reduce((sum, entry) => sum + Number(entry.amount_paise ?? 0), 0);
  const initialExpenseOrder: LinkedOrder | null = row
    ? {
        id: row.id,
        order_number: row.order_number,
        buyer_name: row.buyer_name,
        order_status: row.order_status,
        grand_total_paise: row.grand_total_paise,
        customer_id: row.customer?.id ?? null,
      }
    : null;
  const initialExpenseCustomer: LinkedCustomer | null = row?.customer
    ? { id: row.customer.id, name: row.customer.name, phone: row.customer.phone }
    : null;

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
              row.credit_note_number ? `Credited ${row.credit_note_number}` : "",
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
                {canCancelOrder ? (
                  <Button
                    variant="secondary"
                    className="flex-1"
                    loading={busy}
                    onClick={() => openStatusConfirm("cancel")}
                  >
                    Cancel
                  </Button>
                ) : null}
                <Button
                  className="flex-1"
                  loading={busy}
                  disabled={!canFinalize}
                  onClick={() => openStatusConfirm("accept")}
                >
                  {pendingItems.length ? "Accept & finalize" : "Accept"}
                </Button>
              </>
            ) : null}
            {row.order_status === "accepted" ? (
              <>
                <Button variant="secondary" className="flex-1" onClick={openPayment}>
                  Log Payment
                </Button>
                {canProgress ? (
                  <Button
                    className="flex-1"
                    loading={busy}
                    onClick={() => {
                      setError("");
                      setCreateInvoiceOnComplete(false);
                      setCompleteOpen(true);
                    }}
                  >
                    Mark completed
                  </Button>
                ) : null}
              </>
            ) : null}
            {row.order_status === "completed" && balanceDuePaise > 0 ? (
              <Button variant="secondary" className="flex-1" onClick={openPayment}>
                Log Payment
              </Button>
            ) : null}
            {row.order_status === "accepted" && canProgress && canCancelOrder ? (
              <Button
                variant="danger"
                className="flex-1"
                loading={busy}
                onClick={() => openStatusConfirm("cancel")}
              >
                Cancel
              </Button>
            ) : null}
            {row.order_status === "cancelled" && canRestoreOrder ? (
              <Button
                variant="secondary"
                className="flex-1"
                loading={busy}
                onClick={() => openStatusConfirm("restore")}
              >
                Restore order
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
          <div className="flex flex-wrap items-center gap-1.5">
            <StatusBadge status={row.order_status} />
            <StatusBadge status={row.payment_status} />
            {paymentRequestCount > 0 ? (
              <button
                type="button"
                aria-label="Open payment request"
                onClick={() => {
                  const firstClaim = (row.payments ?? []).find(
                    (payment) => String(payment.status) === "claimed",
                  );
                  if (firstClaim) setPaymentDetailId(String(firstClaim.id));
                }}
                className="spatial-badge inline-flex items-center rounded-full border border-attention-200 bg-attention-50 px-2.5 py-0.5 leading-tight text-attention-700 outline-none focus-visible:ring-2 focus-visible:ring-brand-200"
              >
                Payment Request
              </button>
            ) : null}
          </div>
          {row.order_status === "cancelled" &&
          (row.invoice_number || row.credit_note_number) ? (
            <p className="spatial-banner rounded-xl border border-border-subtle bg-surface-subtle px-3 py-2 text-[13px] text-ink-secondary">
              This order's invoice was credited, so it cannot be restored. Create a new
              order for the customer.
            </p>
          ) : null}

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
              label="Customer Note (internal)"
              hint="all orders"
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
                  href={waShareLink(
                    `Order ${row.order_number} at ${membership?.display_name ?? "our shop"}: ${window.location.origin}/o/${row.public_token}`,
                  )}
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
          <div className="spatial-card rounded-xl">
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
                      loading="lazy"
                      decoding="async"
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
                  {item.preferred_date &&
                  !(row.bookings ?? []).some(
                    (booking) =>
                      booking.order_item_id &&
                      booking.order_item_id === item.id &&
                      booking.timing_mode === "date_window",
                  ) ? (
                    <p className="text-[12px] font-medium text-brand-700">
                      Delivery: {String(item.preferred_date)}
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
          {looseBookings.length ? (
            <div className="spatial-card rounded-xl p-3 text-[13px]">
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
            <div className="flex justify-between border-t border-border-strong pt-1 font-semibold">
              <span>
                {orderCancelled
                  ? "Balance"
                  : balanceDuePaise > 0
                    ? "Balance due"
                    : "Balance · Paid in full"}
              </span>
              <MoneyAmount
                paise={balanceDuePaise}
                tone={orderCancelled ? "muted" : balanceDuePaise > 0 ? "due" : "positive"}
              />
            </div>
          </div>
          {canInvoice ? (
            <div className="flex flex-wrap gap-2">
              <Button
                variant="secondary"
                className="flex-1"
                loading={busy}
                leading={<ReceiptText className="h-4 w-4" />}
                onClick={() => void createInvoice()}
              >
                Create invoice
              </Button>
            </div>
          ) : null}
          {canCreditInvoice ? (
            <div className="flex flex-wrap gap-2">
              <ConfirmButton
                variant="secondary"
                className="flex-1"
                loading={busy}
                leading={<ReceiptText className="h-4 w-4" />}
                confirmLabel="Confirm credit note"
                onConfirm={() => void createCreditNote()}
              >
                Credit this invoice
              </ConfirmButton>
            </div>
          ) : row.credit_note_number ? (
            <p className="text-[13px] text-ink-secondary">
              Credited by credit note <strong>{row.credit_note_number}</strong>
              {row.credited_at ? ` · ${formatDateTime(row.credited_at)}` : ""}
            </p>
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
            className="spatial-inset rounded-xl px-3 py-2"
          >
            <div className="flex items-center justify-between gap-2">
              <p className="min-w-0 truncate text-[11px] font-semibold tracking-wide text-ink-secondary">
                Customer Details
              </p>
              {row.customer ? (
                <Link
                  to={`/app/customers/${row.customer.id}`}
                  className="shrink-0 text-[12px] font-medium text-brand-600 underline"
                >
                  View / edit customer
                </Link>
              ) : null}
            </div>
            <div className="mt-0.5 space-y-0.5 text-[13px] leading-snug">
              <p className="truncate font-medium">{buyer.name || "No name"}</p>
              {buyer.phone ? <p className="text-ink-secondary">{buyer.phone}</p> : null}
              {customerGst && (row.buyer_legal_name || row.buyer_company_name || row.buyer_gstin) ? (
                <p className="truncate text-ink-secondary">
                  {row.buyer_legal_name || row.buyer_company_name}
                  {row.buyer_gstin ? ` · GSTIN ${row.buyer_gstin}` : ""}
                </p>
              ) : null}
              {customerAddress || row.buyer_address ? (
                <p className="line-clamp-2 text-ink-secondary">
                  {(customerAddress ? formatAddress(address) : "") ||
                    row.buyer_address ||
                    "No address"}
                </p>
              ) : null}
              {row.customer && Number(row.customer.balance_paise ?? 0) !== 0 ? (
                <p className="text-ink-muted">
                  Credit {formatPaise(Number(row.customer.balance_paise))}
                </p>
              ) : null}
            </div>
          </section>
          <div id="order-payments" className="scroll-mt-24">
            <div className="mb-2 flex items-center justify-between">
              <p className="text-[13px] font-medium text-ink-secondary">Payments</p>
              <span className="text-xs text-ink-muted">
                {(row.payments ?? []).length} recorded
              </span>
            </div>
            {(row.payments ?? []).length === 0 ? (
              <p className="rounded-xl spatial-inset border border-dashed border-border-strong px-3 py-3 text-center text-[13px] text-ink-muted">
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
                      className="spatial-card rounded-xl px-3 py-2.5"
                    >
                      <button
                        type="button"
                        onClick={() => setPaymentDetailId(String(payment.id))}
                        className="flex w-full items-center gap-3 rounded-lg text-left outline-none focus-visible:ring-2 focus-visible:ring-brand-200"
                      >
                        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-surface-subtle text-ink-secondary">
                          <Wallet className="h-4 w-4" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[14px] font-medium">
                            {titleCase(String(payment.payment_mode ?? "other"))}
                          </span>
                          <span className="block truncate text-xs text-ink-muted">
                            {statusLabel(String(payment.status ?? ""))}
                            {payment.utr_reference
                              ? ` · UTR ${String(payment.utr_reference)}`
                              : ""}
                            {when ? ` · ${formatDmy(String(when))}` : ""}
                          </span>
                        </span>
                        <MoneyAmount
                          paise={Number(payment.amount_paise)}
                          size="sm"
                          tone={inflow ? "positive" : "due"}
                        />
                      </button>
                      {String(payment.status) === "claimed" && canVerifyPayment ? (
                        <div className="mt-2 flex justify-end gap-1">
                          <Button
                            variant="danger"
                            className="h-8 min-h-8 min-w-0 rounded-full px-2 text-[12px]"
                            loading={paymentBusy === `${String(payment.id)}:reject`}
                            disabled={paymentBusy !== null}
                            onClick={() =>
                              void decidePayment(String(payment.id), "reject")
                            }
                          >
                            Not received
                          </Button>
                          <Button
                            variant="positive"
                            className="h-8 min-h-8 min-w-0 rounded-full px-2 text-[12px]"
                            loading={paymentBusy === `${String(payment.id)}:verify`}
                            disabled={paymentBusy !== null}
                            onClick={() =>
                              void decidePayment(String(payment.id), "verify")
                            }
                          >
                            Received
                          </Button>
                        </div>
                      ) : String(payment.status) === "verified" && canVoidPayment ? (
                        voidingPaymentId === String(payment.id) ? (
                          <div className="mt-2 ml-auto w-44 space-y-1">
                            <TextInput
                              aria-label="Why are you cancelling this payment?"
                              placeholder="Enter reason for cancelling this payment"
                              value={voidReason}
                              onChange={(event) => setVoidReason(event.target.value)}
                            />
                            <span className="block text-[11px] text-ink-muted">
                              It will stay in your records but will not count as paid.
                            </span>
                            <span className="flex gap-1">
                              <Button
                                variant="danger"
                                className="h-7 min-h-7 flex-1 px-2 text-[11px]"
                                disabled={paymentBusy !== null || !voidReason.trim()}
                                onClick={() =>
                                  void decidePayment(String(payment.id), "void")
                                }
                              >
                                Cancel payment
                              </Button>
                              <Button
                                variant="ghost"
                                className="h-7 min-h-7 px-2 text-[11px]"
                                disabled={paymentBusy !== null}
                                onClick={() => {
                                  setVoidingPaymentId(null);
                                  setVoidReason("");
                                }}
                              >
                                Keep payment
                              </Button>
                            </span>
                          </div>
                        ) : (
                          <div className="mt-2 flex justify-end">
                            <button
                              type="button"
                              className="rounded-full border border-danger-200 px-2 py-0.5 text-[11px] font-medium text-danger-700 disabled:opacity-50"
                              disabled={paymentBusy !== null}
                              onClick={() => {
                                setVoidingPaymentId(String(payment.id));
                                setVoidReason("");
                              }}
                            >
                              Cancel payment
                            </button>
                          </div>
                        )
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
          {canViewExpenses ? (
            <section aria-label="Money entries on this order">
              <div className="mb-2 flex items-center justify-between gap-2">
                <p className="text-[13px] font-medium text-ink-secondary">Money entries</p>
                <button
                  type="button"
                  className="text-[12px] font-medium text-brand-600 underline"
                  onClick={() => setExpenseOpen(true)}
                >
                  Add money out
                </button>
              </div>
              {linkedEntries.length === 0 ? (
                <p className="rounded-xl spatial-inset border border-dashed border-border-strong px-3 py-3 text-center text-[13px] text-ink-muted">
                  No money entries linked yet.
                </p>
              ) : (
                <>
                  <ul className="space-y-2">
                    {linkedEntries.map((entry) => {
                      const isMoneyIn = entry.entry_type === "other_income";
                      return (
                        <li
                          key={entry.id}
                          className="spatial-card flex items-center gap-3 rounded-xl px-3 py-2.5"
                        >
                          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-surface-subtle text-ink-secondary">
                            <ReceiptText className="h-4 w-4" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[14px] font-medium">
                              {entry.category_name ||
                                entry.party_name ||
                                (isMoneyIn ? "Money in" : "Money out")}
                            </span>
                            <span className="block truncate text-xs text-ink-muted">
                              {[
                                isMoneyIn ? "Money in" : "Money out",
                                titleCase(String(entry.payment_mode ?? "other")),
                                entry.occurred_at ? formatDate(entry.occurred_at) : "",
                                entry.note || "",
                              ]
                                .filter(Boolean)
                                .join(" · ")}
                            </span>
                          </span>
                          <MoneyAmount
                            paise={Number(entry.amount_paise ?? 0)}
                            tone={isMoneyIn ? "positive" : "due"}
                            size="sm"
                          />
                        </li>
                      );
                    })}
                  </ul>
                  <div className="mt-1 space-y-0.5 text-right text-[13px] text-ink-secondary">
                    {linkedOutTotal > 0 ? (
                      <p>
                        Money out{" "}
                        <MoneyAmount paise={linkedOutTotal} tone="due" size="sm" />
                      </p>
                    ) : null}
                    {linkedInTotal > 0 ? (
                      <p>
                        Money in{" "}
                        <MoneyAmount paise={linkedInTotal} tone="positive" size="sm" />
                      </p>
                    ) : null}
                  </div>
                </>
              )}
            </section>
          ) : null}
          {error ? (
            <p className="spatial-banner rounded-xl bg-danger-50 border-danger-200 px-3 py-2 text-[13px] text-danger-700">{error}</p>
          ) : null}
        </div>
      )}

      <OrderEditSheet order={row} open={orderEditOpen} onOpenChange={setOrderEditOpen} />
      {canViewExpenses ? (
        <MoneyEntrySheet
          mode="expense"
          open={expenseOpen}
          onOpenChange={setExpenseOpen}
          categories={expenseCategories.data ?? []}
          initialOrder={initialExpenseOrder}
          initialCustomer={initialExpenseCustomer}
        />
      ) : null}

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
          <Select
            label="Payment type"
            value={mode}
            onChange={(event) => setMode(event.target.value)}
          >
            {PAYMENT_MODES.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
          <DateInput
            label="Date"
            hint="defaults to today"
            max={todayLocalDate()}
            value={paymentDate}
            onChange={(event) => setPaymentDate(event.target.value)}
          />
          <TextInput
            label="Reference number"
            hint="optional"
            maxLength={120}
            placeholder="UTR / UPI reference"
            value={paymentReference}
            onChange={(event) => setPaymentReference(event.target.value)}
          />
          <TextInput
            label="Note"
            hint="optional"
            maxLength={240}
            placeholder="Anything to remember about this payment"
            value={paymentNote}
            onChange={(event) => setPaymentNote(event.target.value)}
          />
        </div>
      </AdaptiveSheet>

      <PaymentDetailSheet
        payment={detailPayment}
        orderId={row?.id}
        orderNumber={row?.order_number}
        open={detailPayment !== null}
        onOpenChange={(open) => {
          if (!open) setPaymentDetailId(null);
        }}
        canVerifyPayment={canVerifyPayment}
        canVoidPayment={canVoidPayment}
        canEditPayment={Boolean(
          detailPayment &&
            (String(detailPayment.status) === "claimed"
              ? canVerifyPayment
              : String(detailPayment.status) === "verified"
                ? canVoidPayment
                : false),
        )}
        paymentBusy={paymentBusy}
        onDecide={decidePayment}
        onStartVoid={(paymentId) => {
          setVoidingPaymentId(paymentId);
          setVoidReason("");
        }}
      />

      <AdaptiveSheet
        open={completeOpen}
        onOpenChange={setCompleteOpen}
        title="Complete this order?"
        description={row ? `Order ${row.order_number}` : undefined}
        footer={
          <Button
            className="w-full"
            size="lg"
            loading={busy}
            onClick={() => void completeOrder()}
          >
            Confirm completion
          </Button>
        }
      >
        <div className="space-y-3">
          <p className="text-[14px] text-ink-secondary">
            This marks the order as handed over or the work as done. Payment and
            invoicing stay separate.
          </p>
          {balanceDuePaise > 0 ? (
            <p className="spatial-banner rounded-xl border border-attention-200 bg-attention-50 px-3 py-2 text-[13px] text-attention-700">
              {formatPaise(balanceDuePaise)} is still due. You can complete the order now
              and collect it later.
            </p>
          ) : (
            <p className="text-[13px] font-medium text-positive-700">Paid in full.</p>
          )}
          {canInvoice ? (
            <SwitchRow
              label="Create invoice now"
              hint={gstEnabled ? "GST tax invoice" : "Normal bill / receipt"}
              checked={createInvoiceOnComplete}
              onChange={setCreateInvoiceOnComplete}
            />
          ) : null}
          {error ? (
            <p className="spatial-banner rounded-xl border-danger-200 bg-danger-50 px-3 py-2 text-[13px] text-danger-700">
              {error}
            </p>
          ) : null}
        </div>
      </AdaptiveSheet>

      <AdaptiveSheet
        open={statusConfirm !== null}
        onOpenChange={(open) => {
          if (!open) {
            setStatusConfirm(null);
            setCancelReason("");
            setError("");
          }
        }}
        title={confirmTitle}
        description={row ? `Order ${row.order_number}` : undefined}
        footer={
          <Button
            className="w-full"
            size="lg"
            variant={statusConfirm === "cancel" ? "danger" : "primary"}
            loading={busy}
            onClick={() => void confirmStatusAction()}
          >
            {confirmButtonLabel}
          </Button>
        }
      >
        <div className="space-y-3">
          {row && confirmNextStatus ? (
            <div className="flex items-center gap-2">
              <StatusBadge status={row.order_status} />
              <span className="text-ink-muted">→</span>
              <StatusBadge status={confirmNextStatus} />
            </div>
          ) : null}

          {statusConfirm === "accept" ? (
            <>
              <p className="text-[14px] text-ink-secondary">
                Accepting this order applies its final prices and starts fulfilment.
              </p>
              <ul className="list-disc space-y-1 pl-5 text-[14px] text-ink-secondary">
                <li>Stock will be deducted for inventory-tracked items.</li>
                <li>Booking slots will be confirmed.</li>
                <li>Any Khata charge will be added to the customer.</li>
              </ul>
            </>
          ) : null}

          {statusConfirm === "cancel" ? (
            <>
              <p className="text-[14px] text-ink-secondary">
                The order will move to Cancelled.
                {row?.order_status === "accepted"
                  ? " Its accepted-order side effects will be reversed."
                  : ""}
              </p>
              <ul className="list-disc space-y-1 pl-5 text-[14px] text-ink-secondary">
                {row?.order_status === "accepted" ? (
                  <li>Stock will be returned for inventory-tracked items.</li>
                ) : null}
                <li>Booking slots will be released.</li>
                {Number(row?.billed_to_khata_paise ?? 0) > 0 ? (
                  <li>
                    {formatPaise(Number(row?.billed_to_khata_paise ?? 0))} will be
                    reversed from the customer&apos;s Khata.
                  </li>
                ) : null}
                {row?.invoice_number ? (
                  <li>
                    A credit note will be issued. This order cannot be restored
                    afterward.
                  </li>
                ) : (
                  <li>
                    You can undo this for a few seconds, or restore it later from the
                    cancelled order.
                  </li>
                )}
              </ul>
              <TextInput
                label="Reason (optional)"
                hint="Saved on the cancelled order"
                value={cancelReason}
                maxLength={200}
                onChange={(event) => setCancelReason(event.target.value)}
              />
            </>
          ) : null}

          {statusConfirm === "restore" ? (
            <>
              <p className="text-[14px] text-ink-secondary">
                This order will return to {restoreTarget}.
              </p>
              <ul className="list-disc space-y-1 pl-5 text-[14px] text-ink-secondary">
                {row?.cancelled_from_status === "accepted" ? (
                  <>
                    <li>Stock will be deducted again for inventory-tracked items.</li>
                    <li>
                      Booking slots will be confirmed again if they are still available.
                    </li>
                  </>
                ) : (
                  <li>
                    Booking slots will be held again if they are still available.
                  </li>
                )}
                <li>
                  Any reversed Khata charge will be added back to the customer.
                </li>
                <li>Payments already recorded stay on the order.</li>
              </ul>
            </>
          ) : null}

          {error ? (
            <p className="spatial-banner rounded-xl border-danger-200 bg-danger-50 px-3 py-2 text-[13px] text-danger-700">
              {error}
            </p>
          ) : null}
        </div>
      </AdaptiveSheet>

      <UndoToast state={undoToast} onDismiss={() => setUndoToast(null)} />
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
