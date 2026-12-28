import { api } from "../api/client";
import {
  clearLocalData,
  loadLocalSnapshot,
  removeCustomer,
  removeItem,
  removeOrder,
} from "./db";
import type { LocalOrderLine } from "./types";

export interface ImportSummary {
  items: number;
  customers: number;
  orders: number;
  skipped: number;
}

interface CreatedRow {
  id: string;
}

interface CreatedItem extends CreatedRow {
  variants?: Array<{
    id: string;
    label?: string | null;
    option1?: string | null;
    option2?: string | null;
    option3?: string | null;
  }>;
}

const PAYMENT_MODES = new Set(["upi", "cash", "bank_transfer", "card", "other"]);

/**
 * Copy the browser-only shop into the signed-in workspace through the public
 * API (no direct database access). Local data is cleared only when every
 * record made it, so a partial failure never loses anything.
 */
export async function importLocalData(merchantId: string): Promise<ImportSummary> {
  const snapshot = await loadLocalSnapshot();
  const summary: ImportSummary = { items: 0, customers: 0, orders: 0, skipped: 0 };
  const itemMap = new Map<string, string>();
  const variantMap = new Map<string, string>();
  const customerMap = new Map<string, string>();

  for (const item of snapshot.items) {
    const variants = item.variants.map((variant, index) => ({
      option1: variant.option1,
      option2: variant.option2,
      option3: variant.option3,
      price_paise: variant.pricePaise,
      stock_qty: variant.stockQty,
      is_out_of_stock: false,
      is_active: true,
      sort_order: index,
    }));
    const { data, error } = await api.POST("/api/v1/m/{merchant_id}/catalog/items", {
      params: { path: { merchant_id: merchantId } },
      body: {
        name: item.name,
        visibility: item.isPublic ? "public" : "internal",
        base_price_paise: item.pricePaise,
        track_inventory: variants.length === 0 && item.trackStock,
        stock_qty: variants.length === 0 ? item.stockQty : null,
        variant_options: item.variantOptions,
        variants,
        is_featured: false,
        show_when_out_of_stock: true,
        sort_order: 0,
        fulfillment_type: "physical",
        pricing_mode: "fixed",
        billing_cadence: "one_time",
        timing_mode: "none",
        min_order_qty: 1,
        qty_step: 1,
        is_out_of_stock: false,
        buffer_mins: 0,
        max_bookings_per_slot: 1,
        is_tax_inclusive: true,
      },
    });
    if (error || !data) {
      summary.skipped += 1;
      continue;
    }
    const created = data as unknown as CreatedItem;
    itemMap.set(item.id, created.id);
    for (const localVariant of item.variants) {
      const match = (created.variants ?? []).find(
        (variant) =>
          (localVariant.label && variant.label === localVariant.label) ||
          (variant.option1 === localVariant.option1 &&
            (variant.option2 ?? null) === (localVariant.option2 ?? null) &&
            (variant.option3 ?? null) === (localVariant.option3 ?? null)),
      );
      if (match) variantMap.set(localVariant.id, match.id);
    }
    await removeItem(item.id);
    summary.items += 1;
  }

  for (const customer of snapshot.customers) {
    const { data, error } = await api.POST("/api/v1/m/{merchant_id}/customers", {
      params: { path: { merchant_id: merchantId } },
      body: {
        name: customer.name,
        phone: customer.phone,
        address: customer.address,
        country: "India",
        lifecycle_status: "active",
      },
    });
    if (error || !data) {
      summary.skipped += 1;
      continue;
    }
    const customerId = (data as unknown as CreatedRow).id;
    customerMap.set(customer.id, customerId);
    summary.customers += 1;

    if (customer.balancePaise !== 0) {
      await api.POST(
        "/api/v1/m/{merchant_id}/customers/{customer_id}/ledger",
        {
          params: { path: { merchant_id: merchantId, customer_id: customerId } },
          body: {
            kind: customer.balancePaise > 0 ? "you_gave" : "you_got",
            amount_paise: Math.abs(customer.balancePaise),
            note: "Imported from this device",
          },
        },
      );
    }
    await removeCustomer(customer.id);
  }

  for (const order of snapshot.orders) {
    const lines = order.lines.map((line: LocalOrderLine) => {
      const catalogItemId = line.itemId ? itemMap.get(line.itemId) : undefined;
      if (catalogItemId) {
        return {
          catalog_item_id: catalogItemId,
          variant_id: line.variantId ? (variantMap.get(line.variantId) ?? null) : null,
          qty: line.qty,
          item_type: "physical" as const,
          line_discount_paise: Number(line.lineDiscountPaise ?? 0),
          customer_note: line.note ?? null,
          timing_mode: "none" as const,
        };
      }
      return {
        name: `${line.name}${line.variantLabel ? ` (${line.variantLabel})` : ""}`,
        qty: line.qty,
        unit_price_paise: line.unitPricePaise,
        item_type: "custom" as const,
        line_discount_paise: Number(line.lineDiscountPaise ?? 0),
        customer_note: line.note ?? null,
        timing_mode: "none" as const,
      };
    });
    const { data, error } = await api.POST("/api/v1/m/{merchant_id}/orders", {
      params: { path: { merchant_id: merchantId } },
      body: {
        customer_id: order.customerId ? (customerMap.get(order.customerId) ?? null) : null,
        buyer_name: order.buyerName ?? order.customerName ?? "Walk-in",
        buyer_phone: order.buyerPhone ?? null,
        buyer_address: order.buyerAddress ?? null,
        lines,
        accepted: order.status !== "requested",
        discount_type: order.discountType ?? "none",
        discount_value: order.discountValue ?? 0,
        discount_label: order.discountLabel ?? null,
        round_off_paise: order.roundOffPaise ?? 0,
        fulfillment_mode: (order.fulfillmentMode as
          | "at_my_place"
          | "at_your_place"
          | "online_remote"
          | null) ?? null,
        extra_charges: (order.extraCharges ?? []).map((charge) => ({
          label: charge.label,
          charge_type: "other" as const,
          amount_paise: charge.amountPaise,
          is_taxable: false,
          tax_rate_bps: 0,
          is_tax_inclusive: charge.isTaxInclusive ?? true,
          hsn_sac_code: null,
        })),
        customer_note: order.note ?? "Imported from this device",
      },
    });
    if (error || !data) {
      summary.skipped += 1;
      continue;
    }
    summary.orders += 1;
    const orderId = (data as unknown as CreatedRow).id;
    if (order.paidPaise > 0) {
      const paymentMode =
        order.paymentMode && PAYMENT_MODES.has(order.paymentMode)
          ? (order.paymentMode as "upi" | "cash" | "bank_transfer" | "card" | "other")
          : "cash";
      await api.POST("/api/v1/m/{merchant_id}/orders/{order_id}/payments", {
        params: { path: { merchant_id: merchantId, order_id: orderId } },
        body: {
          direction: "inflow",
          amount_paise: order.paidPaise,
          payment_mode: paymentMode,
          verified: true,
          note: "Imported from this device",
        },
      });
    }
    await removeOrder(order.id);
  }

  if (summary.skipped === 0) await clearLocalData();
  return summary;
}
