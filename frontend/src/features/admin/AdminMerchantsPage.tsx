import { ArrowDown, ArrowUp, Search } from "lucide-react";
import { useDeferredValue, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";

import { Button } from "../../components/ui/Button";
import { EmptyStateCard } from "../../components/ui/EmptyStateCard";
import { Select, TextInput } from "../../components/ui/Field";
import { LoadMore } from "../../components/ui/LoadMore";
import { PageHeader } from "../../components/ui/PageHeader";
import { StatusBadge } from "../../components/ui/StatusBadge";
import { formatPaise } from "../../lib/money";
import { formatShortDate, timeAgo, titleCase } from "../../lib/utils";
import { AdminError, AdminSpinner } from "./adminUi";
import { useAdminMerchants } from "./queries";
import { ATTENTION_LABELS, PLAN_LABELS, type AttentionFilter } from "./types";

type Sort = "newest" | "oldest" | "gmv" | "revenue" | "name";

/**
 * Every shop on the platform. A desktop data table on purpose: the founder
 * console is not a mobile-first surface, so density and scannability win.
 */
export function AdminMerchantsPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [plan, setPlan] = useState("");
  const [sort, setSort] = useState<Sort>("newest");
  const deferredQ = useDeferredValue(q.trim());
  const rawAttention = searchParams.get("attention") ?? "";
  const attention: AttentionFilter | "" =
    rawAttention in ATTENTION_LABELS ? (rawAttention as AttentionFilter) : "";

  const {
    data,
    error,
    isLoading,
    isFetchingNextPage,
    hasNextPage,
    fetchNextPage,
    refetch,
  } = useAdminMerchants({ q: deferredQ, status, plan, sort, attention });

  const items = data?.pages.flatMap((page) => page.items) ?? [];
  const total = data?.pages[0]?.total ?? 0;
  const hasFilters = Boolean(deferredQ || status || plan || attention);

  const clearAll = () => {
    setQ("");
    setStatus("");
    setPlan("");
    setSearchParams({}, { replace: true });
  };

  const toggleJoinedSort = () => setSort(sort === "newest" ? "oldest" : "newest");

  const sortIndicator = (target: Sort | "joined") => {
    if (target === "joined" ? sort === "newest" || sort === "oldest" : sort === target) {
      return sort === "oldest" ? (
        <ArrowUp className="h-3 w-3" />
      ) : (
        <ArrowDown className="h-3 w-3" />
      );
    }
    return null;
  };

  return (
    <div className="space-y-3">
      <PageHeader
        title="Shops"
        subtitle={`${total} on the platform${hasFilters ? " (filtered)" : ""}`}
        actions={
          <Button variant="secondary" size="md" onClick={() => void refetch()}>
            Refresh
          </Button>
        }
      />

      {/* Filter toolbar */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-64 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
          <TextInput
            placeholder="Search by shop name or slug"
            value={q}
            onChange={(event) => setQ(event.target.value)}
            className="pl-9"
            aria-label="Search shops"
            autoFocus
          />
        </div>
        <div className="w-44">
          <Select
            value={status}
            onChange={(event) => setStatus(event.target.value)}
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
            onChange={(event) => setPlan(event.target.value)}
            aria-label="Filter by plan"
          >
            <option value="">All plans</option>
            <option value="trial_90_plus_90">Trial</option>
            <option value="micro_free">Micro Free</option>
            <option value="base_qtr_v1">Base · Quarterly</option>
            <option value="base_yr_v1">Base · Yearly</option>
          </Select>
        </div>
        {attention ? (
          <span className="inline-flex items-center gap-1 rounded-full border border-attention-200 bg-attention-50 px-2.5 py-1 text-[12px] font-medium text-attention-700">
            {ATTENTION_LABELS[attention]}
            <button
              aria-label="Clear this filter"
              className="ml-1 leading-none hover:opacity-70"
              onClick={() => setSearchParams({}, { replace: true })}
            >
              ×
            </button>
          </span>
        ) : null}
        {hasFilters ? (
          <Button variant="ghost" onClick={clearAll}>
            Clear
          </Button>
        ) : null}
      </div>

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
        />
      ) : (
        <>
          <div className="overflow-x-auto rounded-2xl border border-border-subtle bg-surface shadow-card">
            <table className="w-full min-w-[860px] border-collapse text-left text-[13px]">
              <thead>
                <tr className="border-b border-border-subtle bg-surface-subtle text-[11px] uppercase tracking-wide text-ink-muted">
                  <th className="px-4 py-2.5 font-medium">
                    <button
                      className="inline-flex items-center gap-1 uppercase tracking-wide hover:text-ink-primary"
                      onClick={() => setSort("name")}
                    >
                      Shop {sortIndicator("name")}
                    </button>
                  </th>
                  <th className="px-3 py-2.5 font-medium">Status</th>
                  <th className="px-3 py-2.5 font-medium">Plan</th>
                  <th className="px-3 py-2.5 text-right font-medium">
                    <button
                      className="inline-flex items-center gap-1 uppercase tracking-wide hover:text-ink-primary"
                      onClick={() => setSort("gmv")}
                    >
                      Sales (GMV) {sortIndicator("gmv")}
                    </button>
                  </th>
                  <th className="px-3 py-2.5 text-right font-medium">
                    <button
                      className="inline-flex items-center gap-1 uppercase tracking-wide hover:text-ink-primary"
                      onClick={() => setSort("revenue")}
                    >
                      Collected {sortIndicator("revenue")}
                    </button>
                  </th>
                  <th className="px-3 py-2.5 text-right font-medium">Orders</th>
                  <th className="px-3 py-2.5 text-right font-medium">Items</th>
                  <th className="px-3 py-2.5 text-right font-medium">Seats</th>
                  <th className="px-3 py-2.5 font-medium">Last order</th>
                  <th className="px-4 py-2.5 font-medium">
                    <button
                      className="inline-flex items-center gap-1 uppercase tracking-wide hover:text-ink-primary"
                      onClick={toggleJoinedSort}
                    >
                      Joined {sortIndicator("joined")}
                    </button>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle">
                {items.map((merchant) => (
                  <tr
                    key={merchant.id}
                    onClick={() => navigate(`/admin/merchants/${merchant.id}`)}
                    className="cursor-pointer transition-colors hover:bg-surface-subtle/70"
                  >
                    <td className="max-w-[260px] px-4 py-2.5">
                      <Link
                        to={`/admin/merchants/${merchant.id}`}
                        className="block truncate font-medium text-ink-primary hover:text-brand-700"
                      >
                        {merchant.display_name}
                      </Link>
                      <span className="block truncate text-[11px] text-ink-muted">
                        /{merchant.slug}
                      </span>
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
                        merchant.subscription_status !== "active" ? (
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
                ))}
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
