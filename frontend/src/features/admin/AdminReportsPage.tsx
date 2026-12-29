import { Download, RefreshCw, Search } from "lucide-react";
import { useDeferredValue, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { errorMessage } from "../../api/client";
import { Button } from "../../components/ui/Button";
import { EmptyStateCard } from "../../components/ui/EmptyStateCard";
import { Segmented, Select, TextInput } from "../../components/ui/Field";
import { LoadMore } from "../../components/ui/LoadMore";
import { PageHeader } from "../../components/ui/PageHeader";
import { StatusBadge } from "../../components/ui/StatusBadge";
import { formatPaise } from "../../lib/money";
import { formatShortDate, timeAgo } from "../../lib/utils";
import {
  AdminError,
  AdminSpinner,
  fromDateInput,
  toDateInput,
} from "./adminUi";
import {
  downloadAdminCsv,
  useAdminItemReport,
  useAdminShopReport,
} from "./queries";
import {
  ITEM_BLOCK_REASON_LABELS,
  PLAN_LABELS,
  type AdminItemReportRow,
  type AdminShopReportRow,
} from "./types";

type ReportTab = "shops" | "items";
type ReportFilterTab = "all" | "active" | "paused" | "suspended";
type BlockFilter = "all" | "blocked" | "clear";

const DEFAULT_SINCE = toDateInput(
  new Date(Date.now() - 29 * 86_400_000).toISOString(),
);
const DEFAULT_UNTIL = toDateInput(new Date().toISOString());

const REPORT_TABS: { value: ReportTab; label: string }[] = [
  { value: "shops", label: "Shops" },
  { value: "items", label: "Items" },
];

/** Per-shop and per-item activity reports with audited CSV exports. */
export function AdminReportsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const rawTab = searchParams.get("tab");
  const tab: ReportTab = rawTab === "items" ? "items" : "shops";
  const sinceDate = searchParams.get("since") ?? DEFAULT_SINCE;
  const untilDate = searchParams.get("until") ?? DEFAULT_UNTIL;

  const since = fromDateInput(sinceDate);
  const until = fromDateInput(untilDate, true);

  const updateParams = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(searchParams);
    for (const [key, value] of Object.entries(patch)) {
      if (value === null || value === "") next.delete(key);
      else next.set(key, value);
    }
    setSearchParams(next, { replace: true });
  };

  return (
    <div className="space-y-3">
      <PageHeader
        title="Reports"
        subtitle={`${sinceDate} to ${untilDate} · accepted and completed orders by order date`}
      />

      <div className="flex flex-wrap items-end gap-2">
        <div className="w-56 max-w-full">
          <Segmented
            options={REPORT_TABS}
            value={tab}
            onChange={(next) => updateParams({ tab: next === "shops" ? null : next })}
            ariaLabel="Report type"
          />
        </div>
        <div className="w-44">
          <TextInput
            type="date"
            label="From"
            value={sinceDate}
            onChange={(event) => updateParams({ since: event.target.value })}
          />
        </div>
        <div className="w-44">
          <TextInput
            type="date"
            label="To"
            value={untilDate}
            onChange={(event) => updateParams({ until: event.target.value })}
          />
        </div>
      </div>

      {tab === "shops" ? (
        <ShopReportTab since={since ?? ""} until={until ?? ""} />
      ) : (
        <ItemReportTab since={since ?? ""} until={until ?? ""} />
      )}
    </div>
  );
}

function ShopReportTab({ since, until }: { since: string; until: string }) {
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<ReportFilterTab>("all");
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const deferredQ = useDeferredValue(q.trim());

  const {
    data,
    error,
    isLoading,
    isFetchingNextPage,
    hasNextPage,
    fetchNextPage,
    refetch,
  } = useAdminShopReport({ since, until, q: deferredQ, status });

  const items = data?.pages.flatMap((page) => page.items) ?? [];
  const total = data?.pages[0]?.total ?? 0;
  const totals = items.reduce(
    (acc, row) => ({
      orders: acc.orders + row.orders_count,
      gmv: acc.gmv + row.gmv_paise,
      revenue: acc.revenue + row.revenue_paise,
      activeItems: acc.activeItems + row.active_items,
      blockedItems: acc.blockedItems + row.blocked_items,
    }),
    { orders: 0, gmv: 0, revenue: 0, activeItems: 0, blockedItems: 0 },
  );

  const exportCsv = async () => {
    setExporting(true);
    setExportError(null);
    try {
      await downloadAdminCsv(
        "/api/v1/admin/reports/shops/export.csv",
        {
          since: since || undefined,
          until: until || undefined,
          q: deferredQ || undefined,
          status,
        },
        "mystore-shop-report.csv",
      );
    } catch (err) {
      setExportError(errorMessage(err));
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-64 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
          <TextInput
            placeholder="Search by shop name or slug"
            value={q}
            onChange={(event) => setQ(event.target.value)}
            className="pl-9"
            aria-label="Search shop report"
          />
        </div>
        <div className="w-44">
          <Select
            value={status}
            onChange={(event) => setStatus(event.target.value as ReportFilterTab)}
            aria-label="Filter shop report by status"
          >
            <option value="all">All shop statuses</option>
            <option value="active">Active</option>
            <option value="paused">Paused</option>
            <option value="suspended">Suspended</option>
          </Select>
        </div>
        <Button variant="secondary" loading={exporting} onClick={() => void exportCsv()}>
          <Download className="h-4 w-4" />
          Export CSV
        </Button>
        <Button variant="secondary" onClick={() => void refetch()}>
          <RefreshCw className="h-4 w-4" />
          Refresh
        </Button>
      </div>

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
          title="No shops in this report"
          body="Try a wider date range or clear the filters."
        />
      ) : (
        <>
          <div className="spatial-card overflow-x-auto rounded-2xl shadow-e3">
            <table className="w-full min-w-[1050px] border-collapse text-left text-[13px]">
              <caption className="sr-only">
                Shop activity from {formatShortDate(since)} to {formatShortDate(until)}
              </caption>
              <thead>
                <tr className="border-b border-border-subtle bg-surface-subtle text-[11px] uppercase tracking-wide text-ink-muted">
                  <th scope="col" className="px-4 py-2.5 font-medium">Shop</th>
                  <th scope="col" className="px-3 py-2.5 font-medium">Status</th>
                  <th scope="col" className="px-3 py-2.5 font-medium">Plan</th>
                  <th scope="col" className="px-3 py-2.5 text-right font-medium">Orders</th>
                  <th scope="col" className="px-3 py-2.5 text-right font-medium">GMV</th>
                  <th scope="col" className="px-3 py-2.5 text-right font-medium">Platform revenue</th>
                  <th scope="col" className="px-3 py-2.5 text-right font-medium">Active items</th>
                  <th scope="col" className="px-3 py-2.5 text-right font-medium">Blocked items</th>
                  <th scope="col" className="px-4 py-2.5 font-medium">Last order in range</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle">
                {items.map((row) => (
                  <ShopReportRow key={row.merchant_id} row={row} />
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t border-border-subtle bg-surface-subtle font-medium">
                  <td className="px-4 py-2.5" colSpan={3}>
                    Totals for loaded rows
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{totals.orders}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{formatPaise(totals.gmv)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">
                    {formatPaise(totals.revenue)}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{totals.activeItems}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{totals.blockedItems}</td>
                  <td className="px-4 py-2.5" />
                </tr>
              </tfoot>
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

function ShopReportRow({ row }: { row: AdminShopReportRow }) {
  return (
    <tr>
      <td className="max-w-[260px] px-4 py-2.5">
        <Link
          to={`/admin/merchants/${row.merchant_id}`}
          className="block truncate font-medium text-brand-700 hover:underline"
        >
          {row.display_name}
        </Link>
        <span className="block truncate text-[11px] text-ink-muted">/{row.slug}</span>
      </td>
      <td className="px-3 py-2.5">
        <StatusBadge status={row.status} />
      </td>
      <td className="px-3 py-2.5">
        {row.plan_code ? (
          <StatusBadge
            status={row.plan_code}
            tone="brand"
            label={PLAN_LABELS[row.plan_code] ?? row.plan_code}
          />
        ) : (
          <span className="text-ink-muted"> - </span>
        )}
      </td>
      <td className="px-3 py-2.5 text-right tabular-nums">{row.orders_count}</td>
      <td className="px-3 py-2.5 text-right tabular-nums">{formatPaise(row.gmv_paise)}</td>
      <td className="px-3 py-2.5 text-right tabular-nums">{formatPaise(row.revenue_paise)}</td>
      <td className="px-3 py-2.5 text-right tabular-nums">{row.active_items}</td>
      <td className="px-3 py-2.5 text-right tabular-nums">
        {row.blocked_items > 0 ? (
          <span className="font-semibold text-danger-700">{row.blocked_items}</span>
        ) : (
          0
        )}
      </td>
      <td className="whitespace-nowrap px-4 py-2.5 text-ink-secondary">
        {row.last_order_at ? timeAgo(row.last_order_at) : " - "}
      </td>
    </tr>
  );
}

function ItemReportTab({ since, until }: { since: string; until: string }) {
  const [q, setQ] = useState("");
  const [blockStatus, setBlockStatus] = useState<BlockFilter>("all");
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const deferredQ = useDeferredValue(q.trim());

  const {
    data,
    error,
    isLoading,
    isFetchingNextPage,
    hasNextPage,
    fetchNextPage,
    refetch,
  } = useAdminItemReport({
    since,
    until,
    q: deferredQ,
    merchantId: "",
    blockStatus,
  });

  const items = data?.pages.flatMap((page) => page.items) ?? [];
  const total = data?.pages[0]?.total ?? 0;
  const totals = items.reduce(
    (acc, row) => ({
      orders: acc.orders + row.orders_count,
      units: acc.units + row.units_sold,
      sales: acc.sales + row.sales_paise,
    }),
    { orders: 0, units: 0, sales: 0 },
  );

  const exportCsv = async () => {
    setExporting(true);
    setExportError(null);
    try {
      await downloadAdminCsv(
        "/api/v1/admin/reports/items/export.csv",
        {
          since: since || undefined,
          until: until || undefined,
          q: deferredQ || undefined,
          block_status: blockStatus,
        },
        "mystore-item-report.csv",
      );
    } catch (err) {
      setExportError(errorMessage(err));
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-64 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
          <TextInput
            placeholder="Search by item or shop name"
            value={q}
            onChange={(event) => setQ(event.target.value)}
            className="pl-9"
            aria-label="Search item report"
          />
        </div>
        <div className="w-44">
          <Select
            value={blockStatus}
            onChange={(event) => setBlockStatus(event.target.value as BlockFilter)}
            aria-label="Filter item report by block status"
          >
            <option value="all">All items</option>
            <option value="blocked">Blocked only</option>
            <option value="clear">Not blocked</option>
          </Select>
        </div>
        <Button variant="secondary" loading={exporting} onClick={() => void exportCsv()}>
          <Download className="h-4 w-4" />
          Export CSV
        </Button>
        <Button variant="secondary" onClick={() => void refetch()}>
          <RefreshCw className="h-4 w-4" />
          Refresh
        </Button>
      </div>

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
          title="No items in this report"
          body="Try a wider date range or clear the filters."
        />
      ) : (
        <>
          <div className="spatial-card overflow-x-auto rounded-2xl shadow-e3">
            <table className="w-full min-w-[1000px] border-collapse text-left text-[13px]">
              <caption className="sr-only">
                Item activity from {formatShortDate(since)} to {formatShortDate(until)}
              </caption>
              <thead>
                <tr className="border-b border-border-subtle bg-surface-subtle text-[11px] uppercase tracking-wide text-ink-muted">
                  <th scope="col" className="px-4 py-2.5 font-medium">Item</th>
                  <th scope="col" className="px-3 py-2.5 font-medium">Shop</th>
                  <th scope="col" className="px-3 py-2.5 font-medium">Category</th>
                  <th scope="col" className="px-3 py-2.5 font-medium">Visibility</th>
                  <th scope="col" className="px-3 py-2.5 font-medium">Moderation</th>
                  <th scope="col" className="px-3 py-2.5 text-right font-medium">Orders</th>
                  <th scope="col" className="px-3 py-2.5 text-right font-medium">Units sold</th>
                  <th scope="col" className="px-3 py-2.5 text-right font-medium">Item sales</th>
                  <th scope="col" className="px-4 py-2.5 font-medium">Last sold</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle">
                {items.map((row) => (
                  <ItemReportRow key={row.item_id} row={row} />
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t border-border-subtle bg-surface-subtle font-medium">
                  <td className="px-4 py-2.5" colSpan={5}>
                    Totals for loaded rows
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{totals.orders}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{totals.units}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">
                    {formatPaise(totals.sales)}
                  </td>
                  <td className="px-4 py-2.5" />
                </tr>
              </tfoot>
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

function ItemReportRow({ row }: { row: AdminItemReportRow }) {
  return (
    <tr>
      <td className="max-w-[260px] px-4 py-2.5">
        <span className="block truncate font-medium text-ink-primary">{row.item_name}</span>
        <span className="block truncate text-[11px] text-ink-muted">{row.item_id}</span>
      </td>
      <td className="max-w-[180px] px-3 py-2.5">
        <Link
          to={`/admin/merchants/${row.merchant_id}`}
          className="block truncate text-brand-700 hover:underline"
        >
          {row.merchant_name}
        </Link>
      </td>
      <td className="px-3 py-2.5 text-ink-secondary">{row.category_name ?? " - "}</td>
      <td className="px-3 py-2.5">
        <StatusBadge status={row.visibility} />
      </td>
      <td className="px-3 py-2.5">
        {row.is_blocked ? (
          <StatusBadge
            status="blocked"
            tone="danger"
            label={ITEM_BLOCK_REASON_LABELS[row.block_reason_code ?? ""] ?? "Blocked"}
          />
        ) : (
          <StatusBadge status="clear" tone="positive" label="Clear" />
        )}
      </td>
      <td className="px-3 py-2.5 text-right tabular-nums">{row.orders_count}</td>
      <td className="px-3 py-2.5 text-right tabular-nums">{row.units_sold}</td>
      <td className="px-3 py-2.5 text-right tabular-nums">{formatPaise(row.sales_paise)}</td>
      <td className="whitespace-nowrap px-4 py-2.5 text-ink-secondary">
        {row.last_sold_at ? timeAgo(row.last_sold_at) : " - "}
      </td>
    </tr>
  );
}
