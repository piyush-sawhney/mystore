import { useQuery } from "@tanstack/react-query";
import { useOutletContext } from "react-router-dom";

import { api } from "../../api/client";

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
  created_at: string;
}

export interface CustomerRow {
  id: string;
  name: string;
  phone?: string | null;
  address?: string | null;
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

export function useOrders(merchantId: string, statusFilter = "all") {
  return useQuery({
    queryKey: ["orders", merchantId, statusFilter],
    queryFn: async () => {
      const query: Record<string, string | number> = { limit: 50 };
      if (statusFilter !== "all") query.order_status = statusFilter;
      const { data, error } = await api.GET("/api/v1/m/{merchant_id}/orders", {
        params: { path: { merchant_id: merchantId }, query },
      });
      if (error) throw error;
      return data as unknown as { items: OrderRow[]; total: number };
    },
  });
}

export function useCustomers(merchantId: string, search = "", filter = "all") {
  return useQuery({
    queryKey: ["customers", merchantId, search, filter],
    queryFn: async () => {
      const query: Record<string, string | number | boolean> = { limit: 50 };
      if (search) query.q = search;
      if (filter === "dues") query.has_dues = true;
      if (filter === "advance") query.sort = "advances";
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

export function useItems(merchantId: string) {
  return useQuery({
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
