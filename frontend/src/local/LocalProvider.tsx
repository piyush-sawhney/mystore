import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

import * as store from "./db";
import { computeLocalOrderTotals } from "./orderTotals";
import type {
  LocalCustomer,
  LocalExtraCharge,
  LocalItem,
  LocalLedgerKind,
  LocalOrder,
  LocalOrderLine,
  LocalOrderStatus,
  LocalShop,
  LocalSnapshot,
  LocalVariant,
} from "./types";

export interface ItemInput {
  name: string;
  pricePaise: number;
  variantOptions?: Array<{ name: string; values: string[] }>;
  variants?: Array<Omit<LocalVariant, "id" | "label"> & { label?: string }>;
  trackStock?: boolean;
  stockQty?: number | null;
  isPublic?: boolean;
}

export interface CustomerInput {
  name: string;
  phone?: string | null;
  address?: string | null;
}

export interface OrderInput {
  customerId: string | null;
  buyerName?: string | null;
  buyerPhone?: string | null;
  buyerAddress?: string | null;
  lines: LocalOrderLine[];
  note?: string | null;
  accepted?: boolean;
  fulfillmentMode?: string | null;
  discountType?: "none" | "flat" | "percent";
  discountValue?: number;
  discountLabel?: string | null;
  extraCharges?: LocalExtraCharge[];
  roundOffPaise?: number;
  payment?: {
    amountPaise: number;
    mode: string;
    note?: string | null;
  } | null;
}

interface LocalContextValue {
  ready: boolean;
  shop: LocalShop;
  items: LocalItem[];
  customers: LocalCustomer[];
  orders: LocalOrder[];
  hasData: boolean;
  saveShop: (input: { name: string; whatsapp: string; customerAddress?: boolean }) => Promise<void>;
  addItem: (input: ItemInput) => Promise<LocalItem>;
  updateItem: (id: string, input: ItemInput) => Promise<void>;
  deleteItem: (id: string) => Promise<void>;
  addCustomer: (input: CustomerInput) => Promise<LocalCustomer>;
  updateCustomer: (id: string, patch: Partial<CustomerInput>) => Promise<void>;
  deleteCustomer: (id: string) => Promise<void>;
  addLedgerEntry: (
    customerId: string,
    kind: Extract<LocalLedgerKind, "you_gave" | "you_got">,
    amountPaise: number,
    note?: string | null,
  ) => Promise<void>;
  createOrder: (input: OrderInput) => Promise<LocalOrder>;
  setOrderStatus: (id: string, status: LocalOrderStatus) => Promise<void>;
  recordPayment: (id: string, amountPaise: number) => Promise<void>;
  clearAll: () => Promise<void>;
}

const DEFAULT_SHOP: LocalShop = {
  id: "shop",
  name: "My Shop",
  whatsapp: "",
  createdAt: 0,
  updatedAt: 0,
};

const LocalContext = createContext<LocalContextValue | null>(null);

function newId(): string {
  return crypto.randomUUID();
}

function variantLabel(options: Array<string | null>): string {
  return options.filter(Boolean).join(" / ");
}

export function LocalProvider({ children }: { children: ReactNode }) {
  const [snapshot, setSnapshot] = useState<LocalSnapshot | null>(null);

  const refresh = useCallback(async () => {
    const snap = await store.loadLocalSnapshot();
    // Older local shops stored confirmed/completed/canceled; the status
    // vocabulary is now requested/accepted/cancelled like the cloud orders.
    const legacy: Record<string, LocalOrderStatus> = {
      confirmed: "accepted",
      completed: "accepted",
      canceled: "cancelled",
    };
    snap.orders = snap.orders.map((order) => ({
      ...order,
      status: legacy[order.status as string] ?? order.status,
    }));
    setSnapshot(snap);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const saveShop = useCallback(
    async (input: { name: string; whatsapp: string; customerAddress?: boolean }) => {
      const current = snapshot?.shop;
      const now = Date.now();
      await store.saveShop({
        id: "shop",
        name: input.name.trim() || "My Shop",
        whatsapp: input.whatsapp.trim(),
        customerAddress: input.customerAddress ?? current?.customerAddress ?? true,
        createdAt: current?.createdAt ?? now,
        updatedAt: now,
      });
      await refresh();
    },
    [snapshot?.shop, refresh],
  );

  const addItem = useCallback(
    async (input: ItemInput) => {
      const now = Date.now();
      const item: LocalItem = {
        id: newId(),
        name: input.name.trim(),
        pricePaise: input.pricePaise,
        variantOptions: input.variantOptions ?? [],
        variants: (input.variants ?? []).map((variant) => ({
          ...variant,
          id: newId(),
          label:
            variant.label ??
            variantLabel([variant.option1, variant.option2, variant.option3]),
        })),
        trackStock: Boolean(input.trackStock),
        stockQty: input.stockQty ?? null,
        isPublic: input.isPublic ?? true,
        createdAt: now,
        updatedAt: now,
      };
      await store.saveItem(item);
      await refresh();
      return item;
    },
    [refresh],
  );

  const updateItem = useCallback(
    async (id: string, input: ItemInput) => {
      const current = await store.getItem(id);
      if (!current) return;
      await store.saveItem({
        ...current,
        name: input.name.trim(),
        pricePaise: input.pricePaise,
        variantOptions: input.variantOptions ?? [],
        variants: (input.variants ?? []).map((variant) => ({
          ...variant,
          id: newId(),
          label:
            variant.label ??
            variantLabel([variant.option1, variant.option2, variant.option3]),
        })),
        trackStock: Boolean(input.trackStock),
        stockQty: input.stockQty ?? null,
        isPublic: input.isPublic ?? true,
        updatedAt: Date.now(),
      });
      await refresh();
    },
    [refresh],
  );

  const deleteItem = useCallback(
    async (id: string) => {
      await store.removeItem(id);
      await refresh();
    },
    [refresh],
  );

  const addCustomer = useCallback(
    async (input: CustomerInput) => {
      const now = Date.now();
      const customer: LocalCustomer = {
        id: newId(),
        name: input.name.trim(),
        phone: input.phone?.trim() || null,
        address: input.address?.trim() || null,
        balancePaise: 0,
        entries: [],
        createdAt: now,
        updatedAt: now,
      };
      await store.saveCustomer(customer);
      await refresh();
      return customer;
    },
    [refresh],
  );

  const updateCustomer = useCallback(
    async (id: string, patch: Partial<CustomerInput>) => {
      const current = await store.getCustomer(id);
      if (!current) return;
      await store.saveCustomer({
        ...current,
        name: patch.name?.trim() || current.name,
        phone: patch.phone === undefined ? current.phone : patch.phone?.trim() || null,
        address:
          patch.address === undefined ? current.address : patch.address?.trim() || null,
        updatedAt: Date.now(),
      });
      await refresh();
    },
    [refresh],
  );

  const deleteCustomer = useCallback(
    async (id: string) => {
      await store.removeCustomer(id);
      await refresh();
    },
    [refresh],
  );

  const applyCustomerEntry = useCallback(
    async (
      customerId: string,
      kind: LocalLedgerKind,
      signedAmountPaise: number,
      note: string | null,
    ) => {
      const customer = await store.getCustomer(customerId);
      if (!customer) return;
      const balance = customer.balancePaise + signedAmountPaise;
      await store.saveCustomer({
        ...customer,
        balancePaise: balance,
        entries: [
          {
            id: newId(),
            kind,
            amountPaise: signedAmountPaise,
            balanceAfterPaise: balance,
            note,
            createdAt: Date.now(),
          },
          ...customer.entries,
        ],
        updatedAt: Date.now(),
      });
    },
    [],
  );

  const addLedgerEntry = useCallback(
    async (
      customerId: string,
      kind: "you_gave" | "you_got",
      amountPaise: number,
      note?: string | null,
    ) => {
      await applyCustomerEntry(
        customerId,
        kind,
        kind === "you_gave" ? amountPaise : -amountPaise,
        note ?? null,
      );
      await refresh();
    },
    [applyCustomerEntry, refresh],
  );

  const moveStock = useCallback(
    async (itemId: string | null, variantId: string | null, delta: number) => {
      if (!itemId) return;
      const item = await store.getItem(itemId);
      if (!item) return;
      if (variantId) {
        await store.saveItem({
          ...item,
          variants: item.variants.map((variant) =>
            variant.id === variantId && variant.stockQty !== null
              ? { ...variant, stockQty: variant.stockQty + delta }
              : variant,
          ),
          updatedAt: Date.now(),
        });
      } else if (item.trackStock && item.stockQty !== null) {
        await store.saveItem({ ...item, stockQty: item.stockQty + delta, updatedAt: Date.now() });
      }
    },
    [],
  );

  const createOrder = useCallback(
    async (input: OrderInput) => {
      const now = Date.now();
      const totals = computeLocalOrderTotals(input.lines, {
        discountType: input.discountType,
        discountValue: input.discountValue,
        extraCharges: input.extraCharges,
        roundOffPaise: input.roundOffPaise,
      });
      const accepted = input.accepted !== false;
      const customer = input.customerId
        ? await store.getCustomer(input.customerId)
        : undefined;
      let order: LocalOrder = {
        id: newId(),
        orderNumber: await store.nextLocalOrderNumber(),
        customerId: input.customerId,
        customerName: customer?.name ?? null,
        buyerName: input.buyerName?.trim() || customer?.name || null,
        buyerPhone: input.buyerPhone?.trim() || customer?.phone || null,
        buyerAddress:
          input.buyerAddress?.trim() || customer?.address || null,
        lines: input.lines,
        subtotalPaise: totals.subtotalPaise,
        discountPaise: totals.discountPaise,
        extraChargesPaise: totals.extraChargesPaise,
        roundOffPaise: totals.roundOffPaise,
        discountType: input.discountType ?? "none",
        discountValue: input.discountValue ?? 0,
        discountLabel: input.discountLabel ?? null,
        extraCharges: input.extraCharges ?? [],
        fulfillmentMode: input.fulfillmentMode ?? null,
        grandTotalPaise: totals.grandTotalPaise,
        paidPaise: 0,
        paymentMode: null,
        status: accepted ? "accepted" : "requested",
        note: input.note ?? null,
        createdAt: now,
        updatedAt: now,
      };
      await store.saveOrder(order);
      if (accepted) {
        for (const line of input.lines) {
          await moveStock(line.itemId, line.variantId, -line.qty);
        }
        if (input.customerId) {
          await applyCustomerEntry(
            input.customerId,
            "order_charge",
            totals.grandTotalPaise,
            `Order ${order.orderNumber}`,
          );
        }
      }
      if (input.payment && input.payment.amountPaise > 0) {
        const applied = Math.min(input.payment.amountPaise, order.grandTotalPaise);
        if (applied > 0) {
          order = {
            ...order,
            paidPaise: applied,
            paymentMode: input.payment.mode,
            updatedAt: Date.now(),
          };
          await store.saveOrder(order);
          if (order.customerId) {
            await applyCustomerEntry(
              order.customerId,
              "order_payment",
              -applied,
              `Payment for ${order.orderNumber}`,
            );
          }
        }
      }
      await refresh();
      return order;
    },
    [applyCustomerEntry, moveStock, refresh],
  );

  const setOrderStatus = useCallback(
    async (id: string, status: LocalOrderStatus) => {
      const order = await store.getOrder(id);
      if (!order || order.status === status) return;
      const previous = order.status as string;
      if (status === "accepted" && previous === "requested") {
        // Accepting a saved request applies the same side effects as a direct
        // order: stock out and a Khata charge for the total.
        for (const line of order.lines) {
          await moveStock(line.itemId, line.variantId, -line.qty);
        }
        if (order.customerId) {
          await applyCustomerEntry(
            order.customerId,
            "order_charge",
            order.grandTotalPaise,
            `Order ${order.orderNumber}`,
          );
        }
      }
      if (status === "cancelled" && previous === "accepted") {
        for (const line of order.lines) {
          await moveStock(line.itemId, line.variantId, line.qty);
        }
        if (order.customerId) {
          await applyCustomerEntry(
            order.customerId,
            "reversal",
            -order.grandTotalPaise,
            `Canceled ${order.orderNumber}`,
          );
        }
      }
      await store.saveOrder({ ...order, status, updatedAt: Date.now() });
      await refresh();
    },
    [applyCustomerEntry, moveStock, refresh],
  );

  const recordPayment = useCallback(
    async (id: string, amountPaise: number) => {
      const order = await store.getOrder(id);
      if (!order || amountPaise <= 0) return;
      const applied = Math.min(amountPaise, order.grandTotalPaise - order.paidPaise);
      if (applied <= 0) return;
      await store.saveOrder({
        ...order,
        paidPaise: order.paidPaise + applied,
        updatedAt: Date.now(),
      });
      if (order.customerId) {
        await applyCustomerEntry(
          order.customerId,
          "order_payment",
          -applied,
          `Payment for ${order.orderNumber}`,
        );
      }
      await refresh();
    },
    [applyCustomerEntry, refresh],
  );

  const clearAll = useCallback(async () => {
    await store.clearLocalData();
    await refresh();
  }, [refresh]);

  const value = useMemo<LocalContextValue>(
    () => ({
      ready: snapshot !== null,
      shop: snapshot?.shop ?? DEFAULT_SHOP,
      items: snapshot?.items ?? [],
      customers: snapshot?.customers ?? [],
      orders: snapshot?.orders ?? [],
      hasData:
        (snapshot?.items.length ?? 0) +
          (snapshot?.customers.length ?? 0) +
          (snapshot?.orders.length ?? 0) >
        0,
      saveShop,
      addItem,
      updateItem,
      deleteItem,
      addCustomer,
      updateCustomer,
      deleteCustomer,
      addLedgerEntry,
      createOrder,
      setOrderStatus,
      recordPayment,
      clearAll,
    }),
    [
      snapshot,
      saveShop,
      addItem,
      updateItem,
      deleteItem,
      addCustomer,
      updateCustomer,
      deleteCustomer,
      addLedgerEntry,
      createOrder,
      setOrderStatus,
      recordPayment,
      clearAll,
    ],
  );

  return <LocalContext.Provider value={value}>{children}</LocalContext.Provider>;
}

export function useLocal(): LocalContextValue {
  const context = useContext(LocalContext);
  if (!context) throw new Error("useLocal must be used inside <LocalProvider>");
  return context;
}
