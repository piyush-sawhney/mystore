import { useInfiniteQuery, useQuery } from "@tanstack/react-query";

import { api } from "../../../api/client";
import { PAGE_SIZE } from "../hooks";
import type {
  CashflowSummary,
  MoneyCategory,
  MoneyEntry,
  ProfitSummary,
} from "./types";

interface EntryOptions {
  enabled?: boolean;
  entryType?: string;
  search?: string;
  /** Entry lifecycle state; the backend defaults to active-only. */
  status?: "active" | "voided";
}

/** The operating ledger, newest first. Only call when the role can read it. */
export function useMoneyEntries(merchantId: string, options: EntryOptions = {}) {
  const { enabled = true, entryType = "", search = "", status } = options;
  const query = useInfiniteQuery({
    queryKey: ["money-entries", merchantId, entryType, search, status ?? "active"],
    enabled: Boolean(merchantId) && enabled,
    initialPageParam: 0,
    queryFn: async ({ pageParam }) => {
      const params: {
        limit: number;
        offset: number;
        entry_type?: string;
        q?: string;
        status?: string;
      } = {
        limit: PAGE_SIZE,
        offset: pageParam,
      };
      if (entryType) params.entry_type = entryType;
      if (search.trim()) params.q = search.trim();
      if (status) params.status = status;
      const { data, error } = await api.GET("/api/v1/m/{merchant_id}/money/entries", {
        params: { path: { merchant_id: merchantId }, query: params },
      });
      if (error) throw error;
      return data as unknown as { items: MoneyEntry[]; total: number };
    },
    getNextPageParam: (_last, pages) => {
      const loaded = pages.reduce((count, page) => count + page.items.length, 0);
      return loaded < (pages[0]?.total ?? 0) ? loaded : undefined;
    },
  });
  const items = (query.data?.pages ?? []).flatMap((page) => page.items);
  return {
    ...query,
    items,
    total: query.data?.pages[0]?.total ?? 0,
    hasNext: query.hasNextPage,
    loadingMore: query.isFetchingNextPage,
    loadMore: () => void query.fetchNextPage(),
  };
}

export function useMoneyCategories(merchantId: string, enabled = true) {
  return useQuery({
    queryKey: ["money-categories", merchantId],
    enabled: Boolean(merchantId) && enabled,
    queryFn: async () => {
      const { data, error } = await api.GET("/api/v1/m/{merchant_id}/money/categories", {
        params: { path: { merchant_id: merchantId } },
      });
      if (error) throw error;
      return data as unknown as MoneyCategory[];
    },
  });
}

interface SummaryOptions {
  month?: string;
  enabled?: boolean;
}

export function useCashflowSummary(merchantId: string, options: SummaryOptions = {}) {
  const { month, enabled = true } = options;
  return useQuery({
    queryKey: ["cashflow", merchantId, month ?? "current"],
    enabled: Boolean(merchantId) && enabled,
    queryFn: async () => {
      const { data, error } = await api.GET("/api/v1/m/{merchant_id}/money/cashflow", {
        params: {
          path: { merchant_id: merchantId },
          query: month ? { month } : {},
        },
      });
      if (error) throw error;
      return data as unknown as CashflowSummary;
    },
  });
}

export function useProfitSummary(merchantId: string, options: SummaryOptions = {}) {
  const { month, enabled = true } = options;
  return useQuery({
    queryKey: ["profit", merchantId, month ?? "current"],
    enabled: Boolean(merchantId) && enabled,
    retry: false,
    queryFn: async () => {
      const { data, error } = await api.GET("/api/v1/m/{merchant_id}/money/profit", {
        params: {
          path: { merchant_id: merchantId },
          query: month ? { month } : {},
        },
      });
      if (error) throw error;
      return data as unknown as ProfitSummary;
    },
  });
}
