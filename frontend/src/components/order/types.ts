/**
 * Shared New Order draft model.
 *
 * The workspace (online) and the browser-only local counter (offline) both
 * use the same composer components, so the flow and every control stay in
 * parity. Each side only adapts its catalog/customer data into these shapes
 * and implements the gateway callbacks.
 */

export type OrderDiscountType = "none" | "flat" | "percent";
export type OrderFulfillmentMode = "" | "at_my_place" | "at_your_place" | "online_remote";
export type OrderTimingMode = "none" | "date_window" | "exact_slot";
export type OrderPaymentMode = "cash" | "upi" | "card" | "bank_transfer" | "other";
export type OrderItemType = "physical" | "service" | "digital" | "custom";
export type PreferredWindow = "morning" | "afternoon" | "evening" | "anytime";
export type ChargeType =
  | "delivery"
  | "packaging"
  | "service_fee"
  | "security_deposit"
  | "custom"
  | "other";
export type PricingMode = "fixed" | "starts_from" | "ask_price";

export interface OrderCatalogVariant {
  id: string;
  label: string;
  pricePaise: number | null;
  isActive?: boolean;
}

export interface OrderCatalogModifierOption {
  id: string;
  label: string;
  priceDeltaPaise: number;
  isActive?: boolean;
}

export interface OrderCatalogModifierGroup {
  id: string;
  name: string;
  selectionType: "single" | "multiple";
  isRequired: boolean;
  minSelect: number;
  maxSelect: number | null;
  isActive?: boolean;
  options: OrderCatalogModifierOption[];
}

/** A catalog item as the order composer sees it. */
export interface OrderCatalogItem {
  id: string;
  name: string;
  basePricePaise: number | null;
  imageUrl?: string | null;
  unitLabel?: string | null;
  categoryId?: string | null;
  pricingMode: PricingMode;
  fulfillmentType: OrderItemType;
  timingMode: OrderTimingMode;
  minQty: number;
  maxQty: number | null;
  qtyStep: number;
  maxQtyPerOrder: number | null;
  trackInventory: boolean;
  stockQty: number | null;
  isOutOfStock: boolean;
  variantCount: number;
  modifierGroupCount: number;
  recurringInterval: string | null;
  visibility: string;
  /** Present once the full item detail has been loaded. */
  variants?: OrderCatalogVariant[];
  modifierGroups?: OrderCatalogModifierGroup[];
}

export interface OrderCustomerOption {
  id: string;
  name: string;
  phone?: string | null;
  balancePaise?: number;
  isBlocked?: boolean;
  blockedReason?: string | null;
  address?: string | null;
  companyName?: string | null;
  legalName?: string | null;
  gstin?: string | null;
  stateCode?: string | null;
}

/** Fields collected when creating a customer from the order flow. */
export interface OrderNewCustomerInput {
  name: string;
  phone: string;
  address?: string;
  companyName?: string;
  legalName?: string;
  gstin?: string;
  stateCode?: string;
}

export interface OrderDraftModifier {
  optionId: string | null;
  groupName: string;
  optionLabel: string;
  priceDeltaPaise: number;
}

/** One line of the draft. Catalog lines carry catalogItemId; custom lines do not. */
export interface OrderDraftLine {
  key: string;
  catalogItemId: string | null;
  variantId: string | null;
  name: string;
  itemType: OrderItemType;
  qty: string;
  /** Catalog price for the selected variant/base, before modifier deltas. */
  basePricePaise: number | null;
  /** Explicit base price override / final price (null = use catalog price). */
  unitPricePaise: number | null;
  lineDiscountPaise: number;
  modifiers: OrderDraftModifier[];
  customerNote: string;
  timingMode: OrderTimingMode;
  startsAt: string | null;
  endsAt: string | null;
  preferredDate: string | null;
  preferredWindow: PreferredWindow | null;
  scheduleLabel: string | null;
  taxRateBps: number | null;
  hsnSacCode: string | null;
}

export interface OrderDraftCharge {
  key: string;
  label: string;
  chargeType: ChargeType;
  /** Rupees text, converted to paise at payload time. */
  amount: string;
  hsnSacCode: string;
  /** GST percent text ("18"), converted to basis points at payload time. */
  taxRate: string;
  isTaxable: boolean;
  isTaxInclusive: boolean;
}

export interface OrderDraftPayment {
  enabled: boolean;
  /** Rupees text. */
  amount: string;
  mode: OrderPaymentMode;
  reference: string;
  note: string;
}

export interface OrderDraft {
  customer: OrderCustomerOption | null;
  buyerName: string;
  buyerPhone: string;
  buyerAddress: string;
  buyerCompanyName: string;
  buyerLegalName: string;
  buyerGstin: string;
  buyerStateCode: string;
  fulfillmentMode: OrderFulfillmentMode;
  discountType: OrderDiscountType;
  discountValue: string;
  discountLabel: string;
  charges: OrderDraftCharge[];
  /** Rupees text; empty means an explicit 0 adjustment (no implicit rounding). */
  roundOff: string;
  customerNote: string;
  /** true = Create order (accepted now), false = Save as request. */
  accepted: boolean;
  payment: OrderDraftPayment;
  lines: OrderDraftLine[];
}

export interface OrderCreateLinePayload {
  catalog_item_id: string | null;
  variant_id: string | null;
  name: string | null;
  item_type: OrderItemType;
  qty: number;
  unit_price_paise: number | null;
  line_discount_paise: number;
  selected_modifiers: Array<{
    option_id: string | null;
    group_name: string;
    option_label: string;
    price_delta_paise: number;
  }>;
  customer_note: string | null;
  timing_mode: OrderTimingMode;
  preferred_label: string | null;
  preferred_date: string | null;
  preferred_window: PreferredWindow | null;
  starts_at: string | null;
  ends_at: string | null;
  schedule_label: string | null;
  tax_rate_bps: number | null;
  hsn_sac_code: string | null;
}

export interface OrderCreateExtraChargePayload {
  label: string;
  charge_type: ChargeType;
  amount_paise: number;
  is_taxable: boolean;
  tax_rate_bps: number;
  is_tax_inclusive: boolean;
  hsn_sac_code: string | null;
}

export interface OrderCreatePayload {
  customer_id: string | null;
  buyer_name: string | null;
  buyer_phone: string | null;
  buyer_address: string | null;
  buyer_company_name: string | null;
  buyer_legal_name: string | null;
  buyer_gstin: string | null;
  buyer_state_code: string | null;
  fulfillment_mode: "at_my_place" | "at_your_place" | "online_remote" | null;
  discount_type: OrderDiscountType;
  discount_value: number;
  discount_label: string | null;
  round_off_paise: number;
  extra_charges: OrderCreateExtraChargePayload[];
  lines: OrderCreateLinePayload[];
  customer_note: string | null;
  accepted: boolean;
}

export interface OrderComposerIssue {
  code: string;
  message: string;
  /** Key of the offending draft line, when the issue belongs to a line. */
  lineKey?: string;
  section?: "items" | "customer" | "charges" | "payment" | "order";
}

export interface OrderPreviewIssue {
  code: string;
  title?: string;
  message: string;
  line_index?: number | null;
}

export interface OrderPreviewTotals {
  subtotal_paise: number;
  line_discount_paise?: number;
  discount_paise?: number;
  extra_charges_paise?: number;
  taxable_paise?: number;
  cgst_paise?: number;
  sgst_paise?: number;
  igst_paise?: number;
  total_tax_paise?: number;
  round_off_paise?: number;
  grand_total_paise: number;
  is_inter_state?: boolean;
}

export interface OrderPreviewResult {
  totals: OrderPreviewTotals | null;
  has_unfinalized_pricing: boolean;
  issues: OrderPreviewIssue[];
  gst_enabled: boolean;
  accepted: boolean;
  lines: Array<{ line_index: number; line_total_paise: number; tax_amount_paise: number }>;
}

export interface OrderSubmitResult {
  /** Id of the saved order, so the page can open its detail sheet. */
  orderId?: string;
  /** Order was saved but a follow-up step (e.g. payment) needs attention. */
  warning?: string;
}

export interface OrderComposerCapabilities {
  /** GST engine enabled in the workspace; the local counter has no GST. */
  gstEnabled: boolean;
  customerAddressEnabled: boolean;
  customerGstEnabled: boolean;
  /** Owner/manager: discount, price overrides, custom lines, extra charges. */
  canPrice: boolean;
  /** Workspace with the appointments feature: enables SlotPicker. */
  slotsEnabled: boolean;
  merchantId?: string;
}

/**
 * Everything the composer needs from its environment. The online adapter talks
 * to the API; the offline adapter talks to IndexedDB through LocalProvider.
 */
export interface OrderComposerGateway {
  capabilities: OrderComposerCapabilities;
  items: OrderCatalogItem[];
  itemsLoading: boolean;
  itemsError?: string | null;
  categories: Array<{ id: string; name: string }>;
  /** Picker search / category changed; online adapters re-query the API. */
  onItemsFilterChange: (search: string, categoryId: string | null) => void;
  itemsTotal?: number;
  itemsHasNext?: boolean;
  itemsLoadingMore?: boolean;
  onLoadMoreItems?: () => void;
  /** Workspace: lazily load variants + add-on groups for an item. */
  loadItemDetail?: (itemId: string) => Promise<OrderCatalogItem | null>;
  searchCustomers: (search: string) => Promise<OrderCustomerOption[]>;
  createCustomer?: (input: OrderNewCustomerInput) => Promise<OrderCustomerOption>;
  createItem?: (input: { name: string; pricePaise: number }) => Promise<OrderCatalogItem | null>;
  /** Workspace: open the full Add item flow and return the saved item. */
  openNewItemFlow?: () => Promise<OrderCatalogItem | null>;
  /** Workspace: dry-run totals + validation issues from the server. */
  preview?: (payload: OrderCreatePayload) => Promise<OrderPreviewResult | null>;
  submit: (payload: OrderCreatePayload, draft: OrderDraft) => Promise<OrderSubmitResult | void>;
}
