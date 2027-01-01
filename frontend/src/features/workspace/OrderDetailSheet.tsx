import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  ChevronDown,
  Pencil,
  Plus,
  ReceiptText,
  Share2,
  Trash2,
  Wallet,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";

import { api, errorMessage } from "../../api/client";
import type { components } from "../../api/schema";
import { useAuth } from "../../auth/AuthProvider";
import { AdaptiveSheet } from "../../components/ui/AdaptiveSheet";
import { Button, IconButton } from "../../components/ui/Button";
import { ConfirmButton } from "../../components/ui/ConfirmButton";
import { ContactActions } from "../../components/ui/ContactActions";
import { MoneyAmount } from "../../components/ui/MoneyAmount";
import {
  DateInput,
  MoneyInput,
  Segmented,
  Select,
  TextInput,
} from "../../components/ui/Field";
import { StatusBadge } from "../../components/ui/StatusBadge";
import { SwitchRow } from "../../components/ui/Switches";
import { UndoToast, type UndoToastState } from "../../components/ui/UndoToast";
import {
  emptyAddress,
  formatAddress,
  type AddressValue,
} from "../../lib/address";
import { waLink, waShareLink } from "../../lib/customerLinks";
import { formatPaise, paiseToRupees, rupeesToPaise } from "../../lib/money";
import { hasPermission } from "../../lib/permissions";
import {
  cn,
  formatDate,
  formatDateTime,
  formatDayMonthYear,
  formatShortDateTime,
  titleCase,
} from "../../lib/utils";
import { copy } from "../../lib/copy";
import { formatBookingLabel } from "../../lib/slots";
import {
  MoneyEntrySheet,
  PAYMENT_MODES,
  todayLocalDate,
} from "./money/MoneyEntrySheet";
import { useMoneyCategories } from "./money/queries";
import type { LinkedCustomer, LinkedOrder } from "./money/types";
import { chargeDefaults, OrderEditSheet } from "./OrderEditSheet";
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

function fulfillmentLabel(mode?: string | null): string {
  switch (mode) {
    case "at_my_place":
      return "Pickup";
    case "at_your_place":
      return "Delivery";
    case "online_remote":
      return "Online";
    default:
      return "";
  }
}

function chargeLabel(charge: Record<string, unknown>): string {
  const label = String(charge.label ?? "").trim();
  if (label) return label;
  return titleCase(String(charge.charge_type ?? "charge").replace(/_/g, " "));
}

function isDeliveryCharge(charge: Record<string, unknown>): boolean {
  return (
    String(charge.charge_type ?? "") === "delivery" ||
    String(charge.label ?? "").trim().toLowerCase() === "delivery"
  );
}

type StatusConfirmAction = "accept" | "cancel" | "uncomplete" | "restore";
type OrderUpdate = components["schemas"]["OrderUpdate"];

const inlineInputClass = "h-9 text-[13px]";
const inlineMoneyClass = "h-9 pl-7 text-[13px] font-medium";
const inlineDateClass = "h-9 px-2 text-[12px]";
const orderFooterButtonClass =
  "h-9 min-h-9 min-w-0 flex-1 basis-0 gap-1 overflow-hidden whitespace-nowrap px-1 text-[clamp(11px,3.2vw,12px)] leading-none sm:gap-1.5 sm:px-2";
const orderPillButtonClass = "h-9 min-h-9 min-w-0 rounded-full px-3 text-[13px]";

interface InlineChargeRow {
  key: string;
  label: string;
  chargeType: string;
  amount: string;
  hsnSacCode: string;
  taxRate: string;
  isTaxable: boolean;
  isTaxInclusive: boolean;
}

function inlineExtrasSignature(state: {
  delivery: string;
  fulfillmentDate: string;
  deliveryCharge: string;
  charges: InlineChargeRow[];
  discountType: string;
  discountValue: string;
  discountLabel: string;
}): string {
  return JSON.stringify({
    delivery: state.delivery,
    fulfillmentDate: state.fulfillmentDate,
    deliveryCharge: state.deliveryCharge,
    charges: state.charges
      .filter(
        (charge) => charge.label.trim() !== "" || charge.amount.trim() !== "",
      )
      .map((charge) => ({
        label: charge.label,
        chargeType: charge.chargeType,
        amount: charge.amount,
        hsnSacCode: charge.hsnSacCode,
        taxRate: charge.taxRate,
        isTaxable: charge.isTaxable,
        isTaxInclusive: charge.isTaxInclusive,
      })),
    discountType: state.discountType,
    discountValue: state.discountValue,
    discountLabel: state.discountLabel,
  });
}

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
  const navigate = useNavigate();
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
  const [cancelInvoice, setCancelInvoice] = useState(false);
  const [undoToast, setUndoToast] = useState<UndoToastState | null>(null);
  const [paymentBusy, setPaymentBusy] = useState<string | null>(null);
  const [voidingPaymentId, setVoidingPaymentId] = useState<string | null>(null);
  const [voidReason, setVoidReason] = useState("");
  const [orderEditOpen, setOrderEditOpen] = useState(false);
  const [extrasOpen, setExtrasOpen] = useState(false);
  const [inlineDelivery, setInlineDelivery] = useState("");
  const [inlineFulfillmentDate, setInlineFulfillmentDate] = useState("");
  const [inlineDeliveryCharge, setInlineDeliveryCharge] = useState("");
  const [inlineDeliveryMeta, setInlineDeliveryMeta] = useState<{
    label: string;
    hsnSacCode: string;
    taxRate: string;
    isTaxable: boolean;
    isTaxInclusive: boolean;
  } | null>(null);
  const [inlineCharges, setInlineCharges] = useState<InlineChargeRow[]>([]);
  const [inlineDiscountType, setInlineDiscountType] = useState<"none" | "flat" | "percent">(
    "none",
  );
  const [inlineDiscountValue, setInlineDiscountValue] = useState("");
  const [inlineDiscountLabel, setInlineDiscountLabel] = useState("");
  const [inlineExtrasBaseline, setInlineExtrasBaseline] = useState("");
  const [extrasBusy, setExtrasBusy] = useState(false);
  const [extrasError, setExtrasError] = useState("");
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
    setExtrasOpen(false);
    setExtrasError("");
    setExpenseOpen(false);
    setCompleteOpen(false);
    setCreateInvoiceOnComplete(false);
    setPaymentDetailId(null);
    setStatusConfirm(null);
    setCancelReason("");
    setCancelInvoice(false);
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
    action: "accept" | "complete" | "uncomplete" | "cancel" | "restore",
    reason?: string,
    options?: { createInvoice?: boolean; cancelInvoice?: boolean },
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
            cancel_invoice:
              action === "cancel" ? Boolean(options?.cancelInvoice) : null,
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
      } else if (action === "uncomplete") {
        setUndoToast({ message: "Order reopened" });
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
      action === "cancel" ? { cancelInvoice } : undefined,
    );
    if (ok) {
      setStatusConfirm(null);
      setCancelReason("");
      setCancelInvoice(false);
    }
  };

  const openStatusConfirm = (action: StatusConfirmAction) => {
    setError("");
    setCancelReason("");
    setCancelInvoice(false);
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
  const voidingPayment =
    (row?.payments ?? []).find(
      (payment) => String(payment.id) === voidingPaymentId,
    ) ?? null;
  const voidingInflow = String(voidingPayment?.direction ?? "inflow") === "inflow";
  const voidingWhen = voidingPayment?.occurred_at ?? voidingPayment?.created_at;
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

  const openExtrasEditor = () => {
    if (!row) return;
    const delivery = row.fulfillment_mode ?? "";
    const fulfillmentDate = row.fulfillment_date ?? "";
    const allCharges = row.extra_charges ?? [];
    const deliveryCharge = allCharges.find(isDeliveryCharge);
    const deliveryChargeAmount = deliveryCharge
      ? paiseToRupees(Number(deliveryCharge.amount_paise ?? 0))
      : "";
    const deliveryDefaults = chargeDefaults("delivery");
    const deliveryMeta = deliveryCharge
      ? {
          label: String(deliveryCharge.label ?? "Delivery"),
          hsnSacCode:
            String(deliveryCharge.hsn_sac_code ?? "") ||
            (gstEnabled ? deliveryDefaults.hsn : ""),
          taxRate: deliveryCharge.tax_rate_bps
            ? String(Number(deliveryCharge.tax_rate_bps) / 100)
            : gstEnabled
              ? String(deliveryDefaults.rate)
              : "",
          isTaxable: Boolean(deliveryCharge.is_taxable ?? true),
          isTaxInclusive: Boolean(deliveryCharge.is_tax_inclusive ?? true),
        }
      : null;
    const charges: InlineChargeRow[] = allCharges
      .filter((charge) => !isDeliveryCharge(charge))
      .map((charge, index) => ({
        key: `charge-${index}`,
        label: String(charge.label ?? ""),
        chargeType: String(charge.charge_type ?? "other"),
        amount: paiseToRupees(Number(charge.amount_paise ?? 0)),
        hsnSacCode: String(charge.hsn_sac_code ?? ""),
        taxRate: charge.tax_rate_bps
          ? String(Number(charge.tax_rate_bps) / 100)
          : "",
        isTaxable: Boolean(charge.is_taxable ?? true),
        isTaxInclusive: Boolean(charge.is_tax_inclusive ?? true),
      }));
    const discountType: "none" | "flat" | "percent" =
      row.discount_type === "flat" || row.discount_type === "percent"
        ? row.discount_type
        : "none";
    const discountValue =
      row.discount_type === "percent"
        ? String(Number(row.discount_value ?? 0) / 100)
        : paiseToRupees(Number(row.discount_value ?? 0));
    const discountLabel = row.discount_label ?? "";
    setInlineDelivery(delivery);
    setInlineFulfillmentDate(fulfillmentDate);
    setInlineDeliveryCharge(deliveryChargeAmount);
    setInlineDeliveryMeta(deliveryMeta);
    setInlineCharges(charges);
    setInlineDiscountType(discountType);
    setInlineDiscountValue(discountValue);
    setInlineDiscountLabel(discountLabel);
    setInlineExtrasBaseline(
      inlineExtrasSignature({
        delivery,
        fulfillmentDate,
        deliveryCharge: deliveryChargeAmount,
        charges,
        discountType,
        discountValue,
        discountLabel,
      }),
    );
    setExtrasError("");
    setExtrasOpen(true);
  };

  const addInlineCharge = () => {
    const defaults = chargeDefaults("other");
    setInlineCharges((current) => [
      ...current,
      {
        key: `charge-${Date.now()}-${current.length}`,
        label: "",
        chargeType: "other",
        amount: "",
        hsnSacCode: gstEnabled ? defaults.hsn : "",
        taxRate: gstEnabled ? String(defaults.rate) : "",
        isTaxable: gstEnabled && defaults.taxable,
        isTaxInclusive: true,
      },
    ]);
  };

  const patchInlineCharge = (key: string, patch: Partial<InlineChargeRow>) => {
    setInlineCharges((current) =>
      current.map((charge) => (charge.key === key ? { ...charge, ...patch } : charge)),
    );
  };

  const saveInlineExtras = async () => {
    if (!orderId || !row) return;
    if (
      canEditPricing &&
      inlineCharges.some(
        (charge) => !charge.label.trim() || rupeesToPaise(charge.amount) <= 0,
      )
    ) {
      setExtrasError("Every charge needs a label and an amount above zero.");
      return;
    }
    setExtrasBusy(true);
    setExtrasError("");
    try {
      const payload: OrderUpdate = {
        fulfillment_mode: (inlineDelivery || null) as OrderUpdate["fulfillment_mode"],
        fulfillment_date:
          inlineDelivery === "at_my_place" || inlineDelivery === "at_your_place"
            ? inlineFulfillmentDate || null
            : null,
      };
      if (canEditPricing) {
        payload.discount_type = inlineDiscountType as OrderUpdate["discount_type"];
        payload.discount_value =
          inlineDiscountType === "none"
            ? 0
            : inlineDiscountType === "percent"
              ? Number.isFinite(Number(inlineDiscountValue))
                ? Math.round(Number(inlineDiscountValue || 0) * 100)
                : 0
              : rupeesToPaise(inlineDiscountValue);
        payload.discount_label =
          inlineDiscountType === "none" ? null : inlineDiscountLabel.trim() || null;
        const charges: NonNullable<OrderUpdate["extra_charges"]> = [];
        const deliveryPaise = rupeesToPaise(inlineDeliveryCharge);
        if (inlineDelivery === "at_your_place" && deliveryPaise > 0) {
          const defaults = chargeDefaults("delivery");
          charges.push({
            label: inlineDeliveryMeta?.label.trim() || "Delivery",
            charge_type: "delivery",
            amount_paise: deliveryPaise,
            is_taxable: inlineDeliveryMeta
              ? inlineDeliveryMeta.isTaxable
              : gstEnabled && defaults.taxable,
            tax_rate_bps: Math.round(
              Number(
                inlineDeliveryMeta?.taxRate ??
                  (gstEnabled ? String(defaults.rate) : "0"),
              ) * 100,
            ),
            is_tax_inclusive: inlineDeliveryMeta?.isTaxInclusive ?? true,
            hsn_sac_code:
              (inlineDeliveryMeta
                ? inlineDeliveryMeta.hsnSacCode
                : gstEnabled
                  ? defaults.hsn
                  : ""
              ).trim() || null,
          });
        }
        for (const charge of inlineCharges) {
          charges.push({
            label: charge.label.trim(),
            charge_type: charge.chargeType as NonNullable<
              OrderUpdate["extra_charges"]
            >[number]["charge_type"],
            amount_paise: rupeesToPaise(charge.amount),
            is_taxable:
              charge.chargeType === "security_deposit" ? false : charge.isTaxable,
            tax_rate_bps: Math.round(Number(charge.taxRate || 0) * 100),
            is_tax_inclusive: charge.isTaxInclusive,
            hsn_sac_code: charge.hsnSacCode.trim() || null,
          });
        }
        payload.extra_charges = charges;
      }
      const { error: apiError } = await api.PATCH(
        "/api/v1/m/{merchant_id}/orders/{order_id}",
        {
          params: { path: { merchant_id: merchantId, order_id: orderId } },
          body: payload,
        },
      );
      if (apiError) throw apiError;
      await queryClient.invalidateQueries();
      setExtrasOpen(false);
    } catch (err) {
      setExtrasError(errorMessage(err));
    } finally {
      setExtrasBusy(false);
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
  const canEditPricing = hasPermission(membership, "orders.edit_pricing_discounts");
  const canInvoice =
    row != null &&
    !row.invoice_number &&
    (row.order_status === "accepted" || row.order_status === "completed") &&
    hasPermission(membership, "orders.invoice.finalize");
  const canCreditInvoice =
    row != null &&
    row.order_status === "cancelled" &&
    Boolean(row.invoice_number) &&
    !row.credit_note_number &&
    hasPermission(membership, "orders.invoice.finalize");
  const canCancelOrder = hasPermission(membership, "orders.cancel_accepted");
  const canRestoreOrder =
    row != null &&
    row.order_status === "cancelled" &&
    Boolean(row.cancelled_from_status) &&
    !row.credit_note_number &&
    canCancelOrder;
  const canReopenOrder =
    row != null &&
    row.order_status === "completed" &&
    hasPermission(membership, "orders.create_and_progress");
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
        : statusConfirm === "uncomplete"
          ? "accepted"
          : statusConfirm === "restore"
            ? (row?.cancelled_from_status ?? null)
            : null;
  const confirmTitle =
    statusConfirm === "accept"
      ? "Accept this order?"
      : statusConfirm === "cancel"
        ? "Cancel this order?"
        : statusConfirm === "uncomplete"
          ? "Reopen this order?"
          : statusConfirm === "restore"
            ? "Restore this order?"
            : "";
  const confirmButtonLabel =
    statusConfirm === "accept"
      ? "Confirm accept"
      : statusConfirm === "cancel"
        ? "Confirm cancellation"
        : statusConfirm === "uncomplete"
          ? "Confirm reopen"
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
  const extraCharges = row?.extra_charges ?? [];
  const deliveryMode = row ? fulfillmentLabel(row.fulfillment_mode) : "";
  const fulfillmentDateText = row?.fulfillment_date
    ? formatDate(row.fulfillment_date)
    : "";
  const discountSummary =
    row && row.discount_type && row.discount_type !== "none"
      ? row.discount_type === "percent"
        ? `${row.discount_label || "Discount"} ${Number(row.discount_value ?? 0) / 100}%`
        : `${row.discount_label || "Discount"} ${formatPaise(Number(row.discount_value ?? 0))}`
      : "";
  const extrasSummary = [
    deliveryMode,
    fulfillmentDateText,
    ...extraCharges.map(
      (charge) => `${chargeLabel(charge)} ${formatPaise(Number(charge.amount_paise ?? 0))}`,
    ),
    discountSummary,
  ]
    .filter(Boolean)
    .join(" · ");
  // Customer Khata includes this order's charge and payments; show the balance
  // the customer had before this order so it never double-counts current dues.
  const customerId = row?.customer?.id ?? null;
  const customerBalancePaise = Number(row?.customer?.balance_paise ?? 0);
  const thisOrderKhataPaise =
    Number(row?.billed_to_khata_paise ?? 0) - Number(row?.paid_paise ?? 0);
  const oldBalancePaise = row?.customer
    ? customerBalancePaise - thisOrderKhataPaise
    : 0;
  const billUrl = row?.public_token
    ? `${window.location.origin}/o/${row.public_token}/bill`
    : "";
  const shareBillHref = billUrl
    ? row?.buyer_phone
      ? waLink(
          row.buyer_phone,
          `Hi ${row.buyer_name || "there"}, here is your bill for order ${row.order_number} from ${membership?.display_name ?? "our shop"}:\n${billUrl}`,
        )
      : waShareLink(
          `Bill for order ${row?.order_number} from ${membership?.display_name ?? "our shop"}:\n${billUrl}`,
        )
    : "";
  const inlineExtrasDirty =
    extrasOpen &&
    inlineExtrasSignature({
      delivery: inlineDelivery,
      fulfillmentDate: inlineFulfillmentDate,
      deliveryCharge: inlineDeliveryCharge,
      charges: inlineCharges,
      discountType: inlineDiscountType,
      discountValue: inlineDiscountValue,
      discountLabel: inlineDiscountLabel,
    }) !== inlineExtrasBaseline;

  return (
    <AdaptiveSheet
      open={orderId !== null}
      onOpenChange={(open) => {
        if (!open) onOpenChange();
      }}
      title={row ? row.order_number : "Order"}
      headerClassName="pb-3"
      closeButtonClassName="h-9 w-9"
      description={
        row
          ? [
              formatShortDateTime(row.created_at),
              row.invoice_number ? `Invoice ${row.invoice_number}` : "",
              row.credit_note_number ? `Credited ${row.credit_note_number}` : "",
            ]
              .filter(Boolean)
              .join(" · ")
          : undefined
      }
      headerContent={
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <div className="min-w-0 flex-1 overflow-hidden">
            <p className="spatial-title truncate text-base font-semibold leading-tight text-ink-primary">
              {row?.order_number ?? "Order"}
            </p>
            {row ? (
              <p className="mt-0.5 truncate text-[12px] leading-tight text-ink-secondary">
                {formatShortDateTime(row.created_at)}
              </p>
            ) : null}
            {row?.invoice_number ? (
              <p className="mt-0.5 truncate text-[12px] leading-snug text-ink-secondary">
                Invoice {row.invoice_number}
              </p>
            ) : null}
            {row?.credit_note_number ? (
              <p className="mt-0.5 truncate text-[12px] leading-snug text-ink-secondary">
                Credited {row.credit_note_number}
              </p>
            ) : null}
          </div>
          {row && shareBillHref && row.order_status !== "requested" ? (
            <IconButton
              label="Share Bill"
              className="h-9 w-9 min-h-9 min-w-9 shrink-0 text-whatsapp-700"
              onClick={() =>
                window.open(shareBillHref, "_blank", "noopener,noreferrer")
              }
            >
              <Share2 className="h-4 w-4" />
            </IconButton>
          ) : null}
          {row && canEditOrder ? (
            <IconButton
              label="Edit order"
              className="h-9 w-9 min-h-9 min-w-9 shrink-0 text-brand-700"
              onClick={() => setOrderEditOpen(true)}
            >
              <Pencil className="h-4 w-4" />
            </IconButton>
          ) : null}
        </div>
      }
      footer={
        row ? (
          <div className="flex flex-nowrap items-stretch gap-1 sm:gap-2">
            {row.order_status === "requested" ? (
              <>
                {canProgress ? (
                  <Button
                    className={orderFooterButtonClass}
                    loading={busy}
                    disabled={!canFinalize}
                    onClick={() => openStatusConfirm("accept")}
                  >
                    {pendingItems.length ? "Accept & finalize" : "Accept"}
                  </Button>
                ) : null}
                <Button
                  variant="positive"
                  className={orderFooterButtonClass}
                  onClick={openPayment}
                >
                  Log Payment
                </Button>
              </>
            ) : null}
            {row.order_status === "accepted" ? (
              <>
                {canProgress ? (
                  <Button
                    className={orderFooterButtonClass}
                    loading={busy}
                    onClick={() => {
                      setError("");
                      setCreateInvoiceOnComplete(false);
                      setCompleteOpen(true);
                    }}
                  >
                    Complete order
                  </Button>
                ) : null}
                {billUrl ? (
                  <Button
                    variant="secondary"
                    className={orderFooterButtonClass}
                    onClick={() =>
                      window.open(billUrl, "_blank", "noopener,noreferrer")
                    }
                  >
                    Open Bill
                  </Button>
                ) : null}
                <Button
                  variant="positive"
                  className={orderFooterButtonClass}
                  onClick={openPayment}
                >
                  Log Payment
                </Button>
              </>
            ) : null}
            {row.order_status === "completed" ? (
              <>
                {billUrl ? (
                  <Button
                    variant="secondary"
                    className={orderFooterButtonClass}
                    onClick={() =>
                      window.open(billUrl, "_blank", "noopener,noreferrer")
                    }
                  >
                    Open Bill
                  </Button>
                ) : null}
                <Button
                  variant="positive"
                  className={orderFooterButtonClass}
                  onClick={openPayment}
                >
                  Log Payment
                </Button>
              </>
            ) : null}
          </div>
        ) : null
      }
    >
      {!row ? (
        <p className="text-[13px] text-ink-muted">Loading…</p>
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
                className="inline-flex h-9 items-center rounded-full border border-attention-200 bg-attention-50 px-3 text-[13px] font-medium leading-tight text-attention-700 outline-none focus-visible:ring-2 focus-visible:ring-brand-200"
              >
                Verify Payment
              </button>
            ) : null}
            {(row.order_status === "requested" || row.order_status === "accepted") &&
            canProgress &&
            canCancelOrder ? (
              <Button
                variant="danger"
                className={cn(orderPillButtonClass, "ml-auto")}
                loading={busy}
                onClick={() => openStatusConfirm("cancel")}
              >
                Cancel
              </Button>
            ) : null}
            {row.order_status === "completed" && canReopenOrder ? (
              <Button
                variant="secondary"
                className={cn(orderPillButtonClass, "ml-auto")}
                loading={busy}
                onClick={() => openStatusConfirm("uncomplete")}
              >
                Reopen
              </Button>
            ) : null}
            {row.order_status === "cancelled" && canRestoreOrder ? (
              <Button
                variant="secondary"
                className={cn(orderPillButtonClass, "ml-auto")}
                loading={busy}
                onClick={() => openStatusConfirm("restore")}
              >
                Restore
              </Button>
            ) : null}
          </div>
          {row.order_status === "cancelled" && row.credit_note_number ? (
            <p className="spatial-banner rounded-xl border border-border-subtle bg-surface-subtle px-3 py-2 text-[13px] text-ink-secondary">
              This order's invoice was credited, so it cannot be restored. Create a new
              order for the customer.
            </p>
          ) : null}

          <section
            aria-label="Customer details"
            className="spatial-inset space-y-2 rounded-xl px-3 py-2"
          >
            <div className="flex items-center justify-between gap-2">
              <p className="spatial-label min-w-0 truncate">Customer Details</p>
              {customerId ? (
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Edit customer"
                  title="Edit customer"
                  className="h-8 w-8 min-h-8 min-w-8 shrink-0 rounded-full"
                  onClick={() => navigate(`/app/customers/${customerId}`)}
                >
                  <Pencil className="h-4 w-4" />
                </Button>
              ) : null}
            </div>
            <div className="space-y-0.5 text-[13px] leading-snug">
              <p className="flex min-w-0 items-baseline gap-1.5">
                <span className="min-w-0 truncate font-medium">
                  {buyer.name || "No name"}
                </span>
                {buyer.phone ? (
                  <span className="shrink-0 text-ink-secondary">· {buyer.phone}</span>
                ) : null}
              </p>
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
              {row.customer && oldBalancePaise !== 0 ? (
                <div
                  className={cn(
                    "mt-1 flex items-center justify-between gap-2 rounded-lg border px-2 py-1.5 text-[12px]",
                    oldBalancePaise > 0
                      ? "border-danger-200 bg-danger-50 text-danger-700"
                      : "border-positive-200 bg-positive-50 text-positive-700",
                  )}
                >
                  <span className="min-w-0 truncate font-medium">
                    {oldBalancePaise > 0 ? "Old balance due" : "Old balance advance"}
                  </span>
                  <MoneyAmount
                    paise={Math.abs(oldBalancePaise)}
                    tone={oldBalancePaise > 0 ? "due" : "positive"}
                    size="sm"
                  />
                </div>
              ) : null}
            </div>
            {row.buyer_phone ? (
              <ContactActions phone={row.buyer_phone} name={row.buyer_name} />
            ) : null}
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
          </section>
          {/* Order Note stays with this order only, outside the customer card
              and before the items list. */}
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
                  <p className="truncate text-[15px] font-medium">{String(item.name)}</p>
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
                        className="h-9 w-full min-w-0 rounded-lg border border-attention-200 bg-surface px-2 text-[13px] tabular-nums outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-200"
                      />
                    </div>
                  ) : null}
                  {item.customer_note ? (
                    <p className="text-[13px] text-attention-700">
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
                        className="text-[13px] font-medium text-brand-700"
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
                    <p className="text-[13px] font-medium text-brand-700">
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
              <p className="spatial-label mb-1">Booking</p>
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
          <section aria-label="Delivery, charges and discounts">
            {canEditOrder ? (
              <button
                type="button"
                title={extrasSummary || undefined}
                aria-expanded={extrasOpen}
                onClick={() => (extrasOpen ? setExtrasOpen(false) : openExtrasEditor())}
                className={cn(
                  "flex w-full min-w-0 items-center justify-between gap-2 rounded-xl spatial-inset px-3 outline-none focus-visible:ring-2 focus-visible:ring-brand-200",
                  extrasOpen ? "py-2 text-[13px]" : "py-1.5 text-[12px]",
                )}
              >
                <span
                  className={cn(
                    "min-w-0 flex-1 overflow-hidden text-left text-ellipsis whitespace-nowrap",
                    extrasSummary ? "text-ink-secondary" : "font-medium text-brand-600",
                  )}
                >
                  {extrasSummary || "Add delivery, charges & discounts"}
                </span>
                <span className="flex shrink-0 items-center gap-1 text-[12px] font-medium text-brand-600">
                  <ChevronDown
                    className={cn(
                      "h-3.5 w-3.5 transition-transform",
                      extrasOpen && "rotate-180",
                    )}
                  />
                  {extrasSummary ? "Edit" : "Add"}
                </span>
              </button>
            ) : extrasSummary ? (
              <p className="truncate rounded-xl spatial-inset px-3 py-1.5 text-[12px] text-ink-secondary">
                {extrasSummary}
              </p>
            ) : null}
            {extrasOpen && canEditOrder ? (
              <div className="mt-2 space-y-2">
                <div className="space-y-3 rounded-xl spatial-inset px-3 py-3">
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2">
                    <p className="spatial-label shrink-0">Delivery</p>
                    <div className="min-w-0 flex-1">
                      <Segmented
                        size="compact"
                        fullWidth
                        value={inlineDelivery}
                        onChange={(value) =>
                          setInlineDelivery((current) => (current === value ? "" : value))
                        }
                        options={[
                          { value: "at_my_place", label: "Pickup" },
                          { value: "at_your_place", label: "Delivery" },
                          { value: "online_remote", label: "Online" },
                        ]}
                      />
                    </div>
                  </div>
                  {inlineDelivery === "at_my_place" ||
                  inlineDelivery === "at_your_place" ? (
                    <div
                      className={cn(
                        "grid gap-2",
                        inlineDelivery === "at_your_place" && canEditPricing
                          ? gstEnabled
                            ? "grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)_4.5rem]"
                            : "grid-cols-2"
                          : "grid-cols-1",
                      )}
                    >
                      <DateInput
                        label="Date"
                        min={todayLocalDate()}
                        className={inlineDateClass}
                        value={inlineFulfillmentDate}
                        onChange={(event) => setInlineFulfillmentDate(event.target.value)}
                      />
                      {inlineDelivery === "at_your_place" && canEditPricing ? (
                        <MoneyInput
                          label="Charge"
                          placeholder="0"
                          className={inlineMoneyClass}
                          value={inlineDeliveryCharge}
                          onChange={(event) => setInlineDeliveryCharge(event.target.value)}
                        />
                      ) : null}
                      {inlineDelivery === "at_your_place" &&
                      canEditPricing &&
                      gstEnabled ? (
                        <TextInput
                          label="HSN"
                          placeholder="9968"
                          maxLength={16}
                          className={inlineInputClass}
                          value={
                            inlineDeliveryMeta?.hsnSacCode ?? chargeDefaults("delivery").hsn
                          }
                          onChange={(event) => {
                            const defaults = chargeDefaults("delivery");
                            setInlineDeliveryMeta((current) => ({
                              label: current?.label ?? "Delivery",
                              hsnSacCode: event.target.value,
                              taxRate: current?.taxRate ?? String(defaults.rate),
                              isTaxable: current?.isTaxable ?? defaults.taxable,
                              isTaxInclusive: current?.isTaxInclusive ?? true,
                            }));
                          }}
                        />
                      ) : null}
                    </div>
                  ) : null}
                </div>
                {canEditPricing ? (
                  <>
                    <div className="border-t border-border-subtle" />
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <p className="spatial-label">Additional charges</p>
                        <Button
                          variant="secondary"
                          className={orderPillButtonClass}
                          onClick={addInlineCharge}
                        >
                          <Plus className="h-3.5 w-3.5" /> Add charge
                        </Button>
                      </div>
                      {inlineCharges.map((charge) => (
                        <div
                          key={charge.key}
                          className="rounded-lg border border-border-subtle bg-surface p-2"
                        >
                          <div className="mb-1 flex items-center gap-2">
                            <p className="spatial-label min-w-0 flex-[1.4]">Label</p>
                            {gstEnabled ? (
                              <p className="spatial-label min-w-0 flex-1">HSN</p>
                            ) : null}
                            <p className="spatial-label min-w-0 flex-1">Amount</p>
                            <Button
                              variant="ghost"
                              size="icon"
                              aria-label="Remove charge"
                              className="h-7 w-7 min-h-7 min-w-7 shrink-0 text-danger-700 hover:bg-danger-50"
                              onClick={() =>
                                setInlineCharges((current) =>
                                  current.filter((entry) => entry.key !== charge.key),
                                )
                              }
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                          <div
                            className={cn(
                              "grid min-w-0 flex-1 gap-2",
                              gstEnabled
                                ? "grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)]"
                                : "grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]",
                            )}
                          >
                            <TextInput
                              aria-label="Charge label"
                              placeholder="Label"
                              className={inlineInputClass}
                              value={charge.label}
                              onChange={(event) =>
                                patchInlineCharge(charge.key, {
                                  label: event.target.value,
                                })
                              }
                            />
                            {gstEnabled ? (
                              <TextInput
                                aria-label="Charge HSN"
                                placeholder="HSN"
                                maxLength={16}
                                className={inlineInputClass}
                                value={charge.hsnSacCode}
                                onChange={(event) =>
                                  patchInlineCharge(charge.key, {
                                    hsnSacCode: event.target.value,
                                  })
                                }
                              />
                            ) : null}
                            <MoneyInput
                              aria-label="Charge amount"
                              placeholder="0"
                              className={inlineMoneyClass}
                              value={charge.amount}
                              onChange={(event) =>
                                patchInlineCharge(charge.key, {
                                  amount: event.target.value,
                                })
                              }
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                    <div className="border-t border-border-subtle" />
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-2">
                        <p className="spatial-label shrink-0">Discount</p>
                        <div className="min-w-0 flex-1">
                          <Segmented
                            size="compact"
                            fullWidth
                            value={inlineDiscountType}
                            onChange={setInlineDiscountType}
                            options={[
                              { value: "none", label: "None" },
                              { value: "flat", label: "Flat" },
                              { value: "percent", label: "Percent" },
                            ]}
                          />
                        </div>
                      </div>
                      {inlineDiscountType !== "none" ? (
                        <div className="grid grid-cols-2 gap-2">
                          {inlineDiscountType === "flat" ? (
                            <MoneyInput
                              label="Amount"
                              placeholder="0"
                              className={inlineMoneyClass}
                              value={inlineDiscountValue}
                              onChange={(event) => setInlineDiscountValue(event.target.value)}
                            />
                          ) : (
                            <TextInput
                              label="Percent"
                              inputMode="decimal"
                              placeholder="0"
                              className={inlineInputClass}
                              value={inlineDiscountValue}
                              onChange={(event) => setInlineDiscountValue(event.target.value)}
                            />
                          )}
                          <TextInput
                            label="Label"
                            hint="optional"
                            placeholder="Discount label"
                            className={inlineInputClass}
                            value={inlineDiscountLabel}
                            onChange={(event) => setInlineDiscountLabel(event.target.value)}
                          />
                        </div>
                      ) : null}
                    </div>
                  </>
                ) : (
                  <>
                    <div className="border-t border-border-subtle" />
                    <p className="text-[13px] text-ink-muted">
                      Only owners and managers can change charges or discounts.
                    </p>
                  </>
                )}
                {extrasError ? (
                  <p className="spatial-banner rounded-xl border border-danger-200 bg-danger-50 px-3 py-2 text-[13px] text-danger-700">
                    {extrasError}
                  </p>
                ) : null}
                </div>
                {inlineExtrasDirty ? (
                  <div className="flex gap-2">
                    <Button
                      variant="secondary"
                      className="h-9 min-h-9 flex-1 text-[13px]"
                      disabled={extrasBusy}
                      onClick={() => setExtrasOpen(false)}
                    >
                      Cancel
                    </Button>
                    <Button
                      className="h-9 min-h-9 flex-1 text-[13px]"
                      loading={extrasBusy}
                      onClick={() => void saveInlineExtras()}
                    >
                      Save
                    </Button>
                  </div>
                ) : null}
              </div>
            ) : null}
          </section>
          {canCreditInvoice ? (
            <div className="flex flex-wrap gap-2">
              <ConfirmButton
                variant="secondary"
                className={orderFooterButtonClass}
                loading={busy}
                leading={<ReceiptText className="h-4 w-4" />}
                confirmLabel="Confirm cancel invoice"
                onConfirm={() => void createCreditNote()}
              >
                Cancel invoice
              </ConfirmButton>
            </div>
          ) : row.credit_note_number ? (
            <p className="text-[13px] text-ink-secondary">
              Credited by credit note <strong>{row.credit_note_number}</strong>
              {row.credited_at ? ` · ${formatDateTime(row.credited_at)}` : ""}
            </p>
          ) : null}
          <div id="order-payments" className="scroll-mt-24">
            <div className="mb-2 flex items-center justify-between">
              <p className="spatial-label">Payments</p>
              {(row.payments ?? []).length > 0 ? (
                <span className="text-[13px] text-ink-muted">
                  {(row.payments ?? []).length} recorded
                </span>
              ) : null}
            </div>
            <div className="mb-2 space-y-1 rounded-xl spatial-inset px-3 py-2 text-[15px]">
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
                  tone={
                    orderCancelled
                      ? "muted"
                      : balanceDuePaise > 0
                        ? "due"
                        : "positive"
                  }
                />
              </div>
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
                    <li key={String(payment.id ?? index)} className="space-y-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setPaymentDetailId(String(payment.id))}
                          className="spatial-card flex min-w-0 flex-1 items-center gap-2.5 rounded-xl px-2.5 py-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-brand-200"
                        >
                          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-surface-subtle text-ink-secondary">
                            <Wallet className="h-3.5 w-3.5" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="flex min-w-0 items-baseline gap-1.5 leading-tight">
                              <span className="truncate text-[13px] font-semibold">
                                {titleCase(String(payment.payment_mode ?? "other"))}
                              </span>
                              {when ? (
                                <span className="shrink-0 text-[12px] text-ink-muted">
                                  {formatDayMonthYear(String(when))}
                                </span>
                              ) : null}
                            </span>
                            <span className="block truncate text-[12px] leading-tight text-ink-muted">
                              {statusLabel(String(payment.status ?? ""))}
                              {payment.utr_reference
                                ? ` · UTR ${String(payment.utr_reference)}`
                                : ""}
                            </span>
                          </span>
                          <MoneyAmount
                            paise={Number(payment.amount_paise)}
                            size="sm"
                            tone={inflow ? "positive" : "due"}
                          />
                        </button>
                        {String(payment.status) === "verified" &&
                        canVoidPayment &&
                        voidingPaymentId !== String(payment.id) ? (
                          <button
                            type="button"
                            className="spatial-card flex h-9 min-h-9 shrink-0 items-center justify-center rounded-xl border-danger-200 px-2.5 text-[12px] font-medium text-danger-700 disabled:opacity-50"
                            disabled={paymentBusy !== null}
                            onClick={() => {
                              setError("");
                              setVoidingPaymentId(String(payment.id));
                              setVoidReason("");
                            }}
                          >
                            Cancel
                          </button>
                        ) : null}
                      </div>
                      {String(payment.status) === "claimed" && canVerifyPayment ? (
                        <div className="mt-2 flex justify-end gap-1">
                          <Button
                            variant="danger"
                            className={orderPillButtonClass}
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
                            className={orderPillButtonClass}
                            loading={paymentBusy === `${String(payment.id)}:verify`}
                            disabled={paymentBusy !== null}
                            onClick={() =>
                              void decidePayment(String(payment.id), "verify")
                            }
                          >
                            Received
                          </Button>
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
          {canViewExpenses ? (
            <section aria-label="Expenses on this order">
              <div className="mb-2 flex items-center justify-between gap-2">
                <p className="spatial-label">Expenses</p>
                <button
                  type="button"
                  className="text-[13px] font-medium text-brand-600 underline"
                  onClick={() => setExpenseOpen(true)}
                >
                  Add expense
                </button>
              </div>
              {linkedEntries.length === 0 ? (
                <p className="rounded-xl spatial-inset border border-dashed border-border-strong px-3 py-3 text-center text-[13px] text-ink-muted">
                  No expenses linked yet.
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
                            <span className="block truncate text-[15px] font-medium">
                              {entry.category_name ||
                                entry.party_name ||
                                (isMoneyIn ? "Payment Received" : "Expenses")}
                            </span>
                            <span className="block truncate text-[13px] text-ink-muted">
                              {[
                                isMoneyIn ? "Payment Received" : "Expenses",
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
                        Expenses{" "}
                        <MoneyAmount paise={linkedOutTotal} tone="due" size="sm" />
                      </p>
                    ) : null}
                    {linkedInTotal > 0 ? (
                      <p>
                        Payment Received{" "}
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
          <Button
            className="h-9 min-h-9 w-full text-[13px]"
            loading={busy}
            onClick={() => void pay()}
          >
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
          setError("");
          setVoidingPaymentId(paymentId);
          setVoidReason("");
        }}
      />

      <AdaptiveSheet
        open={voidingPaymentId !== null}
        onOpenChange={(open) => {
          if (!open) {
            setVoidingPaymentId(null);
            setVoidReason("");
            setError("");
          }
        }}
        title="Cancel this payment?"
        description={row ? `Order ${row.order_number}` : undefined}
        footer={
          <div className="flex gap-2">
            <Button
              variant="secondary"
              className="h-9 min-h-9 flex-1 px-3 text-[13px]"
              disabled={paymentBusy !== null}
              onClick={() => {
                setVoidingPaymentId(null);
                setVoidReason("");
                setError("");
              }}
            >
              Keep payment
            </Button>
            <Button
              variant="danger"
              className="h-9 min-h-9 flex-1 px-3 text-[13px]"
              loading={paymentBusy === `${voidingPaymentId}:void`}
              disabled={paymentBusy !== null || !voidReason.trim()}
              onClick={() => {
                if (voidingPaymentId) {
                  void decidePayment(voidingPaymentId, "void");
                }
              }}
            >
              Cancel payment
            </Button>
          </div>
        }
      >
        <div className="space-y-3 pb-2">
          {voidingPayment ? (
            <div className="spatial-card flex items-center justify-between gap-3 rounded-xl px-3 py-2.5">
              <span className="min-w-0">
                <span className="block truncate text-[14px] font-medium">
                  {titleCase(String(voidingPayment.payment_mode ?? "other"))}
                </span>
                <span className="block truncate text-[13px] text-ink-muted">
                  {statusLabel(String(voidingPayment.status ?? ""))}
                  {voidingWhen ? ` · ${formatDayMonthYear(String(voidingWhen))}` : ""}
                </span>
              </span>
              <MoneyAmount
                paise={Number(voidingPayment.amount_paise ?? 0)}
                size="sm"
                tone={voidingInflow ? "positive" : "due"}
              />
            </div>
          ) : null}
          <p className="text-[13px] text-ink-secondary">
            It will stay in your records but will not count as paid.
          </p>
          <TextInput
            label="Reason"
            hint="required"
            placeholder="Why are you cancelling this payment?"
            className={inlineInputClass}
            autoFocus
            value={voidReason}
            onChange={(event) => setVoidReason(event.target.value)}
          />
          {error ? (
            <p className="spatial-banner rounded-xl border border-danger-200 bg-danger-50 px-3 py-2 text-[13px] text-danger-700">
              {error}
            </p>
          ) : null}
        </div>
      </AdaptiveSheet>

      <AdaptiveSheet
        open={completeOpen}
        onOpenChange={setCompleteOpen}
        title="Complete this order?"
        description={row ? `Order ${row.order_number}` : undefined}
        footer={
          <Button
            className="h-9 min-h-9 w-full text-[13px]"
            loading={busy}
            onClick={() => void completeOrder()}
          >
            {canInvoice && createInvoiceOnComplete
              ? "Complete & create invoice"
              : "Confirm completion"}
          </Button>
        }
      >
        <div className="space-y-3">
          <p className="text-[13px] text-ink-secondary">
            This marks the order as handed over or the work as done. Choose below
            whether to create the invoice too.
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
            <div className="space-y-1.5">
              <p className="spatial-label">Create invoice?</p>
              <Segmented
                size="compact"
                fullWidth
                value={createInvoiceOnComplete ? "yes" : "no"}
                onChange={(value) => setCreateInvoiceOnComplete(value === "yes")}
                options={[
                  { value: "no", label: "No" },
                  { value: "yes", label: "Yes" },
                ]}
              />
              <p className="text-[12px] text-ink-muted">
                {gstEnabled ? "GST tax invoice" : "Normal bill / receipt"}
              </p>
            </div>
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
            setCancelInvoice(false);
            setError("");
          }
        }}
        title={confirmTitle}
        description={row ? `Order ${row.order_number}` : undefined}
        footer={
          <Button
            className="h-9 min-h-9 w-full text-[13px]"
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
              <p className="text-[13px] text-ink-secondary">
                Accepting this order applies its final prices and starts fulfilment.
              </p>
              <ul className="list-disc space-y-1 pl-5 text-[13px] text-ink-secondary">
                <li>Stock will be deducted for inventory-tracked items.</li>
                <li>Booking slots will be confirmed.</li>
                <li>Any Khata charge will be added to the customer.</li>
              </ul>
            </>
          ) : null}

          {statusConfirm === "cancel" ? (
            <>
              <p className="text-[13px] text-ink-secondary">
                The order will move to Cancelled.
                {row?.order_status === "accepted"
                  ? " Its accepted-order side effects will be reversed."
                  : ""}
              </p>
              <ul className="list-disc space-y-1 pl-5 text-[13px] text-ink-secondary">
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
                {row?.invoice_number && !row.credit_note_number ? (
                  cancelInvoice ? (
                    <li>
                      A credit note will be issued for this invoice. This order cannot
                      be restored afterward.
                    </li>
                  ) : (
                    <li>
                      The invoice will stay active. You can restore this order later if
                      cancelled by mistake.
                    </li>
                  )
                ) : row?.credit_note_number ? (
                  <li>
                    This order&apos;s invoice is already credited.
                  </li>
                ) : (
                  <li>
                    You can undo this for a few seconds, or restore it later from the
                    cancelled order.
                  </li>
                )}
              </ul>
              {row?.invoice_number && !row.credit_note_number ? (
                <SwitchRow
                  label="Cancel invoice"
                  hint="Issues a credit note and keeps the invoice number for audit."
                  checked={cancelInvoice}
                  onChange={setCancelInvoice}
                />
              ) : null}
              <TextInput
                label="Reason (optional)"
                hint="Saved on the cancelled order"
                value={cancelReason}
                maxLength={200}
                onChange={(event) => setCancelReason(event.target.value)}
              />
            </>
          ) : null}

          {statusConfirm === "uncomplete" ? (
            <>
              <p className="text-[13px] text-ink-secondary">
                This order will move back to Accepted.
              </p>
              <ul className="list-disc space-y-1 pl-5 text-[13px] text-ink-secondary">
                <li>Stock, Khata, payments and invoice stay exactly as they are.</li>
                <li>You can mark it completed again when it is ready.</li>
              </ul>
            </>
          ) : null}

          {statusConfirm === "restore" ? (
            <>
              <p className="text-[13px] text-ink-secondary">
                This order will return to {restoreTarget}.
              </p>
              <ul className="list-disc space-y-1 pl-5 text-[13px] text-ink-secondary">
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
  if (editing) {
    return (
      <section
        aria-label={label}
        className={cn("rounded-lg border px-2.5 py-1.5", palette.box)}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-baseline gap-1.5">
            <p className="shrink-0 text-[12px] font-semibold leading-tight opacity-80">
              {label}
            </p>
            <p className="truncate text-[11px] leading-tight opacity-55">{hint}</p>
          </div>
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="icon"
              aria-label={`Cancel editing ${label}`}
              className="h-8 w-8 min-h-8 min-w-8 rounded-full text-current"
              onClick={onCancel}
            >
              <X className="h-4 w-4" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              aria-label={`Done editing ${label}`}
              loading={busy}
              className="h-8 w-8 min-h-8 min-w-8 rounded-full text-current"
              onClick={onDone}
            >
              <Check className="h-4 w-4" />
            </Button>
          </div>
        </div>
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
      </section>
    );
  }
  return (
    <section
      aria-label={label}
      className={cn("rounded-lg border px-2.5 py-1.5", palette.box)}
    >
      <div className="flex min-w-0 items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-semibold leading-tight opacity-75">
            {label}
            <span className="font-normal opacity-65"> · {hint}</span>
          </p>
          {trimmed ? (
            <p
              title={trimmed}
              className="mt-0.5 line-clamp-2 whitespace-pre-wrap break-words text-[13px] leading-snug"
            >
              {trimmed}
            </p>
          ) : (
            <p className="mt-0.5 truncate text-[12px] italic leading-snug opacity-55">
              {empty}
            </p>
          )}
        </div>
        {canEdit ? (
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Edit ${label}`}
            className="h-8 w-8 min-h-8 min-w-8 shrink-0 rounded-full text-current"
            onClick={onEdit}
          >
            <Pencil className="h-4 w-4" />
          </Button>
        ) : null}
      </div>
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
