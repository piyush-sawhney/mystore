/** Shapes stored in this browser for the no-account "local counter" mode. */

export interface LocalShop {
  id: "shop";
  name: string;
  whatsapp: string;
  /** Whether customer addresses are asked for. Missing means yes. */
  customerAddress?: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface LocalVariant {
  id: string;
  option1: string;
  option2: string | null;
  option3: string | null;
  label: string;
  pricePaise: number | null;
  stockQty: number | null;
}

export interface LocalItem {
  id: string;
  name: string;
  pricePaise: number;
  variantOptions: Array<{ name: string; values: string[] }>;
  variants: LocalVariant[];
  trackStock: boolean;
  stockQty: number | null;
  isPublic: boolean;
  createdAt: number;
  updatedAt: number;
}

export type LocalLedgerKind =
  | "you_gave"
  | "you_got"
  | "order_charge"
  | "order_payment"
  | "reversal";

export interface LocalLedgerEntry {
  id: string;
  kind: LocalLedgerKind;
  /** Signed: positive increases what the customer owes, negative reduces it. */
  amountPaise: number;
  balanceAfterPaise: number;
  note: string | null;
  createdAt: number;
}

export interface LocalCustomer {
  id: string;
  name: string;
  phone: string | null;
  address: string | null;
  balancePaise: number;
  entries: LocalLedgerEntry[];
  createdAt: number;
  updatedAt: number;
}

export interface LocalOrderLine {
  itemId: string | null;
  variantId: string | null;
  name: string;
  variantLabel: string | null;
  qty: number;
  unitPricePaise: number;
}

export type LocalOrderStatus = "requested" | "confirmed" | "completed" | "canceled";

export interface LocalOrder {
  id: string;
  orderNumber: string;
  customerId: string | null;
  customerName: string | null;
  lines: LocalOrderLine[];
  grandTotalPaise: number;
  paidPaise: number;
  status: LocalOrderStatus;
  note: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface LocalSnapshot {
  shop: LocalShop | null;
  items: LocalItem[];
  customers: LocalCustomer[];
  orders: LocalOrder[];
  meta: Record<string, unknown>;
}

export interface LocalSummary {
  items: number;
  customers: number;
  orders: number;
}
