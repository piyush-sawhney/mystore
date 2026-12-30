import { ListOrdered, Plus } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import { OrderComposerSheet } from "../../components/order/OrderComposerSheet";
import { lineEffectiveUnitPaise } from "../../components/order/draft";
import type {
  OrderCatalogItem,
  OrderComposerGateway,
  OrderCreatePayload,
  OrderCustomerOption,
  OrderDraft,
  OrderNewCustomerInput,
  OrderSubmitResult,
} from "../../components/order/types";
import { Button } from "../../components/ui/Button";
import { Chip } from "../../components/ui/Chip";
import { EmptyStateCard } from "../../components/ui/EmptyStateCard";
import { SearchInput } from "../../components/ui/Field";
import { MoneyAmount } from "../../components/ui/MoneyAmount";
import { PageHeader } from "../../components/ui/PageHeader";
import { StatusBadge } from "../../components/ui/StatusBadge";
import { copy } from "../../lib/copy";
import { formatPaise, rupeesToPaise } from "../../lib/money";
import { formatDateTime } from "../../lib/utils";
import { useLocal } from "../LocalProvider";
import type { LocalCustomer, LocalItem, LocalOrder } from "../types";

const filters = [
  { key: "all", label: "All" },
  { key: "open", label: "Open" },
  { key: "done", label: "Done" },
] as const;

function paymentStatus(order: LocalOrder): string {
  if (order.paidPaise <= 0) return "unpaid";
  return order.paidPaise >= order.grandTotalPaise ? "paid" : "partial";
}

function localItemToCatalog(item: LocalItem): OrderCatalogItem {
  return {
    id: item.id,
    name: item.name,
    basePricePaise: item.pricePaise,
    imageUrl: null,
    unitLabel: null,
    categoryId: null,
    pricingMode: "fixed",
    fulfillmentType: "physical",
    timingMode: "none",
    minQty: 1,
    maxQty: null,
    qtyStep: 1,
    maxQtyPerOrder: null,
    trackInventory: item.trackStock,
    stockQty: item.stockQty,
    isOutOfStock:
      item.trackStock && item.stockQty !== null && item.stockQty <= 0,
    variantCount: item.variants.length,
    modifierGroupCount: 0,
    recurringInterval: null,
    visibility: item.isPublic ? "public" : "internal",
    variants: item.variants.map((variant) => ({
      id: variant.id,
      label: variant.label,
      pricePaise: variant.pricePaise,
      isActive: true,
    })),
  };
}

function localCustomerToOption(customer: LocalCustomer): OrderCustomerOption {
  return {
    id: customer.id,
    name: customer.name,
    phone: customer.phone,
    balancePaise: customer.balancePaise,
    isBlocked: false,
    address: customer.address,
  };
}

export function LocalOrdersPage({
  intent,
  onIntentDone,
}: {
  intent: string | null;
  onIntentDone: () => void;
}) {
  const {
    ready,
    items,
    customers,
    orders,
    createOrder,
    setOrderStatus,
    recordPayment,
    addItem,
    addCustomer,
  } = useLocal();
  const [filter, setFilter] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [dueOnly, setDueOnly] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [pickerSearch, setPickerSearch] = useState("");

  useEffect(() => {
    if (intent === "create") {
      setCreateOpen(true);
      onIntentDone();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [intent]);

  const customerPhoneById = useMemo(
    () => new Map(customers.map((customer) => [customer.id, customer.phone ?? ""])),
    [customers],
  );

  // Local orders are all in memory (no pagination), so search/filtering is
  // client-side here — unlike the workspace page, which searches server-side.
  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    return orders.filter((order) => {
      if (filter === "open" && !["requested", "accepted"].includes(order.status)) return false;
      if (filter === "done" && order.status !== "cancelled") return false;
      if (
        dueOnly &&
        (order.status === "cancelled" || order.paidPaise >= order.grandTotalPaise)
      ) {
        return false;
      }
      if (!term) return true;
      const phone = order.customerId ? (customerPhoneById.get(order.customerId) ?? "") : "";
      const haystack = [
        order.orderNumber,
        order.customerName ?? "",
        order.buyerName ?? "",
        phone,
        ...order.lines.map((line) => line.name),
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(term);
    });
  }, [orders, filter, dueOnly, search, customerPhoneById]);
  const hasActiveFilters = filter !== "all" || dueOnly || search.trim().length > 0;

  const catalogItems = useMemo(() => {
    const needle = pickerSearch.trim().toLowerCase();
    return items
      .filter((item) => !needle || item.name.toLowerCase().includes(needle))
      .map((item) => localItemToCatalog(item));
  }, [items, pickerSearch]);

  const onItemsFilterChange = useCallback((search: string) => {
    setPickerSearch(search);
  }, []);

  const searchCustomers = useCallback(
    async (search: string): Promise<OrderCustomerOption[]> => {
      const needle = search.trim().toLowerCase();
      return customers
        .filter(
          (customer) =>
            !needle ||
            customer.name.toLowerCase().includes(needle) ||
            (customer.phone ?? "").toLowerCase().includes(needle),
        )
        .slice(0, 8)
        .map((customer) => localCustomerToOption(customer));
    },
    [customers],
  );

  const createCustomer = useCallback(
    async (input: OrderNewCustomerInput): Promise<OrderCustomerOption> => {
      const created = await addCustomer({
        name: input.name,
        phone: input.phone.trim() || null,
        address: input.address?.trim() || null,
      });
      return localCustomerToOption(created);
    },
    [addCustomer],
  );

  const createItem = useCallback(
    async (input: { name: string; pricePaise: number }): Promise<OrderCatalogItem> => {
      const created = await addItem({
        name: input.name,
        pricePaise: input.pricePaise,
      });
      return localItemToCatalog(created);
    },
    [addItem],
  );

  const submit = useCallback(
    async (payload: OrderCreatePayload, draft: OrderDraft): Promise<OrderSubmitResult> => {
      const allItems = new Map(
        items.map((item) => [item.id, localItemToCatalog(item)]),
      );
      const order = await createOrder({
        customerId: draft.customer?.id ?? null,
        buyerName: draft.buyerName.trim() || null,
        buyerPhone: draft.buyerPhone.trim() || null,
        buyerAddress: draft.buyerAddress.trim() || null,
        lines: draft.lines.map((line) => {
          const item = line.catalogItemId ? (allItems.get(line.catalogItemId) ?? null) : null;
          const variant = item?.variants?.find((entry) => entry.id === line.variantId) ?? null;
          return {
            itemId: line.catalogItemId,
            variantId: line.catalogItemId ? line.variantId : null,
            name: item?.name ?? (line.name.trim() || "Custom item"),
            variantLabel: variant?.label ?? null,
            qty: Number(line.qty) || 0,
            unitPricePaise: lineEffectiveUnitPaise(line, item),
            lineDiscountPaise: line.lineDiscountPaise,
            note: line.customerNote.trim() || null,
            preferredDate: line.preferredDate ?? null,
          };
        }),
        note: draft.customerNote.trim() || null,
        accepted: payload.accepted,
        fulfillmentMode: draft.fulfillmentMode || null,
        discountType: payload.discount_type,
        discountValue: payload.discount_value,
        discountLabel: payload.discount_label,
        extraCharges: payload.extra_charges.map((charge) => ({
          label: charge.label,
          chargeType: charge.charge_type,
          amountPaise: charge.amount_paise,
          isTaxInclusive: charge.is_tax_inclusive,
        })),
        roundOffPaise: payload.round_off_paise,
        payment:
          draft.payment.enabled && Number(draft.payment.amount) > 0
            ? {
                amountPaise: rupeesToPaise(draft.payment.amount),
                mode: draft.payment.mode,
                note: draft.payment.note.trim() || null,
              }
            : null,
      });
      return { orderId: order.id };
    },
    [createOrder, items],
  );

  const gateway: OrderComposerGateway = {
    capabilities: {
      gstEnabled: false,
      customerAddressEnabled: true,
      customerGstEnabled: false,
      canPrice: true,
      slotsEnabled: false,
    },
    items: catalogItems,
    itemsLoading: !ready,
    itemsError: null,
    categories: [],
    onItemsFilterChange,
    searchCustomers,
    createCustomer,
    createItem,
    submit,
  };

  return (
    <div className="space-y-3">
      <PageHeader
        title="Orders"
        balanced
        actions={
          <Button leading={<Plus className="h-4 w-4" />} onClick={() => setCreateOpen(true)}>
            New Order
          </Button>
        }
      />

      <SearchInput
        aria-label="Search orders and bills"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        onClear={() => setSearch("")}
        placeholder="Search name, phone, order no, item…"
      />

      <div className="flex gap-2">
        {filters.map((entry) => (
          <Chip
            key={entry.key}
            active={filter === entry.key}
            onClick={() => setFilter(entry.key)}
          >
            {entry.label}
          </Chip>
        ))}
        <button
          type="button"
          aria-pressed={dueOnly}
          onClick={() => setDueOnly((value) => !value)}
          className={
            dueOnly
              ? "spatial-chip spatial-chip-attention min-h-9 rounded-full border-attention-200 bg-attention-50 px-3.5 text-[13px] font-medium text-attention-700 ring-1 ring-attention-200"
              : "spatial-chip min-h-11 rounded-full border border-border-subtle bg-surface px-3.5 text-[13px] text-ink-secondary"
          }
        >
          Due
        </button>
      </div>

      {visible.length === 0 ? (
        <EmptyStateCard
          icon={<ListOrdered className="h-6 w-6" />}
          title={orders.length ? "No orders or bills match this filter." : copy.empty.orders.title}
          body={
            orders.length
              ? "Try another status filter to see your other orders and bills."
              : copy.empty.orders.body
          }
          action={
            hasActiveFilters ? (
              <Button
                variant="secondary"
                onClick={() => {
                  setSearch("");
                  setDueOnly(false);
                  setFilter("all");
                }}
              >
                Show all orders
              </Button>
            ) : (
              <Button onClick={() => setCreateOpen(true)}>{copy.empty.orders.cta}</Button>
            )
          }
        />
      ) : null}

      <ul className="space-y-2">
        {visible.map((order) => {
          const paid = paymentStatus(order);
          const orderDiscount = Number(order.discountPaise ?? 0);
          const orderExtras = Number(order.extraChargesPaise ?? 0);
          const orderRoundOff = Number(order.roundOffPaise ?? 0);
          const displayName = order.customerName ?? order.buyerName ?? null;
          return (
            <li key={order.id} className="spatial-card rounded-2xl p-3 shadow-e3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-[15px] font-medium">
                    {order.orderNumber}
                    {displayName ? ` · ${displayName}` : " · Walk-in"}
                  </p>
                  <p className="text-[13px] text-ink-secondary">
                    {formatDateTime(order.createdAt)} · {order.lines.length} line
                    {order.lines.length === 1 ? "" : "s"}
                    {order.fulfillmentMode === "at_my_place"
                      ? " · Pickup"
                      : order.fulfillmentMode === "at_your_place"
                        ? " · Delivery"
                        : order.fulfillmentMode === "online_remote"
                          ? " · Online"
                          : ""}
                  </p>
                </div>
                <div className="flex shrink-0 gap-1">
                  <StatusBadge status={order.status} />
                  <StatusBadge status={paid} />
                </div>
              </div>

              <ul className="mt-2 space-y-0.5 border-t border-border-subtle pt-2">
                {order.lines.map((line, index) => (
                  <li
                    key={`${line.itemId ?? "custom"}-${line.variantId ?? ""}-${index}`}
                    className="flex justify-between gap-2 text-[13px] text-ink-secondary"
                  >
                    <span className="min-w-0">
                      <span className="block truncate">
                        {line.qty} × {line.name}
                        {line.variantLabel ? ` (${line.variantLabel})` : ""}
                      </span>
                      {line.preferredDate ? (
                        <span className="block truncate text-[11px] text-ink-muted">
                          Delivery: {line.preferredDate}
                        </span>
                      ) : null}
                      {line.note ? (
                        <span className="block truncate text-[11px] text-ink-muted">
                          {line.note}
                        </span>
                      ) : null}
                    </span>
                    <MoneyAmount
                      paise={Math.max(
                        0,
                        Math.round(line.qty * line.unitPricePaise) -
                          Number(line.lineDiscountPaise ?? 0),
                      )}
                      size="sm"
                      tone="muted"
                    />
                  </li>
                ))}
              </ul>

              {orderDiscount > 0 || orderExtras > 0 || orderRoundOff !== 0 ? (
                <p className="mt-1.5 text-[12px] text-ink-muted">
                  {[
                    orderDiscount > 0 ? `Discount −${formatPaise(orderDiscount)}` : null,
                    orderExtras > 0 ? `Charges +${formatPaise(orderExtras)}` : null,
                    orderRoundOff !== 0
                      ? `Round off ${orderRoundOff > 0 ? "+" : "−"}${formatPaise(
                          Math.abs(orderRoundOff),
                        )}`
                      : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              ) : null}

              {order.note ? (
                <p className="mt-1 text-[12px] text-ink-secondary">Note: {order.note}</p>
              ) : null}

              <div className="mt-2 flex items-center justify-between border-t border-border-subtle pt-2">
                <div>
                  <MoneyAmount paise={order.grandTotalPaise} />
                  {order.paidPaise > 0 && order.paidPaise < order.grandTotalPaise ? (
                    <p className="text-xs text-ink-muted">
                      {Math.round(order.paidPaise / 100)} paid ·{" "}
                      {Math.round((order.grandTotalPaise - order.paidPaise) / 100)} left
                    </p>
                  ) : null}
                </div>
                <div className="flex gap-1.5">
                  {order.status === "requested" ? (
                    <Button
                      className="h-9 min-h-9 px-3 text-[13px]"
                      onClick={() => void setOrderStatus(order.id, "accepted")}
                    >
                      Accept
                    </Button>
                  ) : null}
                  {paid !== "paid" && order.status !== "cancelled" ? (
                    <Button
                      variant="secondary"
                      className="h-9 min-h-9 px-3 text-[13px]"
                      onClick={() =>
                        void recordPayment(order.id, order.grandTotalPaise - order.paidPaise)
                      }
                    >
                      Mark paid
                    </Button>
                  ) : null}
                  {order.status !== "cancelled" ? (
                    <Button
                      variant="danger"
                      className="h-9 min-h-9 px-3 text-[13px]"
                      onClick={() => void setOrderStatus(order.id, "cancelled")}
                    >
                      Cancel
                    </Button>
                  ) : null}
                </div>
              </div>
            </li>
          );
        })}
      </ul>

      <OrderComposerSheet
        open={createOpen}
        onOpenChange={setCreateOpen}
        gateway={gateway}
        title="New Order"
        description="Add items, then save. Stock and Khata update automatically."
      />
    </div>
  );
}
