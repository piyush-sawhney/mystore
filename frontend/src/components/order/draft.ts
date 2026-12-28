import { paiseToRupees, rupeesToPaise } from "../../lib/money";
import type {
  ChargeType,
  OrderCatalogItem,
  OrderCatalogModifierGroup,
  OrderCatalogVariant,
  OrderComposerCapabilities,
  OrderComposerIssue,
  OrderCreateExtraChargePayload,
  OrderCreateLinePayload,
  OrderCreatePayload,
  OrderCustomerOption,
  OrderDraft,
  OrderDraftCharge,
  OrderDraftLine,
  OrderPaymentMode,
  OrderPreviewTotals,
  OrderTimingMode,
  PreferredWindow,
} from "./types";

let keySequence = 0;

export function nextDraftKey(prefix: string): string {
  keySequence += 1;
  return `${prefix}-${Date.now().toString(36)}-${keySequence.toString(36)}`;
}

export const CHARGE_TYPES: Array<{
  value: ChargeType;
  label: string;
  hsn: string;
  rate: number;
  taxable: boolean;
}> = [
  { value: "delivery", label: "Delivery", hsn: "9968", rate: 18, taxable: true },
  { value: "packaging", label: "Packaging", hsn: "9985", rate: 18, taxable: true },
  { value: "service_fee", label: "Service fee", hsn: "9983", rate: 18, taxable: true },
  { value: "security_deposit", label: "Security deposit", hsn: "", rate: 0, taxable: false },
  { value: "custom", label: "Custom", hsn: "", rate: 18, taxable: true },
  { value: "other", label: "Other", hsn: "", rate: 18, taxable: true },
];

export function chargeTypeDefaults(type: ChargeType) {
  return CHARGE_TYPES.find((entry) => entry.value === type) ?? CHARGE_TYPES[5];
}

export function emptyDraftLine(): OrderDraftLine {
  return {
    key: nextDraftKey("line"),
    catalogItemId: null,
    variantId: null,
    name: "",
    itemType: "custom",
    qty: "1",
    basePricePaise: null,
    unitPricePaise: null,
    lineDiscountPaise: 0,
    modifiers: [],
    customerNote: "",
    timingMode: "none",
    startsAt: null,
    endsAt: null,
    preferredDate: null,
    preferredWindow: null,
    scheduleLabel: null,
    taxRateBps: null,
    hsnSacCode: null,
  };
}

export function emptyDraftCharge(): OrderDraftCharge {
  return {
    key: nextDraftKey("charge"),
    label: "",
    chargeType: "other",
    amount: "",
    hsnSacCode: "",
    taxRate: "",
    isTaxable: true,
    isTaxInclusive: true,
  };
}

export function emptyOrderDraft(): OrderDraft {
  return {
    customer: null,
    buyerName: "",
    buyerPhone: "",
    buyerAddress: "",
    buyerCompanyName: "",
    buyerLegalName: "",
    buyerGstin: "",
    buyerStateCode: "",
    fulfillmentMode: "",
    discountType: "none",
    discountValue: "",
    discountLabel: "",
    charges: [],
    roundOff: "",
    customerNote: "",
    accepted: true,
    payment: {
      enabled: false,
      amount: "",
      mode: "cash",
      reference: "",
      note: "",
    },
    lines: [],
  };
}

export function activeVariants(item: OrderCatalogItem | null | undefined): OrderCatalogVariant[] {
  return (item?.variants ?? []).filter((variant) => variant.isActive !== false);
}

export function activeModifierGroups(
  item: OrderCatalogItem | null | undefined,
): OrderCatalogModifierGroup[] {
  return (item?.modifierGroups ?? [])
    .filter((group) => group.isActive !== false)
    .map((group) => ({
      ...group,
      options: group.options.filter((option) => option.isActive !== false),
    }))
    .filter((group) => group.options.length > 0);
}

/** True when picking this item needs the options panel (variants, add-ons or timing). */
export function itemHasOptions(item: OrderCatalogItem | null | undefined): boolean {
  if (!item) return false;
  const variants = activeVariants(item).length || item.variantCount;
  const groups = activeModifierGroups(item).length || item.modifierGroupCount;
  return variants > 0 || groups > 0 || item.timingMode !== "none";
}

/** Build a draft line from a catalog item, auto-selecting a single variant. */
export function lineFromCatalogItem(item: OrderCatalogItem): OrderDraftLine {
  const variants = activeVariants(item);
  const autoVariant = variants.length === 1 ? variants[0] : null;
  const basePricePaise =
    autoVariant?.pricePaise != null ? autoVariant.pricePaise : item.basePricePaise;
  const recurring = Boolean(item.recurringInterval);
  return {
    ...emptyDraftLine(),
    catalogItemId: item.id,
    variantId: autoVariant?.id ?? null,
    name: item.name,
    itemType: item.fulfillmentType,
    qty: String(item.minQty > 0 ? item.minQty : 1),
    basePricePaise,
    timingMode: item.timingMode,
    scheduleLabel: recurring ? `Renews ${item.recurringInterval}` : null,
  };
}

export function isCustomLine(line: OrderDraftLine): boolean {
  return !line.catalogItemId;
}

/**
 * Align a catalog line with freshly loaded item detail: auto-select a sole
 * variant and drop stale selections. Returns the same object when nothing
 * changed so callers can avoid re-renders.
 */
export function reconcileLineWithItem(
  line: OrderDraftLine,
  item: OrderCatalogItem,
): OrderDraftLine {
  if (line.catalogItemId !== item.id) return line;
  const variants = activeVariants(item);
  let variantId = line.variantId;
  let basePricePaise = line.basePricePaise;
  if (variants.length > 0) {
    const matched = variants.find((variant) => variant.id === variantId);
    if (matched) {
      basePricePaise = matched.pricePaise ?? item.basePricePaise;
    } else if (variants.length === 1) {
      variantId = variants[0].id;
      basePricePaise = variants[0].pricePaise ?? item.basePricePaise;
    } else {
      variantId = null;
    }
  } else {
    variantId = null;
    basePricePaise = item.basePricePaise;
  }
  const groups = activeModifierGroups(item);
  const allowedOptionIds = new Set(
    groups.flatMap((group) => group.options.map((option) => option.id)),
  );
  const modifiers = line.modifiers.filter(
    (modifier) => modifier.optionId !== null && allowedOptionIds.has(modifier.optionId),
  );
  const modifiersChanged =
    modifiers.length !== line.modifiers.length ||
    modifiers.some((modifier, index) => modifier !== line.modifiers[index]);
  if (
    variantId === line.variantId &&
    basePricePaise === line.basePricePaise &&
    !modifiersChanged
  ) {
    return line;
  }
  return { ...line, variantId, basePricePaise, modifiers };
}

export function modifierDeltaPaise(line: OrderDraftLine): number {
  return line.modifiers.reduce((sum, modifier) => sum + Number(modifier.priceDeltaPaise ?? 0), 0);
}

/** Displayed unit price: explicit override/base + add-on deltas. */
export function lineEffectiveUnitPaise(
  line: OrderDraftLine,
  item?: OrderCatalogItem | null,
): number {
  const base = line.unitPricePaise ?? line.basePricePaise ?? item?.basePricePaise ?? 0;
  return Math.max(0, base) + modifierDeltaPaise(line);
}

export function lineGrossPaise(line: OrderDraftLine, item?: OrderCatalogItem | null): number {
  const qty = Number(line.qty) || 0;
  return Math.round(qty * lineEffectiveUnitPaise(line, item));
}

export function lineNetPaise(line: OrderDraftLine, item?: OrderCatalogItem | null): number {
  const gross = lineGrossPaise(line, item);
  return Math.max(0, gross - Math.min(line.lineDiscountPaise, gross));
}

export function modifierSummary(line: OrderDraftLine): string {
  return line.modifiers
    .map((modifier) => modifier.optionLabel)
    .filter(Boolean)
    .join(" · ");
}

export function roundOffPaise(draft: OrderDraft): number {
  return draft.roundOff.trim() === "" ? 0 : rupeesToPaise(draft.roundOff);
}

export function chargeAmountPaise(charge: OrderDraftCharge): number {
  return rupeesToPaise(charge.amount);
}

export function chargeIsValid(charge: OrderDraftCharge): boolean {
  return charge.label.trim() !== "" && chargeAmountPaise(charge) > 0;
}

export function discountValueForPayload(draft: OrderDraft): number {
  if (draft.discountType === "percent") {
    return Math.min(Math.max(Math.round((Number(draft.discountValue) || 0) * 100), 0), 10000);
  }
  if (draft.discountType === "flat") {
    return Math.max(rupeesToPaise(draft.discountValue), 0);
  }
  return 0;
}

/**
 * Client-side estimate used while the server preview is loading and by the
 * offline counter (which has no GST). Includes line discounts, order discount,
 * extra charges and explicit round-off.
 */
export function estimateOrderTotals(
  draft: OrderDraft,
  itemsById?: Map<string, OrderCatalogItem>,
): OrderPreviewTotals {
  const items = itemsById ?? new Map<string, OrderCatalogItem>();
  let subtotal = 0;
  let lineDiscountTotal = 0;
  for (const line of draft.lines) {
    const item = line.catalogItemId ? items.get(line.catalogItemId) : null;
    const gross = lineGrossPaise(line, item);
    subtotal += gross;
    lineDiscountTotal += Math.min(line.lineDiscountPaise, gross);
  }
  const baseAfterLineDiscount = Math.max(subtotal - lineDiscountTotal, 0);
  let orderDiscount = 0;
  if (draft.discountType === "flat") {
    orderDiscount = Math.min(Math.max(rupeesToPaise(draft.discountValue), 0), baseAfterLineDiscount);
  } else if (draft.discountType === "percent") {
    const percent = Math.min(Math.max(Number(draft.discountValue) || 0, 0), 100);
    orderDiscount = Math.round((baseAfterLineDiscount * percent) / 100);
  }
  const extraCharges = draft.charges
    .filter(chargeIsValid)
    .reduce((sum, charge) => sum + chargeAmountPaise(charge), 0);
  const exact = baseAfterLineDiscount - orderDiscount + extraCharges;
  const adjustment = roundOffPaise(draft);
  const grandTotal = Math.max(0, exact + adjustment);
  return {
    subtotal_paise: subtotal,
    line_discount_paise: lineDiscountTotal,
    discount_paise: lineDiscountTotal + orderDiscount,
    extra_charges_paise: extraCharges,
    total_tax_paise: 0,
    round_off_paise: grandTotal - exact,
    grand_total_paise: grandTotal,
  };
}

export function itemUnitPriceLabel(item: OrderCatalogItem | null | undefined): string {
  if (!item) return "";
  if (item.pricingMode === "ask_price" || item.basePricePaise == null) return "Price on request";
  if (item.pricingMode === "starts_from") return `From ₹${paiseToRupees(item.basePricePaise)}`;
  if (item.basePricePaise === 0) return "Free";
  return `₹${paiseToRupees(item.basePricePaise)}`;
}

/**
 * All blocking checks the composer can know locally. The workspace also runs
 * the server preview (same rules as create_order) and merges its issues.
 */
export function validateOrderDraft(
  draft: OrderDraft,
  itemsById: Map<string, OrderCatalogItem>,
  capabilities: OrderComposerCapabilities,
): OrderComposerIssue[] {
  const issues: OrderComposerIssue[] = [];
  if (draft.lines.length === 0) {
    issues.push({
      code: "ORDER_EMPTY",
      message: "Add at least one item.",
      section: "items",
    });
  }
  if (draft.lines.length > 100) {
    issues.push({
      code: "TOO_MANY_LINES",
      message: "An order can have at most 100 lines.",
      section: "items",
    });
  }
  for (const line of draft.lines) {
    const item = line.catalogItemId ? itemsById.get(line.catalogItemId) : null;
    if (isCustomLine(line)) {
      if (!line.name.trim()) {
        issues.push({
          code: "CUSTOM_LINE_INCOMPLETE",
          message: "Custom items need a name.",
          lineKey: line.key,
          section: "items",
        });
      }
      if (line.unitPricePaise === null) {
        issues.push({
          code: "CUSTOM_LINE_INCOMPLETE",
          message: "Custom items need a price.",
          lineKey: line.key,
          section: "items",
        });
      }
    } else if (item) {
      const variants = activeVariants(item);
      if (variants.length > 0 && !line.variantId) {
        issues.push({
          code: "VARIANT_REQUIRED",
          message: `Choose an option for ${item.name}.`,
          lineKey: line.key,
          section: "items",
        });
      }
      for (const group of activeModifierGroups(item)) {
        const chosen = line.modifiers.filter((modifier) =>
          group.options.some((option) => option.id === modifier.optionId),
        ).length;
        if (group.isRequired && chosen < Math.max(group.minSelect, 1)) {
          issues.push({
            code: "MODIFIER_REQUIRED",
            message: `Choose from ${group.name} for ${item.name}.`,
            lineKey: line.key,
            section: "items",
          });
        }
      }
      if (line.timingMode === "exact_slot" && !line.startsAt) {
        issues.push({
          code: "SLOT_REQUIRED",
          message: `Pick a time slot for ${item.name}.`,
          lineKey: line.key,
          section: "items",
        });
      }
      if (line.timingMode === "date_window" && !line.preferredDate) {
        issues.push({
          code: "DATE_REQUIRED",
          message: `Pick a preferred date for ${item.name}.`,
          lineKey: line.key,
          section: "items",
        });
      }
      const qty = Number(line.qty);
      if (!(qty > 0)) {
        issues.push({
          code: "QTY_REQUIRED",
          message: `Quantity for ${item.name} must be above zero.`,
          lineKey: line.key,
          section: "items",
        });
      } else if (qty < item.minQty) {
        issues.push({
          code: "QTY_BELOW_MINIMUM",
          message: `Minimum quantity for ${item.name} is ${item.minQty}.`,
          lineKey: line.key,
          section: "items",
        });
      } else if (item.maxQty !== null && qty > item.maxQty) {
        issues.push({
          code: "QTY_ABOVE_MAXIMUM",
          message: `Maximum quantity for ${item.name} is ${item.maxQty}.`,
          lineKey: line.key,
          section: "items",
        });
      }
      if (draft.accepted && line.unitPricePaise === null) {
        if (item.pricingMode === "ask_price") {
          issues.push({
            code: "ORDER_PRICE_FINALIZATION_REQUIRED",
            message: `Set a final price for ${item.name}, or save as request.`,
            lineKey: line.key,
            section: "items",
          });
        } else if (item.pricingMode === "starts_from") {
          issues.push({
            code: "ORDER_PRICE_FINALIZATION_REQUIRED",
            message: `Confirm the final price for ${item.name}, or save as request.`,
            lineKey: line.key,
            section: "items",
          });
        }
      }
    }
  }
  if (capabilities.canPrice) {
    for (const charge of draft.charges) {
      if (!chargeIsValid(charge)) {
        issues.push({
          code: "EXTRA_CHARGE_INCOMPLETE",
          message: "Every extra charge needs a label and an amount above zero.",
          section: "charges",
        });
      }
    }
    if (draft.discountType === "percent" && Number(draft.discountValue) > 100) {
      issues.push({
        code: "DISCOUNT_TOO_HIGH",
        message: "Percent discount cannot be more than 100.",
        section: "charges",
      });
    }
    if (Math.abs(roundOffPaise(draft)) > 9999) {
      issues.push({
        code: "ROUND_OFF_OUT_OF_RANGE",
        message: "Round off adjustment must be between -₹99.99 and ₹99.99.",
        section: "charges",
      });
    }
    if (draft.charges.length > 10) {
      issues.push({
        code: "TOO_MANY_CHARGES",
        message: "An order can have at most 10 extra charges.",
        section: "charges",
      });
    }
  }
  if (draft.accepted && draft.customer?.isBlocked) {
    issues.push({
      code: "CUSTOMER_BLOCKED",
      message: `${draft.customer.name} is blocked. Unblock them first, or remove the customer link.`,
      section: "customer",
    });
  }
  if (draft.payment.enabled && (Number(draft.payment.amount) || 0) <= 0) {
    issues.push({
      code: "PAYMENT_AMOUNT_REQUIRED",
      message: "Enter the payment amount received, or turn off Pay now.",
      section: "payment",
    });
  }
  return issues;
}

/**
 * Convert the draft into the workspace `POST /orders` payload. This is also
 * the preview payload, so the totals the merchant sees are computed from
 * exactly the same shape that will be saved.
 */
export function buildOrderPayload(
  draft: OrderDraft,
  capabilities: OrderComposerCapabilities,
): OrderCreatePayload {
  const lines: OrderCreateLinePayload[] = draft.lines.map((line) => {
    const timingMode: OrderTimingMode = line.startsAt
      ? "exact_slot"
      : line.preferredDate
        ? "date_window"
        : line.timingMode;
    return {
      catalog_item_id: line.catalogItemId,
      variant_id: line.catalogItemId ? line.variantId : null,
      name: line.catalogItemId ? null : line.name.trim() || null,
      item_type: line.itemType,
      qty: Number(line.qty) || 0,
      unit_price_paise: line.unitPricePaise,
      line_discount_paise: capabilities.canPrice ? line.lineDiscountPaise : 0,
      selected_modifiers: line.modifiers.map((modifier) => ({
        option_id: modifier.optionId,
        group_name: modifier.groupName,
        option_label: modifier.optionLabel,
        price_delta_paise: modifier.priceDeltaPaise,
      })),
      customer_note: line.customerNote.trim() || null,
      timing_mode: timingMode,
      preferred_label: line.preferredDate ?? line.scheduleLabel ?? null,
      preferred_date: line.preferredDate,
      preferred_window: line.preferredWindow,
      starts_at: line.startsAt,
      ends_at: line.endsAt,
      schedule_label: line.scheduleLabel,
      tax_rate_bps: line.catalogItemId ? null : line.taxRateBps,
      hsn_sac_code: line.catalogItemId ? null : line.hsnSacCode,
    };
  });

  const extraCharges: OrderCreateExtraChargePayload[] = capabilities.canPrice
    ? draft.charges
        .filter(chargeIsValid)
        .map((charge) => ({
          label: charge.label.trim(),
          charge_type: charge.chargeType,
          amount_paise: chargeAmountPaise(charge),
          is_taxable:
            charge.chargeType === "security_deposit" ? false : charge.isTaxable,
          tax_rate_bps: capabilities.gstEnabled
            ? Math.min(Math.max(Math.round((Number(charge.taxRate) || 0) * 100), 0), 10000)
            : 0,
          is_tax_inclusive: charge.isTaxInclusive,
          hsn_sac_code: capabilities.gstEnabled
            ? charge.hsnSacCode.trim() || null
            : null,
        }))
    : [];

  return {
    customer_id: draft.customer?.id ?? null,
    buyer_name: draft.buyerName.trim() || null,
    buyer_phone: draft.buyerPhone.trim() || null,
    buyer_address: capabilities.customerAddressEnabled
      ? draft.buyerAddress.trim() || null
      : null,
    buyer_company_name: capabilities.customerGstEnabled
      ? draft.buyerCompanyName.trim() || null
      : null,
    buyer_legal_name: capabilities.customerGstEnabled
      ? draft.buyerLegalName.trim() || null
      : null,
    buyer_gstin: capabilities.customerGstEnabled
      ? draft.buyerGstin.trim() || null
      : null,
    buyer_state_code: capabilities.customerGstEnabled
      ? draft.buyerStateCode.trim() || null
      : null,
    fulfillment_mode: draft.fulfillmentMode || null,
    discount_type: capabilities.canPrice ? draft.discountType : "none",
    discount_value: capabilities.canPrice ? discountValueForPayload(draft) : 0,
    discount_label:
      capabilities.canPrice && draft.discountType !== "none"
        ? draft.discountLabel.trim() || null
        : null,
    round_off_paise: capabilities.canPrice ? roundOffPaise(draft) : 0,
    extra_charges: extraCharges,
    lines,
    customer_note: draft.customerNote.trim() || null,
    accepted: draft.accepted,
  };
}

/** Copy a picked customer's saved details into the draft header fields. */
export function linkCustomerToDraft(
  draft: OrderDraft,
  customer: OrderCustomerOption | null,
): OrderDraft {
  if (!customer) {
    return {
      ...draft,
      customer: null,
      buyerName: "",
      buyerPhone: "",
      buyerAddress: "",
      buyerCompanyName: "",
      buyerLegalName: "",
      buyerGstin: "",
      buyerStateCode: "",
    };
  }
  return {
    ...draft,
    customer,
    buyerName: customer.name,
    buyerPhone: customer.phone ?? "",
    buyerAddress: customer.address ?? "",
    buyerCompanyName: customer.companyName ?? "",
    buyerLegalName: customer.legalName ?? "",
    buyerGstin: customer.gstin ?? "",
    buyerStateCode: customer.stateCode ?? "",
  };
}

export function formatCustomerBalance(balancePaise: number | undefined): string | null {
  const balance = Number(balancePaise ?? 0);
  if (!balance) return null;
  if (balance > 0) return `Owes ₹${paiseToRupees(balance)}`;
  return `Advance ₹${paiseToRupees(Math.abs(balance))}`;
}

export function paymentModes(): Array<{ value: OrderPaymentMode; label: string }> {
  return [
    { value: "cash", label: "Cash" },
    { value: "upi", label: "UPI" },
    { value: "card", label: "Card" },
    { value: "bank_transfer", label: "Bank transfer" },
    { value: "other", label: "Other" },
  ];
}

export const PREFERRED_WINDOWS: Array<{ value: PreferredWindow; label: string }> = [
  { value: "anytime", label: "Anytime that day" },
  { value: "morning", label: "Morning" },
  { value: "afternoon", label: "Afternoon" },
  { value: "evening", label: "Evening" },
];


