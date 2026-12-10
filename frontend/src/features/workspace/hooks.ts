import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useOutletContext } from "react-router-dom";

import { api } from "../../api/client";
import { cityFromLocationLabel } from "../../lib/address";

export interface WorkspaceOutletContext {
  merchantId: string;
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
  public_token?: string;
  created_at: string;
}

export interface OrderCounts {
  requested: number;
  active: number;
  completed: number;
  closed: number;
  unpaid: number;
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
  gstin?: string | null;
  state_code?: string | null;
  balance_paise: number;
  last_activity_at: string;
  is_blocked: boolean;
  tags: string[];
}

export interface ItemRow {
  id: string;
  name: string;
  slug: string;
  visibility: string;
  category_id?: string | null;
  base_price_paise?: number | null;
  pricing_mode: string;
  track_stock: boolean;
  stock_qty?: number | null;
  is_out_of_stock: boolean;
  item_type: string;
  primary_media_url?: string | null;
  variant_options?: Array<{ name: string; values: string[] }>;
  billing_cycle?: string;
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
    limits: Record<string, unknown>;
  };
  active_seats: number;
  plan?: Record<string, unknown> | null;
}

export function useToday(merchantId: string) {
  return useQuery({
    queryKey: ["today", merchantId],
    queryFn: async () => {
      const { data, error } = await api.GET("/api/v1/m/{merchant_id}/tasks/today", {
        params: { path: { merchant_id: merchantId }, query: { scope: "all" } },
      });
      if (error) throw error;
      return data as unknown as TodayQueue;
    },
  });
}

export function useCashflow(merchantId: string) {
  return useQuery({
    queryKey: ["cashflow", merchantId],
    queryFn: async () => {
      const { data, error } = await api.GET("/api/v1/m/{merchant_id}/money/cashflow", {
        params: { path: { merchant_id: merchantId } },
      });
      if (error) throw error;
      return data as unknown as Cashflow;
    },
  });
}

export function useOrders(
  merchantId: string,
  statusFilter = "all",
  search = "",
  customerId?: string,
) {
  return useQuery({
    queryKey: ["orders", merchantId, statusFilter, search, customerId ?? ""],
    queryFn: async () => {
      const query: Record<string, string | number> = { limit: 50 };
      if (statusFilter !== "all") query.order_status = statusFilter;
      if (search.trim()) query.q = search.trim();
      if (customerId) query.customer_id = customerId;
      const { data, error } = await api.GET("/api/v1/m/{merchant_id}/orders", {
        params: { path: { merchant_id: merchantId }, query },
      });
      if (error) throw error;
      return data as unknown as {
        items: OrderRow[];
        total: number;
        counts?: OrderCounts;
      };
    },
  });
}

/** One customer's order history, shown inside the customer sheet. */
export function useCustomerOrders(merchantId: string, customerId: string | null) {
  return useQuery({
    queryKey: ["customer-orders", merchantId, customerId],
    enabled: Boolean(customerId),
    queryFn: async () => {
      const { data, error } = await api.GET(
        "/api/v1/m/{merchant_id}/customers/{customer_id}/orders",
        {
          params: { path: { merchant_id: merchantId, customer_id: customerId! }, query: { limit: 20 } },
        },
      );
      if (error) throw error;
      return data as unknown as { items: CustomerOrderRow[]; total: number };
    },
  });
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
  return useQuery({
    queryKey: ["customers", merchantId, search, filter, sort],
    queryFn: async () => {
      const query: Record<string, string | number | boolean> = { limit: 50 };
      if (search) query.q = search;
      if (filter === "dues") query.has_dues = true;
      if (filter === "advance") query.sort = "advances";
      else if (sort !== "recent") query.sort = sort;
      const { data, error } = await api.GET("/api/v1/m/{merchant_id}/customers", {
        params: { path: { merchant_id: merchantId }, query },
      });
      if (error) throw error;
      return data as unknown as {
        items: CustomerRow[];
        total: number;
        summary?: Record<string, number>;
      };
    },
  });
}

export function useItems(merchantId: string) {  return useQuery({
    queryKey: ["items", merchantId],
    queryFn: async () => {
      const { data, error } = await api.GET("/api/v1/m/{merchant_id}/catalog/items", {
        params: { path: { merchant_id: merchantId }, query: { limit: 100 } },
      });
      if (error) throw error;
      return data as unknown as { items: ItemRow[]; total: number };
    },
  });
}

interface SettingsSummary {
  storefront?: {
    location_label?: string | null;
    accepting_orders?: boolean | null;
    is_live?: boolean | null;
  } | null;
  finance?: { gst_enabled?: boolean | null } | null;
}

function useSettingsSummary(merchantId: string, enabled = true) {
  return useQuery({
    queryKey: ["settings", merchantId],
    enabled: Boolean(merchantId) && enabled,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await api.GET("/api/v1/m/{merchant_id}/settings", {
        params: { path: { merchant_id: merchantId } },
      });
      if (error) throw error;
      return data as unknown as SettingsSummary;
    },
  });
}

export function useStoreCity(merchantId: string, enabled = true): string {
  const { data } = useSettingsSummary(merchantId, enabled);
  return cityFromLocationLabel(data?.storefront?.location_label);
}

export function useGstEnabled(merchantId: string): boolean {
  const { data } = useSettingsSummary(merchantId);
  return Boolean(data?.finance?.gst_enabled);
}

/**
 * Open/closed for the day. "Closed" keeps the shop page online (customers can
 * still browse) but stops new order requests - unlike `is_live`, which
 * unpublishes the page entirely.
 */
export function useStoreStatus(merchantId: string) {
  const queryClient = useQueryClient();
  const { data } = useSettingsSummary(merchantId);
  const accepting = data?.storefront?.accepting_orders ?? true;
  const [busy, setBusy] = useState(false);
  const [next, setNext] = useState<boolean | null>(null);
  const shown = next ?? accepting;

  const toggle = async () => {
    const target = !shown;
    setNext(target);
    setBusy(true);
    try {
      const { error } = await api.PATCH("/api/v1/m/{merchant_id}/settings", {
        params: { path: { merchant_id: merchantId } },
        body: { storefront: { accepting_orders: target } },
      });
      if (error) throw error;
      await queryClient.invalidateQueries({ queryKey: ["settings", merchantId] });
      setNext(null);
    } catch {
      setNext(null); // revert to the server value
    } finally {
      setBusy(false);
    }
  };

  return { accepting: shown, toggle, busy };
}

export function useTasks(merchantId: string, scope = "all") {
  return useQuery({
    queryKey: ["tasks", merchantId, scope],
    queryFn: async () => {
      const { data, error } = await api.GET("/api/v1/m/{merchant_id}/tasks", {
        params: {
          path: { merchant_id: merchantId },
          query: { status: "open", scope, limit: 100 },
        },
      });
      if (error) throw error;
      return data as unknown as { items: TaskRow[]; total: number };
    },
  });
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
