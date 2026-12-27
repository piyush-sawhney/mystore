import { ChevronRight, RefreshCw, ShieldAlert } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";

import { Button } from "../../components/ui/Button";
import { Segmented } from "../../components/ui/Field";
import { PageHeader } from "../../components/ui/PageHeader";
import { formatPaise } from "../../lib/money";
import { timeAgo } from "../../lib/utils";
import {
  AdminCard,
  AdminError,
  AdminSkeleton,
  MetricTile,
  percentChange,
} from "./adminUi";
import { Sparkline } from "./Sparkline";
import {
  useAdminDailySeries,
  useAdminOverview,
  useAdminPlatformStats,
  useAdminSecurityOverview,
} from "./queries";

type RangeDays = 7 | 30 | 90;

const RANGE_OPTIONS: { value: `${RangeDays}`; label: string }[] = [
  { value: "7", label: "7 days" },
  { value: "30", label: "30 days" },
  { value: "90", label: "90 days" },
];

function TrendBlock({
  label,
  values,
  total,
  delta,
  tone,
  mode = "line",
}: {
  label: string;
  values: number[];
  total: string;
  delta: number | null;
  tone: "brand" | "positive" | "attention";
  mode?: "line" | "bars";
}) {
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-[12px] text-ink-secondary">{label}</p>
        <p className="text-[13px] font-semibold tabular-nums">
          {total}
          {delta !== null ? (
            <span
              className={
                delta >= 0
                  ? "ml-1.5 text-[11px] font-medium text-positive-700"
                  : "ml-1.5 text-[11px] font-medium text-danger-700"
              }
            >
              {delta >= 0 ? "+" : ""}
              {delta}%
            </span>
          ) : null}
        </p>
      </div>
      <Sparkline values={values} tone={tone} mode={mode} ariaLabel={label} />
    </div>
  );
}

function AttentionRow({
  label,
  count,
  to,
  tone = "attention",
}: {
  label: string;
  count: number;
  to?: string;
  tone?: "attention" | "danger" | "neutral";
}) {
  const toneClass =
    count === 0
      ? "text-ink-muted"
      : tone === "danger"
        ? "text-danger-700"
        : tone === "attention"
          ? "text-attention-700"
          : "text-ink-primary";
  const content = (
    <>
      <span className="text-ink-secondary">{label}</span>
      <span className={`flex items-center gap-1 font-semibold tabular-nums ${toneClass}`}>
        {count}
        {to ? <ChevronRight className="h-4 w-4 text-ink-muted" /> : null}
      </span>
    </>
  );
  if (!to) {
    return (
      <div className="flex min-h-11 items-center justify-between gap-2 py-1.5 text-[13px]">
        {content}
      </div>
    );
  }
  return (
    <Link
      to={to}
      className="flex min-h-11 items-center justify-between gap-2 py-1.5 text-[13px] hover:text-brand-700"
    >
      {content}
    </Link>
  );
}

function PlanMixBar({
  trial,
  micro,
  quarterly,
  yearly,
}: {
  trial: number;
  micro: number;
  quarterly: number;
  yearly: number;
}) {
  const total = trial + micro + quarterly + yearly;
  if (total === 0) return null;
  const segments = [
    { label: "Trial", value: trial, className: "bg-brand-200" },
    { label: "Free", value: micro, className: "bg-border-strong" },
    { label: "Quarterly", value: quarterly, className: "bg-brand-600" },
    { label: "Yearly", value: yearly, className: "bg-positive-600" },
  ];
  return (
    <div className="mt-1">
      <div
        className="flex h-2.5 w-full overflow-hidden rounded-full bg-surface-hover"
        role="img"
        aria-label={segments
          .map((segment) => `${segment.label} ${segment.value}`)
          .join(", ")}
      >
        {segments.map((segment) =>
          segment.value > 0 ? (
            <div
              key={segment.label}
              className={segment.className}
              style={{ width: `${(segment.value * 100) / total}%` }}
              title={`${segment.label}: ${segment.value}`}
            />
          ) : null,
        )}
      </div>
      <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-ink-muted">
        {segments.map((segment) => (
          <span key={segment.label} className="inline-flex items-center gap-1">
            <span className={`h-2 w-2 rounded-full ${segment.className}`} />
            {segment.label} {segment.value}
          </span>
        ))}
      </div>
    </div>
  );
}

/** Platform KPIs, plan mix, money, activation and security for the founder. */
export function AdminOverviewPage() {
  const [rangeDays, setRangeDays] = useState<RangeDays>(30);
  const growth = useAdminOverview();
  const stats = useAdminPlatformStats();
  const series = useAdminDailySeries(rangeDays * 2);
  const security = useAdminSecurityOverview();

  const points = series.data ?? [];
  const last = points.slice(-rangeDays);
  const prior = points.slice(0, Math.max(0, points.length - rangeDays));
  const sumKey = (
    rows: typeof points,
    key: "new_shops" | "revenue_paise" | "orders",
  ) => rows.reduce((total, point) => total + point[key], 0);

  const lastShops = sumKey(last, "new_shops");
  const priorShops = sumKey(prior, "new_shops");
  const lastRevenue = sumKey(last, "revenue_paise");
  const priorRevenue = sumKey(prior, "revenue_paise");
  const lastOrders = sumKey(last, "orders");
  const priorOrders = sumKey(prior, "orders");
  const rangeLabel = `vs prior ${rangeDays}d`;

  const arpu =
    stats.data && stats.data.paying_shops > 0
      ? Math.round(stats.data.mrr_paise / stats.data.paying_shops)
      : 0;

  const lastUpdated = stats.dataUpdatedAt ? new Date(stats.dataUpdatedAt) : null;

  const refreshAll = () => {
    void stats.refetch();
    void series.refetch();
    void growth.refetch();
    void security.refetch();
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Overview"
        subtitle={
          lastUpdated
            ? `Platform health · updated ${timeAgo(lastUpdated.toISOString())}`
            : "Platform health"
        }
        actions={
          <div className="flex items-center gap-2">
            <div className="w-52">
              <Segmented
                options={RANGE_OPTIONS}
                value={`${rangeDays}`}
                onChange={(value) => setRangeDays(Number(value) as RangeDays)}
              />
            </div>
            <Button variant="secondary" onClick={refreshAll}>
              <RefreshCw className="h-4 w-4" />
              Refresh
            </Button>
          </div>
        }
      />

      {stats.isLoading ? (
        <div className="grid gap-3 lg:grid-cols-2">
          <AdminSkeleton className="h-44" />
          <AdminSkeleton className="h-44" />
          <AdminSkeleton className="h-44" />
          <AdminSkeleton className="h-44" />
        </div>
      ) : stats.error ? (
        <AdminError error={stats.error} onRetry={() => void stats.refetch()} />
      ) : stats.data ? (
        <>
          <div className="grid gap-3 lg:grid-cols-2">
            <AdminCard title="Shops" hint={`${stats.data.shops_total} total`}>
              <div className="grid grid-cols-2 gap-3">
                <MetricTile
                  label="Active shops"
                  value={stats.data.shops_active}
                  hint={`${stats.data.shops_new_30d} new in 30 days`}
                />
                <MetricTile
                  label={`New shops (${rangeDays}d)`}
                  value={lastShops}
                  delta={percentChange(lastShops, priorShops)}
                  deltaLabel={rangeLabel}
                />
                <MetricTile
                  label="Suspended"
                  value={stats.data.shops_suspended}
                  hint="Tap to review them"
                  to="/admin/merchants?attention=suspended"
                />
                <MetricTile
                  label="Active shops (30 days)"
                  value={stats.data.active_shops_30d}
                  hint={`${stats.data.active_shops_7d} in the last 7 days`}
                />
              </div>
            </AdminCard>

            <AdminCard title="Plans" hint="plan mix by subscription">
              <div className="grid grid-cols-2 gap-3">
                <MetricTile
                  label="On trial plan"
                  value={stats.data.trial_shops}
                  hint={`${stats.data.trialing_shops} currently trialing`}
                  to="/admin/merchants?plan_code=trial_90_plus_90"
                />
                <MetricTile
                  label="Free plan"
                  value={stats.data.micro_shops}
                  hint="Micro Free"
                  to="/admin/merchants?plan_code=micro_free"
                />
                <MetricTile
                  label="Paid · quarterly"
                  value={stats.data.base_qtr_shops}
                  hint="Base plan"
                  to="/admin/merchants?plan_code=base_qtr_v1"
                />
                <MetricTile
                  label="Paid · yearly"
                  value={stats.data.base_yr_shops}
                  hint="Base plan"
                  to="/admin/merchants?plan_code=base_yr_v1"
                />
              </div>
              <div className="mt-3 flex flex-wrap gap-2 text-[11px] text-ink-muted">
                <Link
                  to="/admin/merchants?attention=paying"
                  className="underline-offset-2 hover:underline"
                >
                  {stats.data.paying_shops} paying &amp; active
                </Link>
                <span>·</span>
                <Link
                  to="/admin/merchants?attention=comped"
                  className="underline-offset-2 hover:underline"
                >
                  {stats.data.comped_shops} comped
                </Link>
                <span>·</span>
                <Link
                  to="/admin/merchants?attention=overridden"
                  className="underline-offset-2 hover:underline"
                >
                  {stats.data.overridden_shops} with overrides
                </Link>
              </div>
              <PlanMixBar
                trial={stats.data.trial_shops}
                micro={stats.data.micro_shops}
                quarterly={stats.data.base_qtr_shops}
                yearly={stats.data.base_yr_shops}
              />
            </AdminCard>

            <AdminCard
              title="Needs attention"
              hint="tap a row to open the shops"
            >
              <div className="divide-y divide-border-subtle">
                <AttentionRow
                  label="Trials ending in 24 hours"
                  count={stats.data.trials_ending_24h}
                  to="/admin/merchants?attention=trial_ending"
                  tone="danger"
                />
                <AttentionRow
                  label="Trials ending this week"
                  count={stats.data.trials_ending_7d}
                  to="/admin/merchants?attention=trial_ending"
                />
                <AttentionRow
                  label="Payment failed (grace period)"
                  count={stats.data.grace_period_shops}
                  to="/admin/merchants?attention=grace"
                  tone="danger"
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
                <AttentionRow
                  label="Suspended shops"
                  count={stats.data.shops_suspended}
                  to="/admin/merchants?attention=suspended"
                />
                <AttentionRow
                  label="Usage snapshots stale (1h+)"
                  count={stats.data.stale_snapshot_shops}
                  tone="danger"
                />
              </div>
            </AdminCard>

            <AdminCard title="Money" hint="platform billing">
              <div className="grid grid-cols-2 gap-3">
                <MetricTile
                  label="MRR"
                  value={formatPaise(stats.data.mrr_paise)}
                  hint="run-rate per month"
                />
                <MetricTile
                  label="ARR"
                  value={formatPaise(stats.data.arr_paise)}
                  hint="run-rate per year"
                />
                <MetricTile
                  label={`Collected (${rangeDays}d)`}
                  value={formatPaise(lastRevenue)}
                  delta={percentChange(lastRevenue, priorRevenue)}
                  deltaLabel={rangeLabel}
                />
                <MetricTile
                  label="Collected (all time)"
                  value={formatPaise(stats.data.revenue_total_paise)}
                />
                <MetricTile
                  label="This month"
                  value={formatPaise(stats.data.revenue_this_month_paise)}
                  hint="paid invoices, calendar month"
                />
                <MetricTile
                  label="ARPU"
                  value={formatPaise(arpu)}
                  hint="MRR / paying shops"
                />
              </div>
              <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-ink-muted">
                <span>
                  30d manual {formatPaise(stats.data.manual_revenue_30d_paise)}
                </span>
                <span>
                  30d online {formatPaise(stats.data.online_revenue_30d_paise)}
                </span>
                {stats.data.refunded_amount_paise > 0 ? (
                  <span className="text-danger-700">
                    refunded {formatPaise(stats.data.refunded_amount_paise)}
                  </span>
                ) : null}
              </div>
              <p className="mt-2 text-[11px] text-ink-muted">
                Collected money comes from paid platform invoices. GMV and
                orders come from the worker&apos;s usage snapshots (every 15
                minutes).
              </p>
            </AdminCard>
          </div>

          <AdminCard
            title={`Last ${rangeDays} days`}
            hint="daily trend vs the previous period"
          >
            {series.isLoading ? (
              <AdminSkeleton className="h-24" />
            ) : series.error ? (
              <AdminError error={series.error} onRetry={() => void series.refetch()} />
            ) : series.data ? (
              <div className="grid gap-4 md:grid-cols-3">
                <TrendBlock
                  label="New shops"
                  values={last.map((point) => point.new_shops)}
                  total={String(lastShops)}
                  delta={percentChange(lastShops, priorShops)}
                  tone="brand"
                  mode="bars"
                />
                <TrendBlock
                  label="Money collected"
                  values={last.map((point) => point.revenue_paise)}
                  total={formatPaise(lastRevenue)}
                  delta={percentChange(lastRevenue, priorRevenue)}
                  tone="positive"
                  mode="bars"
                />
                <TrendBlock
                  label="Orders accepted"
                  values={last.map((point) => point.orders)}
                  total={String(lastOrders)}
                  delta={percentChange(lastOrders, priorOrders)}
                  tone="attention"
                />
              </div>
            ) : null}
          </AdminCard>
        </>
      ) : null}

      <div className="grid gap-3 lg:grid-cols-2">
        <AdminCard title="Activation" hint="last 90 days">
          {growth.isLoading ? (
            <AdminSkeleton className="h-24" />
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

        <AdminCard
          title="Security"
          hint="last 24 hours"
          action={
            <Link
              to="/admin/security"
              className="text-[12px] font-medium text-brand-700 underline-offset-2 hover:underline"
            >
              Open Security
            </Link>
          }
        >
          {security.isLoading ? (
            <AdminSkeleton className="h-24" />
          ) : security.error ? (
            <AdminError
              error={security.error}
              onRetry={() => void security.refetch()}
            />
          ) : security.data ? (
            <>
              {security.data.burst_warning ? (
                <p
                  role="alert"
                  className="spatial-banner mb-3 flex items-start gap-2 rounded-xl border border-danger-200 bg-danger-50 px-3 py-2 text-[13px] text-danger-700"
                >
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>
                    {security.data.failed_logins_last_hour} failed sign-ins in the
                    last hour. Review recent auth events.
                  </span>
                </p>
              ) : null}
              <div className="grid grid-cols-2 gap-3">
                <MetricTile
                  label="Admin accounts"
                  value={security.data.admins.length}
                  hint={`${security.data.admins.filter((admin) => admin.mfa_enabled).length} with two-factor`}
                />
                <MetricTile
                  label="Failed sign-ins (24h)"
                  value={security.data.metrics.last_24h.login_failures}
                  hint={`${security.data.metrics.last_24h.logins} succeeded`}
                />
                <MetricTile
                  label="MFA failures (24h)"
                  value={security.data.metrics.last_24h.mfa_failures}
                  hint={`${security.data.metrics.last_24h.mfa_verifies} passed`}
                />
                <MetricTile
                  label="Rate-limited (24h)"
                  value={security.data.metrics.last_24h.rate_limited}
                  hint={`${security.data.metrics.last_24h.admin_access_denied} admin denials`}
                />
              </div>
            </>
          ) : null}
        </AdminCard>
      </div>
    </div>
  );
}
