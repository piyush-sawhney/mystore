import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo, useRef, useState } from "react";

import { api, errorMessage } from "../../api/client";
import type { components } from "../../api/schema";
import { useAuth } from "../../auth/AuthProvider";
import { OrderComposerSheet } from "../../components/order/OrderComposerSheet";
import type {
  OrderCatalogItem,
  OrderComposerGateway,
  OrderCreatePayload,
  OrderCustomerOption,
  OrderDraft,
  OrderItemType,
  OrderNewCustomerInput,
  OrderPreviewResult,
  OrderSubmitResult,
} from "../../components/order/types";
import { rupeesToPaise } from "../../lib/money";
import { ItemSheet } from "./ItemsPage";
import {
  useGstEnabled,
  useShopCapabilities,
  useWorkspace,
  type CustomerRow,
  type ItemDetailRow,
  type ItemRow,
} from "./hooks";

type ApiOrderCreate = components["schemas"]["OrderCreate"];

function fulfillmentTypeOf(raw: string | null | undefined): OrderItemType {
  if (raw === "service" || raw === "digital") return raw;
  return "physical";
}

export function itemRowToCatalog(row: ItemRow): OrderCatalogItem {
  const raw = row as unknown as Record<string, unknown>;
  const fulfillment = String(raw.fulfillment_type ?? row.item_type ?? "physical");
  const visibility = String(raw.visibility ?? row.visibility ?? "public");
  const pricingMode =
    row.pricing_mode === "starts_from" || row.pricing_mode === "ask_price"
      ? row.pricing_mode
      : "fixed";
  const timingMode =
    row.timing_mode === "exact_slot" || row.timing_mode === "date_window"
      ? row.timing_mode
      : "none";
  return {
    id: row.id,
    name: row.name,
    basePricePaise: row.base_price_paise ?? null,
    imageUrl: row.primary_media_url ?? null,
    unitLabel: row.unit_label ?? null,
    categoryId: row.category_id ?? null,
    pricingMode,
    fulfillmentType: fulfillmentTypeOf(fulfillment),
    timingMode,
    minQty: Number(row.min_order_qty ?? 1) || 1,
    maxQty: row.max_order_qty != null ? Number(row.max_order_qty) : null,
    qtyStep: Number(row.qty_step ?? 1) || 1,
    maxQtyPerOrder:
      row.max_qty_per_order != null ? Number(row.max_qty_per_order) : null,
    trackInventory: Boolean(row.track_inventory),
    stockQty: row.stock_qty ?? null,
    isOutOfStock: Boolean(row.is_out_of_stock),
    variantCount: Number(row.variant_count ?? row.variant_options?.length ?? 0),
    modifierGroupCount: Number(raw.modifier_group_count ?? 0),
    recurringInterval: row.recurring_interval ?? null,
    visibility,
  };
}

export function itemDetailToCatalog(row: ItemDetailRow): OrderCatalogItem {
  const base = itemRowToCatalog(row);
  const variants = (row.variants ?? []).map((variant) => ({
    id: variant.id,
    label: variant.label,
    pricePaise: variant.price_paise ?? null,
    isActive: variant.is_active !== false,
  }));
  const modifierGroups = (row.modifier_groups ?? []).map((group) => ({
    id: group.id,
    name: group.name,
    selectionType: group.selection_type,
    isRequired: group.is_required,
    minSelect: Number(group.min_select ?? 0) || 0,
    maxSelect: group.max_select ?? null,
    isActive: group.is_active !== false,
    options: (group.options ?? []).map((option) => ({
      id: option.id,
      label: option.label,
      priceDeltaPaise: Number(option.price_delta_paise ?? 0),
      isActive: option.is_active !== false,
    })),
  }));
  return {
    ...base,
    variants,
    modifierGroups,
    variantCount: Math.max(base.variantCount, variants.length),
    modifierGroupCount: Math.max(base.modifierGroupCount, modifierGroups.length),
  };
}

export function customerRowToOption(row: CustomerRow): OrderCustomerOption {
  const address =
    row.address?.trim() ||
    [
      row.address_line1,
      row.address_line2,
      row.locality,
      row.city,
      row.state,
      row.pincode,
    ]
      .filter((part) => part && String(part).trim())
      .join(", ") ||
    null;
  return {
    id: row.id,
    name: row.name,
    phone: row.phone ?? null,
    balancePaise: Number(row.balance_paise ?? 0),
    isBlocked: Boolean(row.is_blocked),
    blockedReason: row.blocked_reason ?? null,
    address,
    companyName: row.company_name ?? null,
    legalName: row.legal_name ?? null,
    gstin: row.gstin ?? null,
    stateCode: row.state_code ?? null,
  };
}

function newIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `order-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/**
 * Workspace (online) adapter for the shared New Order composer.
 * All data goes through the existing workspace API; no new order semantics.
 */
export function NewOrderSheet({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (result?: OrderSubmitResult) => void;
}) {
  const { merchantId } = useWorkspace();
  const { membership } = useAuth();
  const queryClient = useQueryClient();
  const gstEnabled = useGstEnabled(merchantId);
  const capabilities = useShopCapabilities(merchantId);
  const canPrice = membership?.role === "owner" || membership?.role === "manager";

  const [pickerFilter, setPickerFilter] = useState<{
    search: string;
    categoryId: string | null;
  }>({ search: "", categoryId: null });
  const [pickerLimit, setPickerLimit] = useState(50);
  const [itemFlowOpen, setItemFlowOpen] = useState(false);
  const itemFlowResolve = useRef<((item: OrderCatalogItem | null) => void) | null>(null);
  const itemFlowCreated = useRef<OrderCatalogItem | null>(null);
  const onItemsFilterChange = useCallback(
    (search: string, categoryId: string | null) => {
      setPickerFilter({ search, categoryId });
      setPickerLimit(50);
    },
    [],
  );

  const itemsQuery = useQuery({
    queryKey: [
      "new-order-items",
      merchantId,
      pickerFilter.search,
      pickerFilter.categoryId,
      pickerLimit,
    ],
    enabled: open && Boolean(merchantId),
    queryFn: async () => {
      const query: { q?: string; category_id?: string; limit: number } = {
        limit: pickerLimit,
      };
      if (pickerFilter.search) query.q = pickerFilter.search;
      if (pickerFilter.categoryId) query.category_id = pickerFilter.categoryId;
      const { data, error } = await api.GET("/api/v1/m/{merchant_id}/catalog/items", {
        params: { path: { merchant_id: merchantId }, query },
      });
      if (error) throw error;
      return data as unknown as { items: ItemRow[]; total: number };
    },
  });

  const categoriesQuery = useQuery({
    queryKey: ["new-order-categories", merchantId],
    enabled: open && Boolean(merchantId),
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await api.GET("/api/v1/m/{merchant_id}/catalog/categories", {
        params: { path: { merchant_id: merchantId } },
      });
      if (error) throw error;
      return (data as unknown as Array<{ id: string; name: string }>) ?? [];
    },
  });

  const items = useMemo(
    () => (itemsQuery.data?.items ?? []).map((row) => itemRowToCatalog(row)),
    [itemsQuery.data],
  );
  const categories = useMemo(
    () =>
      (categoriesQuery.data ?? [])
        .filter((category) => category.name)
        .map((category) => ({ id: category.id, name: category.name })),
    [categoriesQuery.data],
  );

  const detailCache = useRef(new Map<string, OrderCatalogItem>());
  const loadItemDetail = useCallback(
    async (itemId: string): Promise<OrderCatalogItem | null> => {
      const cached = detailCache.current.get(itemId);
      if (cached) return cached;
      const { data, error } = await api.GET(
        "/api/v1/m/{merchant_id}/catalog/items/{item_id}",
        { params: { path: { merchant_id: merchantId, item_id: itemId } } },
      );
      if (error || !data) return null;
      const mapped = itemDetailToCatalog(data as unknown as ItemDetailRow);
      detailCache.current.set(itemId, mapped);
      return mapped;
    },
    [merchantId],
  );

  const searchCustomers = useCallback(
    async (search: string): Promise<OrderCustomerOption[]> => {
      const { data, error } = await api.GET("/api/v1/m/{merchant_id}/customers", {
        params: {
          path: { merchant_id: merchantId },
          query: { q: search, limit: 8 },
        },
      });
      if (error || !data) return [];
      const rows = (data as unknown as { items: CustomerRow[] }).items ?? [];
      return rows.map((row) => customerRowToOption(row));
    },
    [merchantId],
  );

  const createCustomer = useCallback(
    async (input: OrderNewCustomerInput): Promise<OrderCustomerOption> => {
      const { data, error } = await api.POST("/api/v1/m/{merchant_id}/customers", {
        params: { path: { merchant_id: merchantId } },
        body: {
          name: input.name.trim(),
          phone: input.phone.trim() || null,
          address: capabilities.customerAddress ? input.address?.trim() || null : null,
          company_name: capabilities.customerGst ? input.companyName?.trim() || null : null,
          legal_name: capabilities.customerGst ? input.legalName?.trim() || null : null,
          gstin: capabilities.customerGst ? input.gstin?.trim().toUpperCase() || null : null,
          state_code: capabilities.customerGst ? input.stateCode?.trim() || null : null,
          country: "India",
          lifecycle_status: "active",
        },
      });
      if (error || !data) throw new Error(errorMessage(error ?? new Error("Could not create customer.")));
      return customerRowToOption(data as unknown as CustomerRow);
    },
    [merchantId, capabilities.customerAddress, capabilities.customerGst],
  );

  const openNewItemFlow = useCallback(
    () =>
      new Promise<OrderCatalogItem | null>((resolve) => {
        itemFlowResolve.current = resolve;
        itemFlowCreated.current = null;
        setItemFlowOpen(true);
      }),
    [],
  );

  const handleNewItemCreated = useCallback((row: Record<string, unknown>) => {
    itemFlowCreated.current = itemDetailToCatalog(row as unknown as ItemDetailRow);
  }, []);

  const handleNewItemOpenChange = useCallback((next: boolean) => {
    if (next) {
      setItemFlowOpen(true);
      return;
    }
    setItemFlowOpen(false);
    const resolve = itemFlowResolve.current;
    const created = itemFlowCreated.current;
    itemFlowResolve.current = null;
    itemFlowCreated.current = null;
    resolve?.(created);
  }, []);

  const preview = useCallback(
    async (payload: OrderCreatePayload): Promise<OrderPreviewResult | null> => {
      const { data, error } = await api.POST(
        "/api/v1/m/{merchant_id}/orders/preview",
        {
          params: { path: { merchant_id: merchantId } },
          body: payload as unknown as ApiOrderCreate,
        },
      );
      if (error || !data) return null;
      const raw = data as unknown as {
        totals: OrderPreviewResult["totals"];
        has_unfinalized_pricing: boolean;
        issues: Array<{
          code: string;
          title: string;
          message: string;
          line_index?: number | null;
        }>;
        gst_enabled: boolean;
        accepted: boolean;
        lines: Array<{
          line_index: number;
          line_total_paise: number;
          tax_amount_paise: number;
        }>;
      };
      return {
        totals: raw.totals ?? null,
        has_unfinalized_pricing: raw.has_unfinalized_pricing,
        issues: (raw.issues ?? []).map((issue) => ({
          code: issue.code,
          title: issue.title,
          message: issue.message,
          line_index: issue.line_index ?? null,
        })),
        gst_enabled: raw.gst_enabled,
        accepted: raw.accepted,
        lines: raw.lines ?? [],
      };
    },
    [merchantId],
  );

  const idempotency = useRef<{ key: string; payloadKey: string } | null>(null);
  const submit = useCallback(
    async (
      payload: OrderCreatePayload,
      draft: OrderDraft,
    ): Promise<OrderSubmitResult> => {
      const payloadKey = JSON.stringify(payload);
      if (!idempotency.current || idempotency.current.payloadKey !== payloadKey) {
        idempotency.current = { key: newIdempotencyKey(), payloadKey };
      }
      const key = idempotency.current.key;
      const { data, error } = await api.POST("/api/v1/m/{merchant_id}/orders", {
        params: { path: { merchant_id: merchantId } },
        body: payload as unknown as ApiOrderCreate,
        headers: { "Idempotency-Key": key },
      });
      if (error || !data) {
        throw new Error(errorMessage(error ?? new Error("Could not save order.")));
      }
      idempotency.current = null;
      const created = data as unknown as { id: string; order_number?: string };
      await queryClient.invalidateQueries();
      if (draft.payment.enabled) {
        const amountPaise = rupeesToPaise(draft.payment.amount);
        if (amountPaise > 0) {
          try {
            const { error: payError } = await api.POST(
              "/api/v1/m/{merchant_id}/orders/{order_id}/payments",
              {
                params: {
                  path: { merchant_id: merchantId, order_id: created.id },
                },
                body: {
                  direction: "inflow",
                  amount_paise: amountPaise,
                  payment_mode: draft.payment.mode,
                  utr_reference: draft.payment.reference.trim() || null,
                  note: draft.payment.note.trim() || null,
                  verified: true,
                },
              },
            );
            if (payError) throw payError;
          } catch (payErr) {
            return {
              orderId: created.id,
              warning: `Order ${created.order_number ?? ""} saved, but the payment was not recorded: ${errorMessage(
                payErr,
              )}. Record it from the order.`,
            };
          }
        }
      }
      return { orderId: created.id };
    },
    [merchantId, queryClient],
  );

  const gateway: OrderComposerGateway = {
    capabilities: {
      gstEnabled,
      customerAddressEnabled: capabilities.customerAddress,
      customerGstEnabled: capabilities.customerGst,
      canPrice,
      slotsEnabled: capabilities.slots,
      merchantId,
    },
    items,
    itemsLoading: itemsQuery.isLoading,
    itemsError: itemsQuery.error ? errorMessage(itemsQuery.error) : null,
    categories,
    onItemsFilterChange,
    itemsTotal: itemsQuery.data?.total ?? items.length,
    itemsHasNext: itemsQuery.data ? items.length < itemsQuery.data.total : false,
    itemsLoadingMore: itemsQuery.isFetching && !itemsQuery.isLoading,
    onLoadMoreItems: () => setPickerLimit((limit) => Math.min(limit + 50, 200)),
    loadItemDetail,
    searchCustomers,
    createCustomer,
    openNewItemFlow,
    preview,
    submit,
  };

  return (
    <>
      <OrderComposerSheet
        open={open}
        onOpenChange={onOpenChange}
        gateway={gateway}
        onCreated={onCreated}
        title="New Order"
        description="Pick a customer, add items, then save."
      />
      <ItemSheet
        open={itemFlowOpen}
        itemId={null}
        productsEnabled={capabilities.products}
        servicesEnabled={capabilities.services}
        slotsEnabled={capabilities.slots}
        plansEnabled={capabilities.plans}
        defaultCategoryId={null}
        featuredFull={false}
        onOpenChange={handleNewItemOpenChange}
        onCreated={handleNewItemCreated}
        categories={categories}
        draftScope="order"
      />
    </>
  );
}
