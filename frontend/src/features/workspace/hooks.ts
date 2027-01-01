import {
  keepPreviousData,
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { useOutletContext } from "react-router-dom";

import { api } from "../../api/client";
import { cityFromLocationLabel } from "../../lib/address";

export interface WorkspaceOutletContext {
  merchantId: string;
  openShare: () => void;
}

export function useWorkspace(): WorkspaceOutletContext {
  return useOutletContext<WorkspaceOutletContext>();
}

export interface TodayQueue {
  date: string;
  timezone: string;
  counts: {
    pending_orders: number;
    unverified_claims: number;
    today_bookings: number;
    due_recurring: number;
    open_tasks: number;
    orders_today: number;
    orders_today_closed: number;
    orders_today_sales_paise: number;
  };
  pending_orders: Array<Record<string, unknown>>;
  unverified_claims: Array<Record<string, unknown>>;
  today_bookings: Array<Record<string, unknown>>;
  due_recurring: Array<Record<string, unknown>>;
  open_tasks: TaskRow[];
}

export interface TaskRow {
  id: string;
  title: string;
  notes?: string | null;
  status: string;
  priority: string;
  due_date?: string | null;
  remind_at?: string | null;
  repeat_cycle: string;
  assigned_to_user_id?: string | null;
  customer_id?: string | null;
  order_id?: string | null;
  completed_at?: string | null;
}

export interface Cashflow {
  total_cash_in_paise: number;
  total_cash_out_paise: number;
  net_cashflow_paise: number;
  khata_net_collected_paise: number;
  walkin_net_collected_paise: number;
  other_income_paise: number;
  expenses_by_category: Array<{ category_name: string; amount_paise: number; accounting_kind: string }>;
}

export interface OrderRow {
  id: string;
  order_number: string;
  order_status: string;
  payment_status: string;
  buyer_name?: string | null;
  buyer_phone?: string | null;
  grand_total_paise: number;
  paid_paise: number;
  balance_due_paise?: number;
  source?: string;
  customer_id?: string | null;
  invoice_number?: string | null;
  credit_note_number?: string | null;
  credited_at?: string | null;
  public_token?: string;
  created_at: string;
  completed_at?: string | null;
  item_count?: number;
  items_summary?: string | null;
}

export interface OrderCounts {
  requested: number;
  accepted: number;
  completed: number;
  cancelled: number;
  unpaid: number;
  unpaid_paise: number;
}

export function useOrderActivity(
  merchantId: string,
  knownLatestStorefrontOrderId: string | null,
  enabled = true,
) {
  const queryClient = useQueryClient();
  const previous = useRef<{ merchantId: string; orderId: string | null } | null>(null);
  const query = useQuery({
    queryKey: ["order-activity", merchantId],
    enabled: Boolean(merchantId) && enabled,
    queryFn: async () => {
      const { data, error } = await api.GET("/api/v1/m/{merchant_id}/orders/activity", {
        params: { path: { merchant_id: merchantId } },
      });
      if (error) throw error;
      return data;
    },
    refetchInterval: () => 14_000 + Math.floor(Math.random() * 2_000),
    refetchIntervalInBackground: false,
  });

  useEffect(() => {
    if (!query.isSuccess) return;
    const orderId = query.data.latest_storefront_order_id;
    const prior = previous.current;
    previous.current = { merchantId, orderId };

    if (prior?.merchantId === merchantId && prior.orderId === orderId) return;
    if (prior?.merchantId !== merchantId && orderId === knownLatestStorefrontOrderId) return;
    void queryClient.invalidateQueries({ queryKey: ["orders", merchantId] });
    void queryClient.invalidateQueries({ queryKey: ["today", merchantId] });
  }, [knownLatestStorefrontOrderId, merchantId, query.data, query.isSuccess, queryClient]);

  return query;
}

/** One line of an order, as returned by the order detail endpoint. */
export interface OrderItemDetail {
  id?: string;
  catalog_item_id?: string | null;
  variant_id?: string | null;
  item_type?: string;
  name?: string;
  variant_label?: string | null;
  unit_label?: string | null;
  selected_modifiers?: unknown[];
  qty?: number;
  unit_price_paise?: number | null;
  line_discount_paise?: number;
  line_total_paise?: number | null;
  pricing_mode_snapshot?: string;
  is_price_finalized?: boolean;
  tax_rate_bps?: number;
  hsn_sac_code?: string | null;
  customer_note?: string | null;
  preferred_date?: string | null;
  preferred_window?: string | null;
}

export interface OrderBookingDetail {
  order_item_id?: string | null;
  timing_mode?: string;
  starts_at?: string | null;
  ends_at?: string | null;
  preferred_label?: string | null;
  schedule_label?: string | null;
  booking_status?: string;
}

/** Full order payload behind the detail sheet (`GET /orders/{id}`). */
export interface OrderDetailRow extends OrderRow {
  cancelled_from_status?: "requested" | "accepted" | null;
  cancelled_khata_paise?: number;
  buyer_address?: string | null;
  buyer_company_name?: string | null;
  buyer_legal_name?: string | null;
  buyer_gstin?: string | null;
  buyer_state_code?: string | null;
  billed_to_khata_paise?: number;
  is_gst_invoice?: boolean;
  customer_note?: string | null;
  fulfillment_mode?: string | null;
  fulfillment_date?: string | null;
  discount_type?: string;
  discount_value?: number;
  discount_label?: string | null;
  round_off_paise?: number | null;
  extra_charges?: Array<Record<string, unknown>>;
  items?: OrderItemDetail[];
  bookings?: OrderBookingDetail[];
  payments?: Array<Record<string, unknown>>;
  expenses?: Array<{
    id: string;
    entry_type?: string;
    amount_paise: number;
    payment_mode: string;
    occurred_at: string;
    party_name?: string | null;
    note?: string | null;
    status?: string;
    category_id?: string | null;
    category_name?: string | null;
    accounting_kind?: string | null;
  }>;
  customer?: {
    id: string;
    name: string;
    phone?: string | null;
    email?: string | null;
    address?: string | null;
    address_line1?: string | null;
    address_line2?: string | null;
    locality?: string | null;
    city?: string | null;
    state?: string | null;
    country?: string | null;
    pincode?: string | null;
    notes?: string | null;
    tags?: string[];
    company_name?: string | null;
    legal_name?: string | null;
    gstin?: string | null;
    state_code?: string | null;
    balance_paise?: number;
  } | null;
}

export interface CustomerOrderRow {
  id: string;
  order_number: string;
  order_status: string;
  payment_status: string;
  grand_total_paise: number;
  paid_paise: number;
  balance_due_paise: number;
  created_at: string;
}

export interface CustomerOrderStats {
  order_count: number;
  total_value_paise: number;
  paid_paise: number;
  last_order_at: string | null;
}

export interface CustomerRow {
  id: string;
  name: string;
  phone?: string | null;
  address?: string | null;
  address_line1?: string | null;
  address_line2?: string | null;
  locality?: string | null;
  city?: string | null;
  state?: string | null;
  country?: string | null;
  pincode?: string | null;
  email?: string | null;
  notes?: string | null;
  company_name?: string | null;
  legal_name?: string | null;
  gstin?: string | null;
  state_code?: string | null;
  lifecycle_status?: string;
  balance_paise: number;
  last_activity_at: string;
  is_blocked: boolean;
  blocked_reason?: string | null;
  blocked_at?: string | null;
  tags: string[];
}

export interface ItemRow {
  id: string;
  name: string;
  slug: string;
  visibility: string;
  category_id?: string | null;
  description?: string | null;
  base_price_paise?: number | null;
  compare_at_price_paise?: number | null;
  pricing_mode: string;
  is_featured: boolean;
  track_inventory: boolean;
  stock_qty?: number | null;
  low_stock_threshold?: number | null;
  is_out_of_stock: boolean;
  show_when_out_of_stock?: boolean;
  item_type: string;
  fulfillment_type?: string | null;
  modifier_group_count?: number | null;
  tax_rate_bps?: number | null;
  hsn_sac_code?: string | null;
  is_tax_inclusive?: boolean;
  primary_media_url?: string | null;
  variant_options?: Array<{ name: string; values: string[] }>;
  recurring_interval?: string | null;
  timing_mode?: string | null;
  duration_mins?: number | null;
  lead_time_mins?: number | null;
  max_qty_per_order?: number | null;
  min_order_qty?: number | null;
  max_order_qty?: number | null;
  qty_step?: number | null;
  unit_label?: string | null;
  schedule_label?: string | null;
  variant_count?: number;
  variant_in_stock?: number;
  min_variant_price_paise?: number | null;
}

export interface ItemVariantRow {
  id: string;
  label: string;
  option1?: string | null;
  option2?: string | null;
  option3?: string | null;
  price_paise?: number | null;
  is_active?: boolean;
}

export interface ModifierOptionRow {
  id: string;
  label: string;
  price_delta_paise?: number | null;
  is_active?: boolean;
  tax_rate_bps?: number | null;
  hsn_sac_code?: string | null;
  cost_price_paise?: number | null;
  track_inventory?: boolean;
  stock_qty?: number | null;
  low_stock_threshold?: number | null;
}

export interface ModifierGroupRow {
  id: string;
  name: string;
  selection_type: "single" | "multiple";
  is_required: boolean;
  min_select: number;
  max_select?: number | null;
  is_active?: boolean;
  options: ModifierOptionRow[];
}

/** Full catalog item, including the option axes the order editor needs. */
export interface ItemDetailRow extends ItemRow {
  variants?: ItemVariantRow[];
  modifier_groups?: ModifierGroupRow[];
}

export interface SubscriptionOverview {
  subscription: Record<string, unknown>;
  entitlements: {
    effective_plan: string;
    status: string;
    in_grace_period: boolean;
    days_remaining: number;
    trial_ends_at?: string | null;
    current_period_end?: string | null;
    max_active_seats: number;
    active_seats_count: number;
    quarterly_accepted_orders?: number;
    storage_bytes_used?: number;
    limits: Record<string, unknown>;
  };
  active_seats: number;
  plan?: Record<string, unknown> | null;
  billing_profile?: Record<string, unknown> | null;
  payment_mode?: "test" | "live" | "off";
  autopay_available?: boolean;
  gst_registered?: boolean;
  platform_state_code?: string | null;
  deletion_requested_at?: string | null;
  deletion_scheduled_for?: string | null;
  accepted_orders_total?: number;
}

/** Rows fetched per page by the workspace lists. */
export const PAGE_SIZE = 50;

interface ListPage {
  items: unknown[];
  total: number;
}

/**
 * Next offset for an offset-paged list: skip ahead by what was loaded,
 * or stop once the server's total is reached.
 */
function nextOffset(
  _last: ListPage,
  pages: ReadonlyArray<ListPage>,
): number | undefined {
  const loaded = pages.reduce((count, page) => count + page.items.length, 0);
  return loaded < (pages[0]?.total ?? 0) ? loaded : undefined;
}

/** Flatten loaded pages, dropping repeats when rows shift between pages. */
function uniqueRows<T extends { id: string }>(pages: ListPage[] | undefined): T[] {
  const seen = new Set<string>();
  const rows: T[] = [];
  for (const page of pages ?? []) {
    for (const row of page.items as T[]) {
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      rows.push(row);
    }
  }
  return rows;
}

export function useToday(merchantId: string, enabled = true) {
  return useQuery({
    queryKey: ["today", merchantId],
    enabled: Boolean(merchantId) && enabled,
    queryFn: async () => {
      const { data, error } = await api.GET("/api/v1/m/{merchant_id}/tasks/today", {
        params: { path: { merchant_id: merchantId }, query: { scope: "all" } },
      });
      if (error) throw error;
      return data as unknown as TodayQueue;
    },
  });
}

export function useCashflow(
  merchantId: string,
  enabled = true,
  range?: { dateFrom?: string; dateTo?: string },
) {
  return useQuery({
    queryKey: ["cashflow", merchantId, range?.dateFrom ?? "", range?.dateTo ?? ""],
    enabled: Boolean(merchantId) && enabled,
    queryFn: async () => {
      const { data, error } = await api.GET("/api/v1/m/{merchant_id}/money/cashflow", {
        params: {
          path: { merchant_id: merchantId },
          query: {
            ...(range?.dateFrom ? { date_from: range.dateFrom } : {}),
            ...(range?.dateTo ? { date_to: range.dateTo } : {}),
          },
        },
      });
      if (error) throw error;
      return data as unknown as Cashflow;
    },
  });
}

export interface KhataSummary {
  total_receivable_paise: number;
  total_advances_held_paise: number;
  customers_with_dues_count: number;
  customers_with_advances_count: number;
  customers_count: number;
}

/** Shop-wide Khata totals (the strip on Customers, also used on Today). */
export function useKhataSummary(merchantId: string, enabled = true) {
  return useQuery({
    queryKey: ["khata-summary", merchantId],
    enabled: Boolean(merchantId) && enabled,
    queryFn: async () => {
      const { data, error } = await api.GET("/api/v1/m/{merchant_id}/khata/summary", {
        params: { path: { merchant_id: merchantId } },
      });
      if (error) throw error;
      return data as unknown as KhataSummary;
    },
  });
}

export type OrderPaymentFilter = "due" | "unpaid" | "partial" | "paid";

export interface OrderListOptions {
  /** Only orders with money still due (partial payments included). */
  paymentDue?: boolean;
  /**
   * Payment axis: "due" maps to has_balance_due (unpaid + partial with a
   * balance); the rest map to the backend payment_status param.
   */
  paymentStatus?: OrderPaymentFilter;
  /** ISO timestamps bounding created_at. */
  dateFrom?: string;
  dateTo?: string;
  source?: "storefront" | "workspace" | "recurring";
  sort?: "newest" | "oldest" | "amount_desc" | "amount_asc" | "due_desc";
}

export function useOrders(
  merchantId: string,
  statusFilter = "all",
  search = "",
  customerId?: string,
  options: OrderListOptions = {},
) {
  const query = useInfiniteQuery({
    queryKey: [
      "orders",
      merchantId,
      statusFilter,
      search,
      customerId ?? "",
      options.paymentDue ?? false,
      options.paymentStatus ?? "",
      options.dateFrom ?? "",
      options.dateTo ?? "",
      options.source ?? "",
      options.sort ?? "",
    ],
    initialPageParam: 0,
    queryFn: async ({ pageParam }) => {
      const params: Record<string, string | number | boolean> = {
        limit: PAGE_SIZE,
        offset: pageParam,
      };
      if (statusFilter !== "all") params.order_status = statusFilter;
      if (search.trim()) params.q = search.trim();
      if (customerId) params.customer_id = customerId;
      if (options.paymentStatus === "due" || options.paymentDue) {
        params.has_balance_due = true;
      } else if (options.paymentStatus) {
        params.payment_status = options.paymentStatus;
      }
      if (options.dateFrom) params.date_from = options.dateFrom;
      if (options.dateTo) params.date_to = options.dateTo;
      if (options.source) params.source = options.source;
      if (options.sort) params.sort = options.sort;
      const { data, error } = await api.GET("/api/v1/m/{merchant_id}/orders", {
        params: { path: { merchant_id: merchantId }, query: params },
      });
      if (error) throw error;
      return data as unknown as {
        items: OrderRow[];
        total: number;
        filtered_due_paise?: number;
        counts?: OrderCounts;
        history_window_days?: number | null;
      };
    },
    getNextPageParam: nextOffset,
    // Keep the previous filter's rows visible while the new query loads so
    // typing/fast filter switching does not flash the skeleton list.
    placeholderData: keepPreviousData,
  });
  const items = useMemo(() => uniqueRows<OrderRow>(query.data?.pages), [query.data]);
  return {
    ...query,
    data: query.data
      ? {
          items,
          total: query.data.pages[0]?.total ?? 0,
          filteredDuePaise: query.data.pages[0]?.filtered_due_paise ?? 0,
          counts: query.data.pages[0]?.counts,
        }
      : undefined,
    hasNext: query.hasNextPage,
    loadingMore: query.isFetchingNextPage,
    loadMore: () => void query.fetchNextPage(),
  };
}

/** One customer's order history, shown inside the customer sheet. */
export function useCustomerOrders(merchantId: string, customerId: string | null) {
  const query = useInfiniteQuery({
    queryKey: ["customer-orders", merchantId, customerId],
    enabled: Boolean(customerId),
    initialPageParam: 0,
    queryFn: async ({ pageParam }) => {
      const { data, error } = await api.GET(
        "/api/v1/m/{merchant_id}/customers/{customer_id}/orders",
        {
          params: {
            path: { merchant_id: merchantId, customer_id: customerId! },
            query: { limit: PAGE_SIZE, offset: pageParam },
          },
        },
      );
      if (error) throw error;
      return data as unknown as {
        items: CustomerOrderRow[];
        total: number;
        stats: CustomerOrderStats;
      };
    },
    getNextPageParam: nextOffset,
  });
  const items = useMemo(() => uniqueRows<CustomerOrderRow>(query.data?.pages), [query.data]);
  return {
    ...query,
    data: query.data
      ? {
          items,
          total: query.data.pages[0]?.total ?? 0,
          stats: query.data.pages[0]?.stats,
        }
      : undefined,
    hasNext: query.hasNextPage,
    loadingMore: query.isFetchingNextPage,
    loadMore: () => void query.fetchNextPage(),
  };
}

/** Fetch a single customer by id (used by the ?customer= deep link). */
export function useCustomerQuery(merchantId: string, customerId: string | null) {
  return useQuery({
    queryKey: ["customer", merchantId, customerId],
    enabled: Boolean(customerId),
    queryFn: async () => {
      const { data, error } = await api.GET("/api/v1/m/{merchant_id}/customers/{customer_id}", {
        params: { path: { merchant_id: merchantId, customer_id: customerId! } },
      });
      if (error) throw error;
      return data as unknown as CustomerRow;
    },
  });
}

export function useCustomers(merchantId: string, search = "", filter = "all", sort = "recent") {
  const query = useInfiniteQuery({
    queryKey: ["customers", merchantId, search, filter, sort],
    initialPageParam: 0,
    queryFn: async ({ pageParam }) => {
      const params: Record<string, string | number | boolean> = {
        limit: PAGE_SIZE,
        offset: pageParam,
      };
      if (search) params.q = search;
      if (filter === "dues") params.has_dues = true;
      else if (filter === "advance") params.has_advance = true;
      params.exclude_archived = true;
      if (sort !== "recent") params.sort = sort;
      const { data, error } = await api.GET("/api/v1/m/{merchant_id}/customers", {
        params: { path: { merchant_id: merchantId }, query: params },
      });
      if (error) throw error;
      return data as unknown as {
        items: CustomerRow[];
        total: number;
        summary?: Record<string, number>;
      };
    },
    getNextPageParam: nextOffset,
  });
  const items = useMemo(() => uniqueRows<CustomerRow>(query.data?.pages), [query.data]);
  return {
    ...query,
    data: query.data
      ? {
          items,
          total: query.data.pages[0]?.total ?? 0,
          summary: query.data.pages[0]?.summary,
        }
      : undefined,
    hasNext: query.hasNextPage,
    loadingMore: query.isFetchingNextPage,
    loadMore: () => void query.fetchNextPage(),
  };
}

export function useItems(
  merchantId: string,
  enabled = true,
  search = "",
  pageSize = PAGE_SIZE,
  queryOptions?: { staleTime?: number },
) {
  const query = useInfiniteQuery({
    queryKey: ["items", merchantId, search, pageSize],
    enabled: Boolean(merchantId) && enabled,
    // Callers that must never show a stale total (e.g. the setup guide's
    // first step) can opt out of the global 30s stale window.
    ...(queryOptions?.staleTime !== undefined ? { staleTime: queryOptions.staleTime } : {}),
    initialPageParam: 0,
    queryFn: async ({ pageParam }) => {
      const params: Record<string, string | number> = {
        limit: pageSize,
        offset: pageParam,
      };
      if (search.trim()) params.q = search.trim();
      const { data, error } = await api.GET("/api/v1/m/{merchant_id}/catalog/items", {
        params: { path: { merchant_id: merchantId }, query: params },
      });
      if (error) throw error;
      return data as unknown as { items: ItemRow[]; total: number };
    },
    getNextPageParam: nextOffset,
  });
  const items = useMemo(() => uniqueRows<ItemRow>(query.data?.pages), [query.data]);
  return {
    ...query,
    data: query.data ? { items, total: query.data.pages[0]?.total ?? 0 } : undefined,
    hasNext: query.hasNextPage,
    loadingMore: query.isFetchingNextPage,
    loadMore: () => void query.fetchNextPage(),
  };
}

export interface ModifierGroupListRow {
  id: string;
  name: string;
  selection_type: "single" | "multiple";
  is_required: boolean;
  min_select: number;
  max_select?: number | null;
  options: ModifierOptionRow[];
}

/** Reusable add-on groups a merchant can attach to items. */
export function useModifierGroups(merchantId: string, enabled = true) {
  return useQuery({
    queryKey: ["modifier-groups", merchantId],
    enabled: Boolean(merchantId) && enabled,
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await api.GET(
        "/api/v1/m/{merchant_id}/catalog/modifier-groups",
        { params: { path: { merchant_id: merchantId } } },
      );
      if (error) throw error;
      return data as unknown as ModifierGroupListRow[];
    },
  });
}

/** One catalog item with its variants and add-on groups, cached per item. */
export function useItemDetail(merchantId: string, itemId: string | null) {
  return useQuery({
    queryKey: ["item", merchantId, itemId],
    enabled: Boolean(merchantId) && Boolean(itemId),
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await api.GET(
        "/api/v1/m/{merchant_id}/catalog/items/{item_id}",
        { params: { path: { merchant_id: merchantId, item_id: itemId! } } },
      );
      if (error) throw error;
      return data as unknown as ItemDetailRow;
    },
  });
}

interface SettingsSummary {
  message_template_overrides?: Record<string, string> | null;
  merchant?: {
    display_name?: string | null;
    slug?: string | null;
    feature_flags?: Record<string, unknown> | null;
    settings?: {
      setup_guide?: {
        active?: boolean | null;
        hours?: string | null;
        payments?: string | null;
        share?: string | null;
      } | null;
    } | null;
  } | null;
  storefront?: {
    location_label?: string | null;
    is_live?: boolean | null;
    logo_url?: string | null;
    banner_url?: string | null;
    whatsapp_number?: string | null;
    weekly_hours?: unknown;
    tagline?: string | null;
    description?: string | null;
    shop_notice?: string | null;
  } | null;
  finance?: {
    gst_enabled?: boolean | null;
    upi_id?: string | null;
    upi_status?: string | null;
    upi_pending_masked?: string | null;
    upi_pending_activates_at?: string | null;
    upi_locked?: boolean | null;
    upi_changed_at?: string | null;
    upi_notice_view_count?: number | null;
    upi_notice_visible?: boolean | null;
    upi_notice_kind?: "added" | "updated" | null;
    upi_qr_paused?: boolean | null;
  } | null;
}

function useSettingsSummary(merchantId: string, enabled = true, staleTime?: number) {
  return useQuery({
    queryKey: ["settings", merchantId],
    enabled: Boolean(merchantId) && enabled,
    staleTime: staleTime ?? 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await api.GET("/api/v1/m/{merchant_id}/settings", {
        params: { path: { merchant_id: merchantId } },
      });
      if (error) throw error;
      return data as unknown as SettingsSummary;
    },
  });
}

export function useMessageTemplateOverrides(
  merchantId: string,
): Record<string, string> | undefined {
  const { data } = useSettingsSummary(merchantId, Boolean(merchantId));
  return data?.message_template_overrides ?? undefined;
}

export function useShopSetupSummary(merchantId: string, enabled = true, staleTime?: number) {
  return useSettingsSummary(merchantId, enabled, staleTime);
}

export function useShopBranding(merchantId: string) {
  const { data } = useSettingsSummary(merchantId);
  return {
    logoUrl: data?.storefront?.logo_url ?? null,
    tagline: data?.storefront?.tagline ?? null,
  };
}

export function useStoreCity(merchantId: string, enabled = true): string {
  const { data } = useSettingsSummary(merchantId, enabled);
  return cityFromLocationLabel(data?.storefront?.location_label);
}

export interface ShopCapabilities {
  /** Sells physical/digital products (the simple item type). */
  products: boolean;
  /** Sells services at all - gates booking and plan UI. */
  services: boolean;
  /** Takes appointments / time slots - gates the Schedule page. */
  slots: boolean;
  /** Sells monthly/weekly plans. */
  plans: boolean;
  /** Asks for and stores customer addresses (forms and checkout). */
  customerAddress: boolean;
  /** Does B2B billing: captures customer GSTIN/legal name for GST bills. */
  customerGst: boolean;
}

/**
 * What the shop offers, from the merchant feature flags. Onboarding writes
 * every flag explicitly; a missing flag means on for products/services/
 * addresses, and off for the opt-in capabilities (slots, plans, B2B GST).
 */
export function useShopCapabilities(merchantId: string): ShopCapabilities {
  const { data } = useSettingsSummary(merchantId, Boolean(merchantId));
  const flags = (data?.merchant?.feature_flags ?? {}) as Record<string, unknown>;
  const services = flags.services !== false;
  return {
    products: flags.products !== false,
    services,
    slots: services && flags.slots === true,
    // Recurring billing is orthogonal to fulfilment: products can be plans
    // too, so this is not gated on services. Opt-in like slots: onboarding
    // sets it explicitly when the shop offers subscriptions.
    plans: flags.plans === true,
    customerAddress: flags.customer_address !== false,
    customerGst: flags.customer_gst === true,
  };
}

export function useGstEnabled(merchantId: string): boolean {
  const { data } = useSettingsSummary(merchantId);
  return Boolean(data?.finance?.gst_enabled);
}

/**
 * The one quick-settings shop toggle: Shop open (`is_live`).
 * Open shops take new storefront orders; closed shops stay browsable with a
 * closed notice and refuse new orders at submission. Reopening takes orders
 * again immediately — there is no second accepting-orders flag to remember.
 */
export function useStoreStatus(merchantId: string) {
  const queryClient = useQueryClient();
  const { data } = useSettingsSummary(merchantId);
  const live = data?.storefront?.is_live ?? true;
  const [busy, setBusy] = useState(false);
  const [nextLive, setNextLive] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const shownLive = nextLive ?? live;

  const toggleShopOpen = async () => {
    if (busy) return;
    const target = !shownLive;
    setNextLive(target);
    setBusy(true);
    setError(null);
    try {
      const { error: apiError } = await api.PATCH("/api/v1/m/{merchant_id}/settings", {
        params: { path: { merchant_id: merchantId } },
        body: { storefront: { is_live: target } },
      });
      if (apiError) throw apiError;
      await queryClient.invalidateQueries({ queryKey: ["settings", merchantId] });
      setNextLive(null);
    } catch {
      setNextLive(null);
      setError("Couldn't change shop status. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return {
    shopOpen: shownLive,
    toggleShopOpen,
    busy,
    error,
  };
}

export function useTasks(merchantId: string, scope = "all", status = "open") {
  const query = useInfiniteQuery({
    queryKey: ["tasks", merchantId, scope, status],
    initialPageParam: 0,
    queryFn: async ({ pageParam }) => {
      const { data, error } = await api.GET("/api/v1/m/{merchant_id}/tasks", {
        params: {
          path: { merchant_id: merchantId },
          query: { status, scope, limit: PAGE_SIZE, offset: pageParam },
        },
      });
      if (error) throw error;
      return data as unknown as { items: TaskRow[]; total: number };
    },
    getNextPageParam: nextOffset,
  });
  const items = useMemo(() => uniqueRows<TaskRow>(query.data?.pages), [query.data]);
  return {
    ...query,
    data: query.data ? { items, total: query.data.pages[0]?.total ?? 0 } : undefined,
    hasNext: query.hasNextPage,
    loadingMore: query.isFetchingNextPage,
    loadMore: () => void query.fetchNextPage(),
  };
}

export function useSubscription(merchantId: string) {
  return useQuery({
    queryKey: ["subscription", merchantId],
    queryFn: async () => {
      const { data, error } = await api.GET(
        "/api/v1/m/{merchant_id}/billing/subscription",
        { params: { path: { merchant_id: merchantId } } },
      );
      if (error) throw error;
      return data as unknown as SubscriptionOverview;
    },
  });
}
