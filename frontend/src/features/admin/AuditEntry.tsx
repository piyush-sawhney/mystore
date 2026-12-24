import { Link } from "react-router-dom";

import { StatusBadge } from "../../components/ui/StatusBadge";
import { formatPaise } from "../../lib/money";
import { formatDate, formatDateTime, timeAgo, titleCase } from "../../lib/utils";
import { JsonBlock } from "./adminUi";
import { PLAN_LABELS, type AdminAuditEntry } from "./types";

const ACTION_LABELS: Record<string, string> = {
  update_entitlements: "Entitlements",
  manual_payment: "Manual payment",
  extend_subscription: "Extended",
  set_extra_seats: "Seats",
  set_storage_packs: "Storage",
  set_merchant_status: "Shop status",
};

const text = (value: unknown): string =>
  value === null || value === undefined ? "" : String(value);

/** One human-readable line per audit action, so the log reads like history. */
export function auditSummary(action: string, details: Record<string, unknown>): string {
  switch (action) {
    case "manual_payment": {
      const plan = PLAN_LABELS[text(details.plan_code)] ?? titleCase(text(details.plan_code));
      const utr = text(details.utr);
      return `${formatPaise(Number(details.amount_paise ?? 0))} · ${plan}${utr ? ` · UTR ${utr}` : ""}`;
    }
    case "extend_subscription": {
      const days = Number(details.days ?? 0);
      const end = text(details.current_period_end) || text(details.trial_ends_at);
      return `+${days} days${end ? ` · now ends ${formatDate(end)}` : ""}`;
    }
    case "set_extra_seats":
      return `Extra staff seats → ${Number(details.seats ?? 0)}`;
    case "set_storage_packs":
      return `Storage packs → ${Number(details.packs ?? 0)}`;
    case "set_merchant_status": {
      const reason = text(details.reason);
      const suspended = text(details.status) === "suspended";
      return `${suspended ? "Shop suspended" : "Shop reactivated"}${reason ? ` · ${reason}` : ""}`;
    }
    case "update_entitlements": {
      const parts: string[] = [];
      const compPlan = text(details.comp_plan_code);
      if (compPlan) parts.push(`comp plan ${PLAN_LABELS[compPlan] ?? compPlan}`);
      const compUntil = text(details.comp_until);
      if (compUntil) parts.push(`comp until ${formatDate(compUntil)}`);
      if (details.plan_limits) parts.push("plan limits changed");
      if (details.override_notes) parts.push("notes updated");
      return parts.join(" · ") || "Entitlements updated";
    }
    default:
      return titleCase(action);
  }
}

export function AuditEntryCard({
  entry,
  showMerchant = true,
}: {
  entry: AdminAuditEntry;
  showMerchant?: boolean;
}) {
  return (
    <li className="rounded-2xl border border-border-subtle bg-surface p-3 shadow-card">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <StatusBadge
          status={entry.action}
          tone="attention"
          label={ACTION_LABELS[entry.action] ?? titleCase(entry.action)}
        />
        <span className="text-[11px] text-ink-muted" title={formatDateTime(entry.created_at)}>
          {timeAgo(entry.created_at)}
        </span>
      </div>
      <p className="mt-1 text-[13px] text-ink-primary">
        {auditSummary(entry.action, entry.details ?? {})}
      </p>
      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-ink-muted">
        {showMerchant && entry.target_merchant_id ? (
          <Link
            to={`/admin/merchants/${entry.target_merchant_id}`}
            className="font-mono text-brand-700 underline-offset-2 hover:underline"
          >
            shop {entry.target_merchant_id.slice(0, 8)}…
          </Link>
        ) : null}
        <span className="truncate">
          actor{" "}
          {entry.actor_user_id ? `${entry.actor_user_id.slice(0, 8)}…` : "unknown"}
        </span>
      </div>
      <div className="mt-1">
        <JsonBlock summary="Raw details" value={entry.details} />
      </div>
    </li>
  );
}
