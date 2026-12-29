import { Link } from "react-router-dom";

import { StatusBadge } from "../../components/ui/StatusBadge";
import { formatPaise } from "../../lib/money";
import { formatDate, formatDateTime, timeAgo, titleCase } from "../../lib/utils";
import { JsonBlock } from "./adminUi";
import { PLAN_LABELS, type AdminAuditEntry } from "./types";

export const ACTION_LABELS: Record<string, string> = {
  update_entitlements: "Entitlements",
  manual_payment: "Manual payment",
  extend_subscription: "Extended",
  set_extra_seats: "Seats",
  set_storage_packs: "Storage",
  set_merchant_status: "Shop status",
  set_platform_control: "Platform control",
  block_item: "Item blocked",
  unblock_item: "Item unblocked",
  change_plan: "Plan changed",
  reset_overrides: "Overrides cleared",
  adjust_credit: "Credit adjusted",
  export_merchants: "Export shops",
  export_audit: "Export audit",
  export_report_shops: "Export shop report",
  export_report_items: "Export item report",
};

export const AUDIT_ACTION_OPTIONS = Object.entries(ACTION_LABELS);

const text = (value: unknown): string =>
  value === null || value === undefined ? "" : String(value);

function valueText(value: unknown): string {
  if (value === null || value === undefined || value === "") return " - ";
  if (typeof value === "object") return JSON.stringify(value);
  if (typeof value === "boolean") return value ? "true" : "false";
  return String(value);
}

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
    case "change_plan": {
      const before = (details.before ?? {}) as Record<string, unknown>;
      const after = (details.after ?? {}) as Record<string, unknown>;
      const fromPlan = PLAN_LABELS[text(before.plan_code)] ?? titleCase(text(before.plan_code));
      const toPlan = PLAN_LABELS[text(after.plan_code)] ?? titleCase(text(after.plan_code));
      const reason = text(details.reason);
      return `${fromPlan || " - "} → ${toPlan || " - "}${reason ? ` · ${reason}` : ""}`;
    }
    case "reset_overrides": {
      const reason = text(details.reason);
      return `Cleared comp, limits, extra seats/storage${reason ? ` · ${reason}` : ""}`;
    }
    case "adjust_credit": {
      const delta = Number(details.delta_paise ?? 0);
      const note = text(details.note);
      return `${delta >= 0 ? "+" : ""}${formatPaise(delta)} credit${note ? ` · ${note}` : ""}`;
    }
    case "set_platform_control": {
      const key = text(details.key);
      const after = (details.after ?? {}) as Record<string, unknown>;
      const reason = text(details.reason);
      return `${key} → ${after.enabled ? "ON" : "OFF"}${reason ? ` · ${reason}` : ""}`;
    }
    case "block_item": {
      const itemId = text(details.item_id);
      const reason = text(details.reason_code);
      return `Blocked item ${itemId.slice(0, 8)}…${reason ? ` · ${reason}` : ""}`;
    }
    case "unblock_item": {
      const itemId = text(details.item_id);
      const reason = text(details.reason);
      return `Unblocked item ${itemId.slice(0, 8)}…${reason ? ` · ${reason}` : ""}`;
    }
    case "export_merchants":
    case "export_audit":
    case "export_report_shops":
    case "export_report_items":
      return `Exported ${Number(details.rows ?? 0)} rows`;
    default:
      return titleCase(action);
  }
}

function ChangedFields({
  before,
  after,
}: {
  before: Record<string, unknown>;
  after: Record<string, unknown>;
}) {
  const keys = Array.from(new Set([...Object.keys(before), ...Object.keys(after)]));
  const changed = keys.filter(
    (key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]),
  );
  if (changed.length === 0) return null;
  return (
    <details className="mt-1">
      <summary className="cursor-pointer text-[12px] font-medium text-brand-700 underline-offset-2 hover:underline">
        Before → after ({changed.length})
      </summary>
      <ul className="spatial-inset mt-1 space-y-1 rounded-lg p-2 text-[12px]">
        {changed.map((key) => (
          <li key={key} className="break-words">
            <span className="font-medium text-ink-secondary">{key}:</span>{" "}
            <span className="text-ink-muted line-through">{valueText(before[key])}</span>{" "}
            <span aria-hidden>→</span>{" "}
            <span className="font-medium text-ink-primary">{valueText(after[key])}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}

export function AuditEntryCard({
  entry,
  showMerchant = true,
}: {
  entry: AdminAuditEntry;
  showMerchant?: boolean;
}) {
  const details = entry.details ?? {};
  const before =
    details.before && typeof details.before === "object"
      ? (details.before as Record<string, unknown>)
      : null;
  const after =
    details.after && typeof details.after === "object"
      ? (details.after as Record<string, unknown>)
      : null;
  return (
    <li className="spatial-card rounded-2xl p-3 shadow-e3">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <StatusBadge
          status={entry.action}
          tone="attention"
          label={ACTION_LABELS[entry.action] ?? titleCase(entry.action)}
        />
        <span
          className="text-[11px] text-ink-muted"
          title={formatDateTime(entry.created_at)}
        >
          {timeAgo(entry.created_at)}
        </span>
      </div>
      <p className="mt-1 text-[13px] text-ink-primary">
        {auditSummary(entry.action, details)}
      </p>
      {before && after ? <ChangedFields before={before} after={after} /> : null}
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
          {entry.actor_email
            ? entry.actor_email
            : entry.actor_user_id
              ? `${entry.actor_user_id.slice(0, 8)}…`
              : "unknown"}
        </span>
        {entry.actor_ip ? (
          <span className="font-mono">from {entry.actor_ip}</span>
        ) : null}
        <span>{formatDateTime(entry.created_at)}</span>
      </div>
      <div className="mt-1">
        <JsonBlock summary="Raw details" value={entry.details} />
      </div>
    </li>
  );
}
