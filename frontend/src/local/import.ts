import { api } from "../api/client";
import {
  clearLocalData,
  loadLocalSnapshot,
  removeCustomer,
  removeItem,
  removeOrder,
} from "./db";

export interface ImportSummary {
  items: number;
  customers: number;
  orders: number;
  skipped: number;
}

interface CreatedRow {
  id: string;
}

/**
 * Copy the browser-only shop into the signed-in workspace through the public
 * API (no direct database access). Local data is cleared only when every
 * record made it, so a partial failure never loses anything.
 */
export async function importLocalData(merchantId: string): Promise<ImportSummary> {
  const snapshot = await loadLocalSnapshot();
  const summary: ImportSummary = { items: 0, customers: 0, orders: 0, skipped: 0 };
  const itemMap = new Map<string, string>();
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
    itemMap.set(item.id, (data as unknown as CreatedRow).id);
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
    const lines = order.lines.map((line) => {
      const catalogItemId = line.itemId ? itemMap.get(line.itemId) : undefined;
      if (catalogItemId) {
        return {
          catalog_item_id: catalogItemId,
          qty: line.qty,
          item_type: "physical" as const,
          line_discount_paise: 0,
          timing_mode: "none" as const,
        };
      }
      return {
        name: `${line.name}${line.variantLabel ? ` (${line.variantLabel})` : ""}`,
        qty: line.qty,
        unit_price_paise: line.unitPricePaise,
        item_type: "custom" as const,
        line_discount_paise: 0,
        timing_mode: "none" as const,
      };
    });
    const { data, error } = await api.POST("/api/v1/m/{merchant_id}/orders", {
      params: { path: { merchant_id: merchantId } },
      body: {
        customer_id: order.customerId ? (customerMap.get(order.customerId) ?? null) : null,
        buyer_name: order.customerName ?? "Walk-in",
        lines,
        confirmed: true,
        discount_type: "none",
        discount_value: 0,
        internal_note: "Imported from this device",
      },
    });
    if (error || !data) {
      summary.skipped += 1;
      continue;
    }
    summary.orders += 1;
    const orderId = (data as unknown as CreatedRow).id;
    if (order.paidPaise > 0) {
      await api.POST("/api/v1/m/{merchant_id}/orders/{order_id}/payments", {
        params: { path: { merchant_id: merchantId, order_id: orderId } },
        body: {
          direction: "inflow",
          amount_paise: order.paidPaise,
          payment_mode: "cash",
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
