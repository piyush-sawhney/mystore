import { Link, useParams, useSearchParams } from "react-router-dom";

import { Segmented } from "../../components/ui/Field";
import { PageHeader } from "../../components/ui/PageHeader";
import { StatusBadge } from "../../components/ui/StatusBadge";
import { formatPaise } from "../../lib/money";
import { formatDate, formatDateTime, timeAgo, titleCase } from "../../lib/utils";
import {
  AdminCard,
  AdminError,
  AdminSpinner,
  CopyValue,
  InfoRow,
  JsonBlock,
  ProgressMeter,
  formatBytes,
} from "./adminUi";
import { AuditEntryCard } from "./AuditEntry";
import { MerchantBillingTab } from "./MerchantBillingTab";
import { MerchantPlanTab } from "./MerchantPlanTab";
import { useAdminMerchant } from "./queries";
import { EFFECTIVE_PLAN_LABELS, PLAN_LABELS } from "./types";

type Tab = "summary" | "plan" | "billing" | "usage" | "audit";

const TAB_OPTIONS: { value: Tab; label: string }[] = [
  { value: "summary", label: "Summary" },
  { value: "plan", label: "Plan & overrides" },
  { value: "billing", label: "Billing" },
  { value: "usage", label: "Usage" },
  { value: "audit", label: "Audit" },
];

const asText = (value: unknown): string =>
  value === null || value === undefined || value === "" ? " - " : String(value);

const asNumber = (value: unknown): number => {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
};

/** One shop: identity, subscription, effective limits, billing, overrides and history. */
export function AdminMerchantDetailPage() {
  const { merchantId } = useParams<{ merchantId: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const { data, error, isLoading, refetch } = useAdminMerchant(merchantId);

  const rawTab = searchParams.get("tab");
  const tab: Tab = TAB_OPTIONS.some((option) => option.value === rawTab)
    ? (rawTab as Tab)
    : "summary";
  const setTab = (next: Tab) => {
    const params = new URLSearchParams(searchParams);
    if (next === "summary") params.delete("tab");
    else params.set("tab", next);
    setSearchParams(params, { replace: true });
  };

  if (isLoading) return <AdminSpinner />;
  if (error || !data) return <AdminError error={error} onRetry={() => void refetch()} />;

  const {
    merchant,
    subscription,
    usage,
    audit,
    usage_aggregates,
    entitlements,
  } = data;
  const planLimits = (subscription?.plan_limits ?? {}) as Record<string, unknown>;
  const effectivePlan = entitlements?.effective_plan ?? null;
  const compActive =
    subscription?.comp_until &&
    new Date(String(subscription.comp_until)).getTime() > Date.now();
  const latestStatusAction = (audit ?? []).find(
    (entry) => entry.action === "set_merchant_status",
  );
  const suspensionReason =
    merchant.status === "suspended" &&
    latestStatusAction?.details?.status === "suspended" &&
    typeof latestStatusAction.details.reason === "string"
      ? latestStatusAction.details.reason
      : null;

  const orderCap =
    entitlements?.limits?.max_quarterly_accepted_orders === null ||
    entitlements?.limits?.max_quarterly_accepted_orders === undefined
      ? null
      : Number(entitlements.limits.max_quarterly_accepted_orders);

  return (
    <div className="space-y-3">
      <PageHeader
        title={merchant.display_name}
        subtitle={`/${merchant.slug} · ${merchant.id}`}
        back
        backTo="/admin/merchants"
        actions={
          <div className="flex items-center gap-2">
            <Link
              to={`/admin/items?merchant_id=${merchant.id}`}
              className="spatial-key spatial-key-secondary inline-flex min-h-11 items-center rounded-xl border border-border-strong bg-surface px-3 text-[13px] font-medium hover:bg-surface-subtle"
            >
              Items / moderation
            </Link>
            <CopyValue value={merchant.id} label="Copy merchant id" />
          </div>
        }
      />

      {merchant.status === "suspended" ? (
        <p
          role="status"
          className="spatial-banner rounded-xl border border-danger-200 bg-danger-50 px-3 py-2 text-[13px] text-danger-700"
        >
          Shop suspended{suspensionReason ? `: ${suspensionReason}` : ""}. The
          workspace and public shop are unavailable until reactivated.
        </p>
      ) : null}

      {/* Operator strip: what is going on with this shop right now. */}
      <div className="flex flex-wrap items-center gap-1.5">
        <StatusBadge status={merchant.status} />
        {subscription?.status ? (
          <StatusBadge status={String(subscription.status)} />
        ) : null}
        {effectivePlan ? (
          <StatusBadge
            status={effectivePlan}
            tone="brand"
            label={`Effective: ${EFFECTIVE_PLAN_LABELS[effectivePlan] ?? titleCase(effectivePlan)}`}
          />
        ) : null}
        {entitlements ? (
          <StatusBadge
            status={entitlements.in_grace_period ? "grace_period" : "active"}
            tone={entitlements.in_grace_period ? "danger" : "neutral"}
            label={
              entitlements.in_grace_period
                ? `In grace period · ${entitlements.days_remaining}d left`
                : `${entitlements.days_remaining}d remaining`
            }
          />
        ) : null}
        {compActive ? (
          <StatusBadge
            status="comp"
            tone="brand"
            label={`Comp until ${formatDate(String(subscription?.comp_until))}`}
          />
        ) : null}
        {data.usage_aggregates.invoices_paid_count > 0 ? (
          <StatusBadge
            status="paid"
            tone="positive"
            label={`Paid ${formatPaise(data.usage_aggregates.invoices_paid_paise)}`}
          />
        ) : null}
      </div>

      <div className="max-w-2xl">
        <Segmented options={TAB_OPTIONS} value={tab} onChange={setTab} />
      </div>

      {tab === "summary" ? (
        <div className="space-y-3">
          {entitlements ? (
            <AdminCard
              title="Effective limits vs usage"
              hint="what the shop is actually getting right now"
            >
              <div className="grid gap-3 md:grid-cols-3">
                <ProgressMeter
                  label="Team seats"
                  used={usage_aggregates.seats_active}
                  max={entitlements.max_active_seats}
                  usedLabel={`${usage_aggregates.seats_active} used`}
                  maxLabel={`${entitlements.max_active_seats} allowed`}
                />
                <ProgressMeter
                  label="Media storage"
                  used={usage_aggregates.storage_bytes_used}
                  max={entitlements.max_storage_bytes}
                  usedLabel={formatBytes(usage_aggregates.storage_bytes_used)}
                  maxLabel={formatBytes(entitlements.max_storage_bytes)}
                />
                <ProgressMeter
                  label="Accepted orders this quarter"
                  used={usage_aggregates.quarterly_accepted_orders}
                  max={orderCap}
                  usedLabel={`${usage_aggregates.quarterly_accepted_orders} used`}
                  maxLabel={orderCap === null ? "unlimited" : `${orderCap} allowed`}
                />
              </div>
              <div className="mt-3 grid grid-cols-2 gap-x-4 sm:grid-cols-4">
                <InfoRow label="Effective plan" value={EFFECTIVE_PLAN_LABELS[effectivePlan ?? ""] ?? titleCase(effectivePlan)} />
                <InfoRow label="Days remaining" value={entitlements.days_remaining} />
                <InfoRow
                  label="In grace period"
                  value={entitlements.in_grace_period ? "Yes" : "No"}
                />
                <InfoRow
                  label="Plan price"
                  value={formatPaise(entitlements.plan_price_paise)}
                />
              </div>
            </AdminCard>
          ) : null}

          <div className="grid gap-3 lg:grid-cols-2">
            <AdminCard title="Shop">
              <InfoRow label="Status" value={<StatusBadge status={merchant.status} />} />
              <InfoRow label="Currency" value={merchant.currency} />
              <InfoRow label="Timezone" value={merchant.timezone} />
              <InfoRow
                label="Merchant id"
                value={<code className="text-[11px]">{merchant.id}</code>}
              />
              <InfoRow label="Joined" value={formatDateTime(merchant.created_at)} />
              <InfoRow label="Updated" value={formatDateTime(merchant.updated_at)} />
            </AdminCard>

            <AdminCard title="Subscription">
              {subscription ? (
                <>
                  <InfoRow
                    label="Plan"
                    value={
                      PLAN_LABELS[String(subscription.plan_code)] ??
                      titleCase(asText(subscription.plan_code))
                    }
                  />
                  <InfoRow
                    label="Interval"
                    value={titleCase(asText(subscription.billing_interval))}
                  />
                  <InfoRow
                    label="Status"
                    value={<StatusBadge status={String(subscription.status ?? "unknown")} />}
                  />
                  <InfoRow
                    label="Trial ends"
                    value={formatDate(subscription.trial_ends_at as string) || " - "}
                  />
                  <InfoRow
                    label="Period end"
                    value={formatDate(subscription.current_period_end as string) || " - "}
                  />
                  <InfoRow
                    label="Comp plan"
                    value={
                      PLAN_LABELS[String(subscription.comp_plan_code ?? "")] ??
                      titleCase(asText(subscription.comp_plan_code))
                    }
                  />
                  <InfoRow
                    label="Comp until"
                    value={formatDate(subscription.comp_until as string) || " - "}
                  />
                  <InfoRow
                    label="Extra seats"
                    value={asNumber(subscription.extra_staff_seats)}
                  />
                  <InfoRow
                    label="Storage packs"
                    value={asNumber(subscription.extra_storage_packs)}
                  />
                  <InfoRow
                    label="Order cap / quarter"
                    value={asText(planLimits.max_quarterly_accepted_orders)}
                  />
                  {subscription.override_notes ? (
                    <InfoRow label="Override notes" value={String(subscription.override_notes)} />
                  ) : null}
                  <div className="pt-2">
                    <JsonBlock summary="All subscription columns" value={subscription} />
                  </div>
                </>
              ) : (
                <p className="text-[13px] text-ink-muted">
                  No subscription row for this shop.
                </p>
              )}
            </AdminCard>
          </div>

          <UsageCard usage={usage} aggregates={usage_aggregates} />
        </div>
      ) : null}

      {tab === "plan" && merchantId ? (
        <MerchantPlanTab merchantId={merchantId} detail={data} />
      ) : null}

      {tab === "billing" && merchantId ? (
        <MerchantBillingTab merchantId={merchantId} detail={data} />
      ) : null}

      {tab === "usage" ? (
        <div className="space-y-3">
          <UsageCard usage={usage} aggregates={usage_aggregates} detailed />
          <AdminCard title="Current subscription row" hint="raw">
            <JsonBlock summary="All subscription columns" value={subscription} />
          </AdminCard>
        </div>
      ) : null}

      {tab === "audit" ? (
        <AdminCard
          title="Recent admin actions"
          hint={`${audit.length} latest`}
          action={
            <Link
              to={`/admin/audit?merchant_id=${merchant.id}`}
              className="text-[12px] font-medium text-brand-700 underline-offset-2 hover:underline"
            >
              Open the full audit log
            </Link>
          }
        >
          {audit.length === 0 ? (
            <p className="text-[13px] text-ink-muted">
              Nothing has been changed by an admin yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {audit.map((entry) => (
                <AuditEntryCard key={entry.id} entry={entry} showMerchant={false} />
              ))}
            </ul>
          )}
        </AdminCard>
      ) : null}
    </div>
  );
}

function UsageCard({
  usage,
  aggregates,
  detailed = false,
}: {
  usage: Record<string, unknown> | null;
  aggregates: {
    seats_active: number;
    storage_bytes_used: number;
    quarterly_accepted_orders: number;
    orders_accepted_30d: number;
    invoices_paid_count: number;
    invoices_paid_paise: number;
  };
  detailed?: boolean;
}) {
  const updatedAt = usage?.updated_at as string | undefined;
  const stale =
    updatedAt !== undefined &&
    Date.now() - new Date(updatedAt).getTime() > 60 * 60 * 1000;
  return (
    <AdminCard
      title="Usage"
      hint={updatedAt ? `snapshot ${timeAgo(updatedAt)}` : "no snapshot"}
    >
      {stale ? (
        <p
          role="alert"
          className="spatial-banner mb-2 rounded-xl border border-attention-200 bg-attention-50 px-3 py-2 text-[12px] text-attention-700"
        >
          The worker&apos;s usage snapshot is more than an hour old. Numbers may be
          behind.
        </p>
      ) : null}
      {usage ? (
        <div className="grid grid-cols-2 gap-x-4 sm:grid-cols-3">
          <InfoRow label="Orders (total)" value={asNumber(usage.orders_accepted_total)} />
          <InfoRow label="Orders (30d)" value={asNumber(usage.orders_accepted_30d)} />
          <InfoRow label="GMV (total)" value={formatPaise(asNumber(usage.gmv_paise_total))} />
          <InfoRow label="Active items" value={asNumber(usage.active_items)} />
          <InfoRow
            label="Manual orders this month"
            value={asNumber(usage.manual_orders_this_month)}
          />
          <InfoRow
            label="Credit debits this month"
            value={asNumber(usage.khata_debits_this_month)}
          />
          <InfoRow label="Last order" value={timeAgo(usage.last_order_at as string) || " - "} />
          <InfoRow
            label="Snapshot updated"
            value={updatedAt ? formatDateTime(updatedAt) : " - "}
          />
        </div>
      ) : (
        <p className="text-[13px] text-ink-muted">No usage snapshot yet.</p>
      )}
      <div className="mt-3 grid grid-cols-2 gap-x-4 sm:grid-cols-3">
        <InfoRow label="Orders accepted (30d, live)" value={aggregates.orders_accepted_30d} />
        <InfoRow
          label="Accepted this quarter"
          value={aggregates.quarterly_accepted_orders}
        />
        <InfoRow
          label="Storage used"
          value={formatBytes(aggregates.storage_bytes_used)}
        />
        <InfoRow label="Active seats" value={aggregates.seats_active} />
        <InfoRow label="Paid invoices" value={aggregates.invoices_paid_count} />
        <InfoRow
          label="Paid total"
          value={formatPaise(aggregates.invoices_paid_paise)}
        />
      </div>
      {detailed ? (
        <div className="mt-3">
          <JsonBlock summary="All usage snapshot columns" value={usage} />
        </div>
      ) : null}
    </AdminCard>
  );
}
