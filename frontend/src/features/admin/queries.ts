import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { api } from "../../api/client";
import type {
  AdminAuditList,
  AdminDailyPoint,
  AdminGrowthMetrics,
  AdminManualPayment,
  AdminMerchantDetail,
  AdminMerchantList,
  AdminMerchantSummary,
  AdminMerchantUpdate,
  AdminPlatformStats,
  PlanCatalogEntry,
} from "./types";

export const ADMIN_PAGE_SIZE = 50;

export interface MerchantFilters {
  q: string;
  status: string;
  plan: string;
  sort: string;
  attention: string;
}

export interface AuditFilters {
  merchantId: string;
  action: string;
}

const adminKeys = {
  all: ["admin"] as const,
  overview: ["admin", "growth-metrics"] as const,
  stats: ["admin", "platform-stats"] as const,
  merchants: (filters: MerchantFilters) => ["admin", "merchants", filters] as const,
  merchant: (id: string) => ["admin", "merchant", id] as const,
  audit: (filters: AuditFilters) => ["admin", "audit", filters] as const,
};

export function useAdminOverview() {
  return useQuery({
    queryKey: adminKeys.overview,
    queryFn: async (): Promise<AdminGrowthMetrics> => {
      const { data, error } = await api.GET("/api/v1/admin/growth-metrics");
      if (error || !data) throw error ?? new Error("Failed to load growth metrics");
      return data as unknown as AdminGrowthMetrics;
    },
  });
}

export function useAdminPlatformStats() {
  return useQuery({
    queryKey: adminKeys.stats,
    queryFn: async (): Promise<AdminPlatformStats> => {
      const { data, error } = await api.GET("/api/v1/admin/platform-stats");
      if (error || !data) throw error ?? new Error("Failed to load platform stats");
      return data as unknown as AdminPlatformStats;
    },
  });
}

export function useAdminDailySeries() {
  return useQuery({
    queryKey: ["admin", "daily-series"] as const,
    queryFn: async (): Promise<AdminDailyPoint[]> => {
      const { data, error } = await api.GET("/api/v1/admin/daily-series");
      if (error || !data) throw error ?? new Error("Failed to load trends");
      return data as unknown as AdminDailyPoint[];
    },
  });
}

/** Plan catalogue (public endpoint) for price hints in the payment form. */
export function usePlanCatalog() {
  return useQuery({
    queryKey: ["admin", "plan-catalog"] as const,
    staleTime: 10 * 60_000,
    queryFn: async (): Promise<PlanCatalogEntry[]> => {
      const { data, error } = await api.GET("/api/v1/public/plans");
      if (error || !data) throw error ?? new Error("Failed to load plans");
      return data as unknown as PlanCatalogEntry[];
    },
  });
}

/** Typeahead for the audit page's shop filter. */
export function useMerchantLookup(query: string) {
  const needle = query.trim();
  return useQuery({
    queryKey: ["admin", "lookup", needle] as const,
    enabled: needle.length >= 2,
    queryFn: async (): Promise<AdminMerchantSummary[]> => {
      const { data, error } = await api.GET("/api/v1/admin/merchants", {
        params: { query: { q: needle, limit: 8 } },
      });
      if (error || !data) throw error ?? new Error("Failed to search shops");
      return (data as unknown as AdminMerchantList).items;
    },
  });
}

export function useAdminMerchants(filters: MerchantFilters) {  return useInfiniteQuery({
    queryKey: adminKeys.merchants(filters),
    initialPageParam: 0,
    queryFn: async ({ pageParam }): Promise<AdminMerchantList> => {
      const { data, error } = await api.GET("/api/v1/admin/merchants", {
        params: {
          query: {
            q: filters.q || undefined,
            status: filters.status || undefined,
            plan_code: filters.plan || undefined,
            attention: filters.attention || undefined,
            sort: filters.sort,
            limit: ADMIN_PAGE_SIZE,
            offset: pageParam,
          },
        },
      });
      if (error || !data) throw error ?? new Error("Failed to load shops");
      return data as unknown as AdminMerchantList;
    },
    getNextPageParam: (last) =>
      last.offset + last.limit < last.total ? last.offset + last.limit : undefined,
  });
}

export function useAdminMerchant(merchantId: string | undefined) {
  return useQuery({
    queryKey: adminKeys.merchant(merchantId ?? ""),
    enabled: Boolean(merchantId),
    queryFn: async (): Promise<AdminMerchantDetail> => {
      const { data, error } = await api.GET("/api/v1/admin/merchants/{merchant_id}", {
        params: { path: { merchant_id: merchantId! } },
      });
      if (error || !data) throw error ?? new Error("Failed to load the shop");
      return data as unknown as AdminMerchantDetail;
    },
  });
}

export function useAdminAudit(filters: AuditFilters) {
  return useInfiniteQuery({
    queryKey: adminKeys.audit(filters),
    initialPageParam: 0,
    queryFn: async ({ pageParam }): Promise<AdminAuditList> => {
      const { data, error } = await api.GET("/api/v1/admin/audit", {
        params: {
          query: {
            merchant_id: filters.merchantId || undefined,
            action: filters.action || undefined,
            limit: ADMIN_PAGE_SIZE,
            offset: pageParam,
          },
        },
      });
      if (error || !data) throw error ?? new Error("Failed to load the audit log");
      return data as unknown as AdminAuditList;
    },
    getNextPageParam: (last) =>
      last.offset + last.limit < last.total ? last.offset + last.limit : undefined,
  });
}

export function useUpdateEntitlements(merchantId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: AdminMerchantUpdate) => {
      const { data, error } = await api.PATCH(
        "/api/v1/admin/merchants/{merchant_id}/entitlements",
        {
          params: { path: { merchant_id: merchantId } },
          body: payload,
        },
      );
      if (error || !data) throw error ?? new Error("Failed to update entitlements");
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: adminKeys.all });
    },
  });
}

export function useRecordManualPayment(merchantId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: AdminManualPayment) => {
      const { data, error } = await api.POST(
        "/api/v1/admin/merchants/{merchant_id}/manual-payment",
        {
          params: { path: { merchant_id: merchantId } },
          body: payload,
        },
      );
      if (error || !data) throw error ?? new Error("Failed to record the payment");
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: adminKeys.all });
    },
  });
}

export function useExtendSubscription(merchantId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (days: number) => {
      const { data, error } = await api.POST(
        "/api/v1/admin/merchants/{merchant_id}/extend",
        { params: { path: { merchant_id: merchantId } }, body: { days } },
      );
      if (error || !data) throw error ?? new Error("Failed to extend the subscription");
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: adminKeys.all });
    },
  });
}

export function useSetExtraSeats(merchantId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (seats: number) => {
      const { data, error } = await api.POST(
        "/api/v1/admin/merchants/{merchant_id}/seats",
        { params: { path: { merchant_id: merchantId } }, body: { seats } },
      );
      if (error || !data) throw error ?? new Error("Failed to set seats");
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: adminKeys.all });
    },
  });
}

export function useSetStoragePacks(merchantId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (packs: number) => {
      const { data, error } = await api.POST(
        "/api/v1/admin/merchants/{merchant_id}/storage",
        { params: { path: { merchant_id: merchantId } }, body: { packs } },
      );
      if (error || !data) throw error ?? new Error("Failed to set storage packs");
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: adminKeys.all });
    },
  });
}

export function useSetMerchantStatus(merchantId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { status: "active" | "suspended"; reason?: string }) => {
      const { data, error } = await api.POST(
        "/api/v1/admin/merchants/{merchant_id}/status",
        {
          params: { path: { merchant_id: merchantId } },
          body: { status: input.status, reason: input.reason ?? null },
        },
      );
      if (error || !data) throw error ?? new Error("Failed to change the shop status");
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: adminKeys.all });
    },
  });
}
