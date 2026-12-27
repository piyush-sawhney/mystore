import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { api, tokenStore } from "../../api/client";
import { configValue } from "../../lib/runtime-config";
import type {
  AdminAccount,
  AdminAdjustCreditRequest,
  AdminAuditList,
  AdminAuthEventList,
  AdminChangePlanRequest,
  AdminDailyPoint,
  AdminGrowthMetrics,
  AdminManualPayment,
  AdminMerchantDetail,
  AdminMerchantList,
  AdminMerchantSummary,
  AdminMerchantUpdate,
  AdminPlatformStats,
  AdminPlansOverview,
  AdminSecurityOverview,
  PlanCatalogEntry,
} from "./types";

export const ADMIN_PAGE_SIZE = 50;

export interface MerchantFilters {
  q: string;
  status: string;
  plan: string;
  sort: string;
  sortDir: string;
  attention: string;
}

export interface AuditFilters {
  merchantId: string;
  action: string;
  actorUserId: string;
  since: string;
  until: string;
}

export interface AuthEventFilters {
  event: string;
  since: string;
  until: string;
  ip: string;
}

const adminKeys = {
  all: ["admin"] as const,
  overview: ["admin", "growth-metrics"] as const,
  stats: ["admin", "platform-stats"] as const,
  dailySeries: (days: number) => ["admin", "daily-series", days] as const,
  merchants: (filters: MerchantFilters) => ["admin", "merchants", filters] as const,
  merchant: (id: string) => ["admin", "merchant", id] as const,
  audit: (filters: AuditFilters) => ["admin", "audit", filters] as const,
  admins: ["admin", "admins"] as const,
  plans: ["admin", "plans"] as const,
  security: ["admin", "security", "overview"] as const,
  authEvents: (filters: AuthEventFilters) => ["admin", "security", "auth-events", filters] as const,
};

/** Download a CSV endpoint with the current bearer token. */
export async function downloadAdminCsv(
  path: string,
  params: Record<string, string | undefined>,
  filename: string,
): Promise<void> {
  const base = configValue(
    "apiBase",
    import.meta.env.VITE_API_BASE as string | undefined,
    "",
  );
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value) search.set(key, value);
  }
  const query = search.toString();
  const response = await fetch(`${base}${path}${query ? `?${query}` : ""}`, {
    headers: tokenStore.access
      ? { Authorization: `Bearer ${tokenStore.access}` }
      : undefined,
  });
  if (!response.ok) throw new Error("Export failed. Try again in a moment.");
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

export function useAdminOverview() {
  return useQuery({
    queryKey: adminKeys.overview,
    refetchInterval: 60_000,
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
    refetchInterval: 60_000,
    queryFn: async (): Promise<AdminPlatformStats> => {
      const { data, error } = await api.GET("/api/v1/admin/platform-stats");
      if (error || !data) throw error ?? new Error("Failed to load platform stats");
      return data as unknown as AdminPlatformStats;
    },
  });
}

export function useAdminDailySeries(days: number) {
  return useQuery({
    queryKey: adminKeys.dailySeries(days),
    refetchInterval: 60_000,
    queryFn: async (): Promise<AdminDailyPoint[]> => {
      const { data, error } = await api.GET("/api/v1/admin/daily-series", {
        params: { query: { days } },
      });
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

/** Plan catalog + platform defaults as the founder console sees them. */
export function useAdminPlans() {
  return useQuery({
    queryKey: adminKeys.plans,
    queryFn: async (): Promise<AdminPlansOverview> => {
      const { data, error } = await api.GET("/api/v1/admin/plans");
      if (error || !data) throw error ?? new Error("Failed to load plans");
      return data as unknown as AdminPlansOverview;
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

export function useAdminMerchants(filters: MerchantFilters) {
  return useInfiniteQuery({
    queryKey: adminKeys.merchants(filters),
    initialPageParam: 0,
    queryFn: async ({ pageParam }): Promise<AdminMerchantList> => {
      const { data, error } = await api.GET("/api/v1/admin/merchants", {
        params: {
          query: {
            q: filters.q || undefined,
            status: (filters.status || undefined) as
              | "active"
              | "paused"
              | "suspended"
              | undefined,
            plan_code: (filters.plan || undefined) as
              | "trial_90_plus_90"
              | "micro_free"
              | "base_qtr_v1"
              | "base_yr_v1"
              | undefined,
            attention: (filters.attention || undefined) as
              | "trial_ending"
              | "grace"
              | "paying"
              | "suspended"
              | "renewing"
              | "near_cap"
              | "dormant"
              | "comped"
              | "overridden"
              | "new_7d"
              | undefined,
            sort: filters.sort as
              | "newest"
              | "oldest"
              | "gmv"
              | "revenue"
              | "name"
              | "orders"
              | "last_order"
              | "trial_end"
              | "period_end",
            sort_dir: (filters.sortDir || undefined) as "asc" | "desc" | undefined,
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

export function useAdminAdmins() {
  return useQuery({
    queryKey: adminKeys.admins,
    queryFn: async (): Promise<AdminAccount[]> => {
      const { data, error } = await api.GET("/api/v1/admin/admins");
      if (error || !data) throw error ?? new Error("Failed to load admins");
      return data as unknown as AdminAccount[];
    },
  });
}

export function useAdminSecurityOverview() {
  return useQuery({
    queryKey: adminKeys.security,
    refetchInterval: 60_000,
    queryFn: async (): Promise<AdminSecurityOverview> => {
      const { data, error } = await api.GET("/api/v1/admin/security/overview");
      if (error || !data) throw error ?? new Error("Failed to load security metrics");
      return data as unknown as AdminSecurityOverview;
    },
  });
}

export function useAdminAuthEvents(filters: AuthEventFilters) {
  return useInfiniteQuery({
    queryKey: adminKeys.authEvents(filters),
    initialPageParam: 0,
    queryFn: async ({ pageParam }): Promise<AdminAuthEventList> => {
      const { data, error } = await api.GET("/api/v1/admin/security/auth-events", {
        params: {
          query: {
            event: filters.event || undefined,
            since: filters.since || undefined,
            until: filters.until || undefined,
            ip: filters.ip || undefined,
            limit: ADMIN_PAGE_SIZE,
            offset: pageParam,
          },
        },
      });
      if (error || !data) throw error ?? new Error("Failed to load auth events");
      return data as unknown as AdminAuthEventList;
    },
    getNextPageParam: (last) =>
      last.offset + last.limit < last.total ? last.offset + last.limit : undefined,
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
            actor_user_id: filters.actorUserId || undefined,
            since: filters.since || undefined,
            until: filters.until || undefined,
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

export function useChangePlan(merchantId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: AdminChangePlanRequest) => {
      const { data, error } = await api.POST(
        "/api/v1/admin/merchants/{merchant_id}/plan",
        {
          params: { path: { merchant_id: merchantId } },
          body: payload,
        },
      );
      if (error || !data) throw error ?? new Error("Failed to change the plan");
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: adminKeys.all });
    },
  });
}

export function useResetOverrides(merchantId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (reason: string) => {
      const { data, error } = await api.POST(
        "/api/v1/admin/merchants/{merchant_id}/reset-overrides",
        {
          params: { path: { merchant_id: merchantId } },
          body: { reason },
        },
      );
      if (error || !data) throw error ?? new Error("Failed to clear overrides");
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: adminKeys.all });
    },
  });
}

export function useAdjustCredit(merchantId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (payload: AdminAdjustCreditRequest) => {
      const { data, error } = await api.POST(
        "/api/v1/admin/merchants/{merchant_id}/credit",
        {
          params: { path: { merchant_id: merchantId } },
          body: payload,
        },
      );
      if (error || !data) throw error ?? new Error("Failed to adjust credit");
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
