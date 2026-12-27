import { ArrowDown, ArrowUp, Download, RefreshCw, Search, X } from "lucide-react";
import { useDeferredValue, useState, type ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";

import { errorMessage } from "../../api/client";
import { Button } from "../../components/ui/Button";
import { EmptyStateCard } from "../../components/ui/EmptyStateCard";
import { Select, TextInput } from "../../components/ui/Field";
import { LoadMore } from "../../components/ui/LoadMore";
import { PageHeader } from "../../components/ui/PageHeader";
import { StatusBadge } from "../../components/ui/StatusBadge";
import { formatPaise } from "../../lib/money";
import { formatShortDate, timeAgo, titleCase } from "../../lib/utils";
import { AdminError, AdminSpinner } from "./adminUi";
import { downloadAdminCsv, useAdminMerchants } from "./queries";
import {
  ATTENTION_LABELS,
  PLAN_LABELS,
  type AttentionFilter,
  type AdminMerchantSummary,
} from "./types";

type Sort = "newest" | "oldest" | "gmv" | "revenue" | "name" | "orders" | "last_order";

const SORT_OPTIONS = new Set([
  "newest",
  "oldest",
  "gmv",
  "revenue",
  "name",
  "orders",
  "last_order",
  "trial_end",
  "period_end",
]);

const QUICK_VIEWS: { key: AttentionFilter | ""; label: string }[] = [
  { key: "", label: "All shops" },
  { key: "trial_ending", label: "Trials ending" },
  { key: "grace", label: "Grace period" },
  { key: "paying", label: "Paying" },
  { key: "renewing", label: "Renewals" },
  { key: "near_cap", label: "Near cap" },
  { key: "dormant", label: "Dormant" },
  { key: "comped", label: "Comped" },
  { key: "overridden", label: "Overridden" },
  { key: "suspended", label: "Suspended" },
  { key: "new_7d", label: "New (7d)" },
];

const PLAN_OPTIONS = [
  { value: "trial_90_plus_90", label: "Trial" },
  { value: "micro_free", label: "Micro Free" },
  { value: "base_qtr_v1", label: "Base · Quarterly" },
  { value: "base_yr_v1", label: "Base · Yearly" },
];

function daysUntil(value: string | null | undefined): number | null {
  if (!value) return null;
  const diff = new Date(value).getTime() - Date.now();
  if (Number.isNaN(diff)) return null;
  return Math.floor(diff / 86_400_000);
}

function merchantBadges(merchant: AdminMerchantSummary) {
  const badges: { key: string; status: string; label: string; tone?: "brand" | "attention" | "danger" | "positive" | "neutral" }[] = [];
  if (merchant.comp_active) {
    badges.push({ key: "comp", status: "comp", label: "Comp", tone: "brand" });
  }
  if (merchant.has_overrides) {
    badges.push({ key: "override", status: "override", label: "Override", tone: "attention" });
  }
  if (merchant.subscription_status === "grace_period") {
    badges.push({ key: "grace", status: "grace_period", label: "Grace period", tone: "danger" });
  }
  const trialDays = daysUntil(merchant.trial_ends_at);
  if (
    (merchant.subscription_status === "trialing" || merchant.plan_code === "trial_90_plus_90") &&
    trialDays !== null &&
    trialDays >= 0 &&
    trialDays <= 7
  ) {
    badges.push({ key: "trial", status: "trial_ending", label: "Trial ending", tone: "danger" });
  }
  if (
    merchant.plan_code === "micro_free" &&
    merchant.quarterly_accepted_orders >= 8
  ) {
    badges.push({ key: "cap", status: "near_cap", label: "Near cap", tone: "attention" });
  }
  const lastOrderAge =
    merchant.last_order_at && merchant.orders_accepted_total >= 10
      ? Date.now() - new Date(merchant.last_order_at).getTime()
      : null;
  if (lastOrderAge !== null && lastOrderAge > 30 * 86_400_000) {
    badges.push({ key: "dormant", status: "dormant", label: "Dormant", tone: "attention" });
  }
  return badges;
}

/**
 * Every shop on the platform. A desktop data table on purpose: the founder
 * console is not a mobile-first surface, so density and scannability win.
 * All filters live in the URL so views are shareable and survive back/forward.
 */
export function AdminMerchantsPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  const q = searchParams.get("q") ?? "";
  const status = searchParams.get("status") ?? "";
  const plan = searchParams.get("plan_code") ?? "";
  const rawAttention = searchParams.get("attention") ?? "";
  const attention: AttentionFilter | "" =
    rawAttention in ATTENTION_LABELS ? (rawAttention as AttentionFilter) : "";
  const rawSort = searchParams.get("sort") ?? "newest";
  const sort: Sort = (SORT_OPTIONS.has(rawSort) ? rawSort : "newest") as Sort;
  const sortDir = searchParams.get("dir") === "asc" ? "asc" : searchParams.get("dir") === "desc" ? "desc" : "";
  const deferredQ = useDeferredValue(q.trim());

  const updateParams = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(searchParams);
    for (const [key, value] of Object.entries(patch)) {
      if (value === null || value === "") next.delete(key);
      else next.set(key, value);
    }
    setSearchParams(next, { replace: true });
  };

  const {
    data,
    error,
    isLoading,
    isFetchingNextPage,
    hasNextPage,
    fetchNextPage,
    refetch,
  } = useAdminMerchants({
    q: deferredQ,
    status,
    plan,
    attention,
    sort,
    sortDir,
  });

  const items = data?.pages.flatMap((page) => page.items) ?? [];
  const total = data?.pages[0]?.total ?? 0;
  const hasFilters = Boolean(deferredQ || status || plan || attention);

  const clearFilters = () => {
    updateParams({ q: null, status: null, plan_code: null, attention: null });
  };

  const toggleSort = (column: Sort) => {
    if (sort === column) {
      const current = sortDir || (column === "name" ? "asc" : "desc");
      updateParams({ sort: column, dir: current === "asc" ? "desc" : "asc" });
    } else {
      updateParams({ sort: column, dir: column === "name" ? "asc" : "desc" });
    }
  };

  const sortIndicator = (column: Sort) => {
    if (sort !== column) return null;
    const current = sortDir || (column === "name" ? "asc" : "desc");
    return current === "asc" ? (
      <ArrowUp className="h-3 w-3" />
    ) : (
      <ArrowDown className="h-3 w-3" />
    );
  };

  const exportCsv = async () => {
    setExporting(true);
    setExportError(null);
    try {
      await downloadAdminCsv(
        "/api/v1/admin/merchants/export.csv",
        {
          q: deferredQ || undefined,
          status: status || undefined,
          plan_code: plan || undefined,
          attention: attention || undefined,
          sort,
          sort_dir: sortDir || undefined,
        },
        "mystore-shops.csv",
      );
    } catch (err) {
      setExportError(errorMessage(err));
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-3">
      <PageHeader
        title="Shops"
        subtitle={`${total} on the platform${hasFilters ? " (filtered)" : ""}${
          items.length > 0 ? ` · showing ${items.length}` : ""
        }`}
        actions={
          <div className="flex items-center gap-2">
            <Button variant="secondary" loading={exporting} onClick={() => void exportCsv()}>
              <Download className="h-4 w-4" />
              Export CSV
            </Button>
            <Button variant="secondary" onClick={() => void refetch()}>
              <RefreshCw className="h-4 w-4" />
              Refresh
            </Button>
          </div>
        }
      />

      {/* Quick views */}
      <div className="no-scrollbar flex gap-1.5 overflow-x-auto pb-0.5">
        {QUICK_VIEWS.map((view) => {
          const active = attention === view.key;
          return (
            <button
              key={view.key || "all"}
              type="button"
              aria-pressed={active}
              onClick={() => updateParams({ attention: view.key || null })}
              className={
                active
                  ? "shrink-0 rounded-full border border-brand-600 bg-brand-50 px-3 py-1.5 text-[12px] font-medium text-brand-700"
                  : "shrink-0 rounded-full border border-border-subtle bg-surface px-3 py-1.5 text-[12px] font-medium text-ink-secondary hover:bg-surface-subtle"
              }
            >
              {view.label}
            </button>
          );
        })}
      </div>

      {/* Filter toolbar */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-64 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
          <TextInput
            placeholder="Search by shop name or slug"
            value={q}
            onChange={(event) => updateParams({ q: event.target.value })}
            className="pl-9"
            aria-label="Search shops"
            autoFocus
          />
        </div>
        <div className="w-44">
          <Select
            value={status}
            onChange={(event) => updateParams({ status: event.target.value })}
            aria-label="Filter by shop status"
          >
            <option value="">All shop statuses</option>
            <option value="active">Active</option>
            <option value="paused">Paused</option>
            <option value="suspended">Suspended</option>
          </Select>
        </div>
        <div className="w-44">
          <Select
            value={plan}
            onChange={(event) => updateParams({ plan_code: event.target.value })}
            aria-label="Filter by plan"
          >
            <option value="">All plans</option>
            {PLAN_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
        </div>
        {hasFilters ? (
          <Button variant="ghost" onClick={clearFilters}>
            Clear filters
          </Button>
        ) : null}
      </div>

      {hasFilters ? (
        <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
          {deferredQ ? (
            <FilterChip label={`Search: ${deferredQ}`} onRemove={() => updateParams({ q: null })} />
          ) : null}
          {status ? (
            <FilterChip
              label={`Status: ${titleCase(status)}`}
              onRemove={() => updateParams({ status: null })}
            />
          ) : null}
          {plan ? (
            <FilterChip
              label={`Plan: ${PLAN_LABELS[plan] ?? plan}`}
              onRemove={() => updateParams({ plan_code: null })}
            />
          ) : null}
          {attention ? (
            <FilterChip
              label={ATTENTION_LABELS[attention]}
              onRemove={() => updateParams({ attention: null })}
            />
          ) : null}
        </div>
      ) : null}

      {exportError ? (
        <p role="alert" className="text-[13px] text-danger-700">
          {exportError}
        </p>
      ) : null}

      {isLoading ? (
        <AdminSpinner />
      ) : error ? (
        <AdminError error={error} onRetry={() => void refetch()} />
      ) : items.length === 0 ? (
        <EmptyStateCard
          title={hasFilters ? "No shops match" : "No shops yet"}
          body={
            hasFilters
              ? "Try a different search term or clear the filters."
              : "Shops appear here as merchants sign up."
          }
          action={
            hasFilters ? (
              <Button variant="secondary" onClick={clearFilters}>
                Clear filters
              </Button>
            ) : undefined
          }
        />
      ) : (
        <>
          <div className="spatial-card overflow-x-auto rounded-2xl shadow-e3">
            <table className="w-full min-w-[1000px] border-collapse text-left text-[13px]">
              <caption className="sr-only">
                Shops on the platform, sortable and filterable
              </caption>
              <thead className="sticky top-0 z-10">
                <tr className="border-b border-border-subtle bg-surface-subtle text-[11px] uppercase tracking-wide text-ink-muted">
                  <th scope="col" className="px-4 py-2.5 font-medium">
                    <SortButton onClick={() => toggleSort("name")} active={sort === "name"}>
                      Shop {sortIndicator("name")}
                    </SortButton>
                  </th>
                  <th scope="col" className="px-3 py-2.5 font-medium">
                    Status
                  </th>
                  <th scope="col" className="px-3 py-2.5 font-medium">
                    Plan
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-right font-medium">
                    <SortButton
                      onClick={() => toggleSort("gmv")}
                      active={sort === "gmv"}
                      align="right"
                    >
                      Sales (GMV) {sortIndicator("gmv")}
                    </SortButton>
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-right font-medium">
                    <SortButton
                      onClick={() => toggleSort("revenue")}
                      active={sort === "revenue"}
                      align="right"
                    >
                      Collected {sortIndicator("revenue")}
                    </SortButton>
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-right font-medium">
                    <SortButton
                      onClick={() => toggleSort("orders")}
                      active={sort === "orders"}
                      align="right"
                    >
                      Orders {sortIndicator("orders")}
                    </SortButton>
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-right font-medium">
                    Items
                  </th>
                  <th scope="col" className="px-3 py-2.5 text-right font-medium">
                    Seats
                  </th>
                  <th scope="col" className="px-3 py-2.5 font-medium">
                    <SortButton
                      onClick={() => toggleSort("last_order")}
                      active={sort === "last_order"}
                    >
                      Last order {sortIndicator("last_order")}
                    </SortButton>
                  </th>
                  <th scope="col" className="px-4 py-2.5 font-medium">
                    <SortButton
                      onClick={() => toggleSort("newest")}
                      active={sort === "newest" || sort === "oldest"}
                    >
                      Joined {sortIndicator("newest")}
                    </SortButton>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle">
                {items.map((merchant) => {
                  const badges = merchantBadges(merchant);
                  return (
                    <tr
                      key={merchant.id}
                      tabIndex={0}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          navigate(`/admin/merchants/${merchant.id}`);
                        }
                      }}
                      onClick={() => navigate(`/admin/merchants/${merchant.id}`)}
                      className="cursor-pointer transition-colors hover:bg-surface-subtle/70 focus-visible:bg-surface-subtle focus-visible:outline-none"
                    >
                      <td className="max-w-[260px] px-4 py-2.5">
                        <Link
                          to={`/admin/merchants/${merchant.id}`}
                          onClick={(event) => event.stopPropagation()}
                          className="block truncate font-medium text-ink-primary hover:text-brand-700"
                        >
                          {merchant.display_name}
                        </Link>
                        <span className="block truncate text-[11px] text-ink-muted">
                          /{merchant.slug}
                        </span>
                        {badges.length > 0 ? (
                          <span className="mt-1 flex flex-wrap gap-1">
                            {badges.map((badge) => (
                              <StatusBadge
                                key={badge.key}
                                status={badge.status}
                                label={badge.label}
                                tone={badge.tone}
                              />
                            ))}
                          </span>
                        ) : null}
                      </td>
                      <td className="px-3 py-2.5">
                        <StatusBadge status={merchant.status} />
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex flex-wrap items-center gap-1">
                          {merchant.plan_code ? (
                            <StatusBadge
                              status={merchant.plan_code}
                              tone="brand"
                              label={
                                PLAN_LABELS[merchant.plan_code] ??
                                titleCase(merchant.plan_code)
                              }
                            />
                          ) : (
                            <StatusBadge status="no_plan" label="No plan" />
                          )}
                          {merchant.subscription_status &&
                          merchant.subscription_status !== "active" &&
                          merchant.subscription_status !== "trialing" ? (
                            <StatusBadge status={merchant.subscription_status} />
                          ) : null}
                        </div>
                        {merchant.subscription_status === "trialing" &&
                        merchant.trial_ends_at ? (
                          <p className="mt-0.5 text-[11px] text-ink-muted">
                            trial ends {formatShortDate(merchant.trial_ends_at)}
                          </p>
                        ) : merchant.comp_until ? (
                          <p className="mt-0.5 text-[11px] text-ink-muted">
                            comp until {formatShortDate(merchant.comp_until)}
                          </p>
                        ) : merchant.current_period_end &&
                          (merchant.plan_code === "base_qtr_v1" ||
                            merchant.plan_code === "base_yr_v1") ? (
                          <p
                            className={
                              new Date(merchant.current_period_end).getTime() - Date.now() <=
                              7 * 86400000
                                ? "mt-0.5 text-[11px] font-medium text-danger-700"
                                : "mt-0.5 text-[11px] text-ink-muted"
                            }
                          >
                            paid until {formatShortDate(merchant.current_period_end)}
                          </p>
                        ) : null}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums">
                        {formatPaise(merchant.gmv_paise_total)}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums">
                        {formatPaise(merchant.revenue_collected_paise)}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums">
                        {merchant.orders_accepted_total}
                        {(merchant.plan_code === "micro_free" ||
                          merchant.plan_code === "trial_90_plus_90") && (
                          <span className="block text-[11px] font-normal text-ink-muted">
                            {merchant.quarterly_accepted_orders} this quarter
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums">
                        {merchant.active_items}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums">
                        {merchant.extra_staff_seats}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-ink-secondary">
                        {merchant.last_order_at ? timeAgo(merchant.last_order_at) : " - "}
                      </td>
                      <td className="whitespace-nowrap px-4 py-2.5 text-ink-secondary">
                        {formatShortDate(merchant.created_at)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <LoadMore
            shown={items.length}
            total={total}
            hasNext={Boolean(hasNextPage)}
            loading={isFetchingNextPage}
            onLoadMore={() => void fetchNextPage()}
          />
        </>
      )}
    </div>
  );
}

function SortButton({
  children,
  onClick,
  active,
  align = "left",
}: {
  children: ReactNode;
  onClick: () => void;
  active: boolean;
  align?: "left" | "right";
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`inline-flex items-center gap-1 uppercase tracking-wide hover:text-ink-primary ${
        active ? "text-ink-primary" : ""
      } ${align === "right" ? "justify-end" : ""}`}
    >
      {children}
    </button>
  );
}

function FilterChip({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-attention-200 bg-attention-50 px-2.5 py-1 font-medium text-attention-700">
      {label}
      <button
        type="button"
        aria-label={`Remove filter ${label}`}
        className="ml-0.5 leading-none hover:opacity-70"
        onClick={onRemove}
      >
        <X className="h-3 w-3" />
      </button>
    </span>
  );
}
