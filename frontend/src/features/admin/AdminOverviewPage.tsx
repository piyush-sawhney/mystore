import { ChevronRight } from "lucide-react";
import { Link } from "react-router-dom";

import { PageHeader } from "../../components/ui/PageHeader";
import { formatPaise } from "../../lib/money";
import { AdminCard, AdminError, AdminSpinner, MetricTile } from "./adminUi";
import { Sparkline } from "./Sparkline";
import { useAdminDailySeries, useAdminOverview, useAdminPlatformStats } from "./queries";

function TrendBlock({
  label,
  values,
  total,
  delta,
  tone,
}: {
  label: string;
  values: number[];
  total: string;
  delta?: string;
  tone: "brand" | "positive" | "attention";
}) {
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-[12px] text-ink-secondary">{label}</p>
        <p className="text-[13px] font-semibold tabular-nums">
          {total}
          {delta ? <span className="ml-1.5 text-[11px] font-medium text-ink-muted">{delta}</span> : null}
        </p>
      </div>
      <Sparkline values={values} tone={tone} />
    </div>
  );
}

function deltaLabel(current: number, previous: number): string | undefined {
  if (previous <= 0) return undefined;
  const pct = Math.round(((current - previous) * 100) / previous);
  return `${pct >= 0 ? "+" : ""}${pct}% vs prior 30d`;
}

/** Platform KPIs, plan mix, money and activation for the founder. */
export function AdminOverviewPage() {
  const growth = useAdminOverview();
  const stats = useAdminPlatformStats();
  const series = useAdminDailySeries();
  const points = series.data ?? [];
  const last30 = points.slice(-30);
  const prior30 = points.slice(0, Math.max(0, points.length - 30));
  const sumKey = (rows: typeof points, key: "new_shops" | "revenue_paise" | "orders") =>
    rows.reduce((total, point) => total + point[key], 0);

  return (
    <div className="space-y-4">
      <PageHeader title="Overview" subtitle="How the platform is doing" />

      {stats.isLoading ? (
        <AdminSpinner />
      ) : stats.error ? (
        <AdminError error={stats.error} onRetry={() => void stats.refetch()} />
      ) : stats.data ? (
        <div className="grid gap-3 lg:grid-cols-2">
          <AdminCard title="Shops" hint={`${stats.data.shops_total} total`}>
            <div className="grid grid-cols-2 gap-3">
              <MetricTile label="Active shops" value={stats.data.shops_active} />
              <MetricTile
                label="Suspended"
                value={stats.data.shops_suspended}
                hint="Tap to review them"
                to="/admin/merchants?attention=suspended"
              />
              <MetricTile label="New shops (30 days)" value={stats.data.shops_new_30d} />
              <MetricTile label="Items in catalogues" value={stats.data.active_items} />
            </div>
          </AdminCard>

          <AdminCard title="Plans" hint="what shops are on">
            <div className="grid grid-cols-2 gap-3">
              <MetricTile label="On trial" value={stats.data.trial_shops} />
              <MetricTile label="Free plan" value={stats.data.micro_shops} />
              <MetricTile label="Paid · quarterly" value={stats.data.base_qtr_shops} />
              <MetricTile label="Paid · yearly" value={stats.data.base_yr_shops} />
            </div>
          </AdminCard>

          <AdminCard title="Needs attention" hint="tap a row to open the shops">
            <div className="divide-y divide-border-subtle">
              <AttentionRow
                label="Trials ending this week"
                count={stats.data.trials_ending_7d}
                to="/admin/merchants?attention=trial_ending"
              />
              <AttentionRow
                label="Payment failed (grace period)"
                count={stats.data.grace_period_shops}
                to="/admin/merchants?attention=grace"
              />
              <AttentionRow
                label="Suspended shops"
                count={stats.data.shops_suspended}
                to="/admin/merchants?attention=suspended"
              />
              <AttentionRow
                label="Paid plans ending in 7 days"
                count={stats.data.renewals_ending_7d}
                to="/admin/merchants?attention=renewing"
              />
              <AttentionRow
                label="Free shops near quarterly cap"
                count={stats.data.near_cap_shops}
                to="/admin/merchants?attention=near_cap"
              />
              <AttentionRow
                label="Dormant activated shops"
                count={stats.data.dormant_shops}
                to="/admin/merchants?attention=dormant"
              />
            </div>
          </AdminCard>

          <AdminCard title="Money" hint="all shops">
            <div className="grid grid-cols-2 gap-3">
              <MetricTile label="MRR (Base plans)" value={formatPaise(stats.data.mrr_paise)} hint="per month, run-rate" />
              <MetricTile label="Orders accepted" value={stats.data.orders_total} />
              <MetricTile
                label="Collected (30 days)"
                value={formatPaise(stats.data.revenue_30d_paise)}
              />
              <MetricTile
                label="Collected (all time)"
                value={formatPaise(stats.data.revenue_total_paise)}
              />
            </div>
            <p className="mt-2 text-[11px] text-ink-muted">
              Sales and orders come from the worker's usage snapshots (every 15
              minutes). Collected money comes from paid platform invoices.
            </p>
          </AdminCard>
        </div>
      ) : null}

      <AdminCard title="Last 30 days" hint="daily trend">
        {series.isLoading ? (
          <AdminSpinner />
        ) : series.error ? (
          <AdminError error={series.error} onRetry={() => void series.refetch()} />
        ) : series.data ? (
          <div className="grid gap-4 md:grid-cols-3">
            <TrendBlock
              label="New shops"
              values={last30.map((point) => point.new_shops)}
              total={String(sumKey(last30, "new_shops"))}
              delta={deltaLabel(sumKey(last30, "new_shops"), sumKey(prior30, "new_shops"))}
              tone="brand"
            />
            <TrendBlock
              label="Money collected"
              values={last30.map((point) => point.revenue_paise)}
              total={formatPaise(sumKey(last30, "revenue_paise"))}
              delta={deltaLabel(sumKey(last30, "revenue_paise"), sumKey(prior30, "revenue_paise"))}
              tone="positive"
            />
            <TrendBlock
              label="Orders accepted"
              values={last30.map((point) => point.orders)}
              total={String(sumKey(last30, "orders"))}
              delta={deltaLabel(sumKey(last30, "orders"), sumKey(prior30, "orders"))}
              tone="attention"
            />
          </div>
        ) : null}
      </AdminCard>

      <AdminCard title="Activation" hint="last 90 days">
        {growth.isLoading ? (
          <AdminSpinner />
        ) : growth.error ? (
          <AdminError error={growth.error} onRetry={() => void growth.refetch()} />
        ) : growth.data ? (
          <>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
              <MetricTile
                label="New shops"
                value={growth.data.cohort_size}
                hint={`${growth.data.window_days}-day group`}
              />
              <MetricTile
                label="Got going"
                value={growth.data.activated}
                hint="10+ orders in first quarter"
              />
              <MetricTile
                label="Share that got going"
                value={`${growth.data.activation_rate_pct}%`}
                hint="Of new shops"
              />
              <MetricTile
                label="Weekly habit"
                value={`${growth.data.weekly_active_habit_pct}%`}
                hint="Of active, 3+ orders/week"
              />
              <MetricTile
                label="Trial → paid"
                value={`${growth.data.paid_conversion_pct}%`}
                hint={`${growth.data.trial_converted} of ${growth.data.trial_finished} finished trials paid`}
              />
            </div>
            <ul className="mt-3 space-y-1 text-[12px] text-ink-muted">
              <li>
                <span className="font-medium text-ink-secondary">Got going:</span>{" "}
                {growth.data.definition.activated}.
              </li>
              <li>
                <span className="font-medium text-ink-secondary">Weekly habit:</span>{" "}
                {growth.data.definition.weekly_habit}.
              </li>
            </ul>
          </>
        ) : null}
      </AdminCard>

    </div>
  );
}

function AttentionRow({
  label,
  count,
  to,
}: {
  label: string;
  count: number;
  to: string;
}) {
  return (
    <Link
      to={to}
      className="flex min-h-11 items-center justify-between gap-2 py-1.5 text-[13px] hover:text-brand-700"
    >
      <span className="text-ink-secondary">{label}</span>
      <span className="flex items-center gap-1 font-semibold tabular-nums">
        {count}
        <ChevronRight className="h-4 w-4 text-ink-muted" />
      </span>
    </Link>
  );
}
