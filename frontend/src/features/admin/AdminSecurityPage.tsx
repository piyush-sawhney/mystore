import { CheckCircle2, RefreshCw, ShieldAlert, ShieldCheck } from "lucide-react";
import { useDeferredValue, useState } from "react";

import { Button } from "../../components/ui/Button";
import { EmptyStateCard } from "../../components/ui/EmptyStateCard";
import { LoadMore } from "../../components/ui/LoadMore";
import { PageHeader } from "../../components/ui/PageHeader";
import { Select, TextInput } from "../../components/ui/Field";
import { StatusBadge } from "../../components/ui/StatusBadge";
import { formatDateTime, timeAgo } from "../../lib/utils";
import { AdminSecurityCard } from "./AdminSecurityCard";
import {
  AdminCard,
  AdminError,
  AdminSkeleton,
  AdminSpinner,
  fromDateInput,
} from "./adminUi";
import { useAdminAuthEvents, useAdminSecurityOverview } from "./queries";
import {
  AUTH_EVENT_LABELS,
  type AdminAuthCounts,
  type AdminSecurityPosture,
} from "./types";

const METRIC_ROWS: {
  key: keyof AdminAuthCounts;
  label: string;
  hint: string;
}[] = [
  { key: "logins", label: "Sign-ins", hint: "password, Google or passkey" },
  { key: "login_failures", label: "Failed sign-ins", hint: "wrong password or blocked account" },
  { key: "mfa_verifies", label: "Two-factor passed", hint: "TOTP or recovery code" },
  { key: "mfa_failures", label: "Two-factor failed", hint: "wrong or replayed code" },
  { key: "registrations", label: "Registrations", hint: "new shop owner accounts" },
  { key: "password_resets", label: "Password resets", hint: "completed" },
  { key: "passkey_events", label: "Passkey changes", hint: "added or removed" },
  { key: "session_revocations", label: "Session revocations", hint: "single and all devices" },
  { key: "rate_limited", label: "Rate-limited requests", hint: "blocked by the app limiter" },
  { key: "admin_access_denied", label: "Admin access denied", hint: "flag, MFA, host or network gate" },
];

function PostureCheck({
  ok,
  okLabel,
  warnLabel,
  detail,
}: {
  ok: boolean;
  okLabel: string;
  warnLabel: string;
  detail?: string;
}) {
  return (
    <li className="flex items-start justify-between gap-3 border-b border-border-subtle py-2 last:border-0">
      <span className="flex items-start gap-2 text-[13px]">
        {ok ? (
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-positive-700" />
        ) : (
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-attention-700" />
        )}
        <span>
          <span className="block font-medium text-ink-primary">
            {ok ? okLabel : warnLabel}
          </span>
          {detail ? (
            <span className="block text-[12px] text-ink-muted">{detail}</span>
          ) : null}
        </span>
      </span>
      <StatusBadge
        status={ok ? "active" : "attention"}
        tone={ok ? "positive" : "attention"}
        label={ok ? "On" : "Open"}
      />
    </li>
  );
}

function PostureCard({ posture }: { posture: AdminSecurityPosture }) {
  return (
    <AdminCard title="Security posture" hint="server configuration">
      <ul>
        <PostureCheck
          ok={posture.admin_host_configured}
          okLabel="Admin host gate is on"
          warnLabel="Admin host gate is open"
          detail={
            posture.admin_host_configured
              ? `Only requests to ${posture.admin_host} are accepted.`
              : "ADMIN_HOST is unset, so the API answers on any host."
          }
        />
        <PostureCheck
          ok={posture.network_allowlist_configured}
          okLabel="Network allowlist is on"
          warnLabel="Network allowlist is open"
          detail={
            posture.network_allowlist_configured
              ? `${posture.network_allowlist_count} allowed range${
                  posture.network_allowlist_count === 1 ? "" : "s"
                }.`
              : "ADMIN_ALLOWED_CIDRS is unset, so any source IP that passed auth can call the API."
          }
        />
        <PostureCheck
          ok={posture.auth_rate_limit_enabled}
          okLabel="Auth rate limiting is on"
          warnLabel="Auth rate limiting is off"
          detail={
            posture.auth_rate_limit_enabled
              ? "Login, registration, reset and MFA attempts are throttled."
              : "AUTH_RATE_LIMIT_ENABLED=false - attempts are not throttled by the app."
          }
        />
        <PostureCheck
          ok={posture.mfa_secret_key_configured}
          okLabel="MFA secret key is set explicitly"
          warnLabel="MFA encryption falls back to JWT_SECRET"
          detail={
            posture.mfa_secret_key_configured
              ? "Authenticator secrets are encrypted with MFA_SECRET_KEY."
              : "Set MFA_SECRET_KEY before ever rotating JWT_SECRET."
          }
        />
      </ul>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-ink-secondary">
        <span>
          Admin API limit: <strong>{posture.admin_rate_limit_per_minute}</strong>{" "}
          requests/minute per admin
        </span>
        <span>
          Environment: <strong>{posture.app_env}</strong>
        </span>
      </div>
    </AdminCard>
  );
}

function AuthEventsCard() {
  const [event, setEvent] = useState("");
  const [ip, setIp] = useState("");
  const [sinceDate, setSinceDate] = useState("");
  const [untilDate, setUntilDate] = useState("");
  const deferredIp = useDeferredValue(ip.trim());
  const since = sinceDate ? fromDateInput(sinceDate) : null;
  const until = untilDate ? fromDateInput(untilDate, true) : null;

  const {
    data,
    error,
    isLoading,
    isFetchingNextPage,
    hasNextPage,
    fetchNextPage,
    refetch,
  } = useAdminAuthEvents({
    event,
    since: since ?? "",
    until: until ?? "",
    ip: deferredIp,
  });
  const items = data?.pages.flatMap((page) => page.items) ?? [];
  const total = data?.pages[0]?.total ?? 0;
  const hasFilters = Boolean(event || deferredIp || sinceDate || untilDate);

  const clearFilters = () => {
    setEvent("");
    setIp("");
    setSinceDate("");
    setUntilDate("");
  };

  return (
    <AdminCard
      title="Auth events"
      hint={`${total} event${total === 1 ? "" : "s"}${hasFilters ? " (filtered)" : ""}`}
      action={
        <Button variant="ghost" onClick={() => void refetch()}>
          <RefreshCw className="h-4 w-4" />
          Refresh
        </Button>
      }
    >
      <div className="mb-3 grid gap-2 md:grid-cols-4">
        <Select
          value={event}
          onChange={(e) => setEvent(e.target.value)}
          aria-label="Filter auth events by type"
        >
          <option value="">All event types</option>
          {Object.entries(AUTH_EVENT_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </Select>
        <TextInput
          placeholder="Filter by IP address"
          aria-label="Filter auth events by IP"
          value={ip}
          onChange={(e) => setIp(e.target.value)}
        />
        <TextInput
          type="date"
          aria-label="Auth events from date"
          value={sinceDate}
          onChange={(e) => setSinceDate(e.target.value)}
        />
        <TextInput
          type="date"
          aria-label="Auth events to date"
          value={untilDate}
          onChange={(e) => setUntilDate(e.target.value)}
        />
      </div>
      {hasFilters ? (
        <div className="mb-2">
          <Button variant="ghost" onClick={clearFilters}>
            Clear filters
          </Button>
        </div>
      ) : null}

      {isLoading ? (
        <AdminSpinner />
      ) : error ? (
        <AdminError error={error} onRetry={() => void refetch()} />
      ) : items.length === 0 ? (
        <EmptyStateCard
          title={hasFilters ? "No matching auth events" : "No auth events yet"}
          body={
            hasFilters
              ? "Try a different event type, IP or date range."
              : "Sign-ins, failures, MFA and session changes will appear here."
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
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] border-collapse text-left text-[13px]">
              <thead>
                <tr className="border-b border-border-subtle bg-surface-subtle text-[11px] uppercase tracking-wide text-ink-muted">
                  <th scope="col" className="px-3 py-2 font-medium">
                    Event
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    When
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    IP
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    Account (hash)
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    Detail
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle">
                {items.map((entry) => (
                  <tr key={entry.id}>
                    <td className="px-3 py-2">
                      <StatusBadge
                        status={entry.event}
                        tone={
                          entry.event.includes("failed") ||
                          entry.event === "rate_limited" ||
                          entry.event === "admin_access_denied"
                            ? "danger"
                            : entry.event === "login" || entry.event === "mfa_verify"
                              ? "positive"
                              : "neutral"
                        }
                        label={AUTH_EVENT_LABELS[entry.event] ?? entry.event}
                      />
                    </td>
                    <td
                      className="whitespace-nowrap px-3 py-2 text-ink-secondary"
                      title={formatDateTime(entry.created_at)}
                    >
                      {timeAgo(entry.created_at)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 font-mono text-[12px]">
                      {entry.ip_address ?? " - "}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 font-mono text-[12px]">
                      {entry.email_hash_prefix ? `${entry.email_hash_prefix}…` : " - "}
                    </td>
                    <td className="max-w-[320px] px-3 py-2 text-[12px] text-ink-secondary">
                      <span className="block truncate" title={entry.user_agent ?? undefined}>
                        {entry.user_agent ?? " - "}
                      </span>
                      {entry.metadata && Object.keys(entry.metadata).length > 0 ? (
                        <code className="block truncate text-[11px] text-ink-muted">
                          {JSON.stringify(entry.metadata)}
                        </code>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-3">
            <LoadMore
              shown={items.length}
              total={total}
              hasNext={Boolean(hasNextPage)}
              loading={isFetchingNextPage}
              onLoadMore={() => void fetchNextPage()}
            />
          </div>
        </>
      )}
    </AdminCard>
  );
}

/** Founder security cockpit: posture, admin accounts, auth metrics and events. */
export function AdminSecurityPage() {
  const { data, error, isLoading, refetch } = useAdminSecurityOverview();

  return (
    <div className="space-y-3">
      <PageHeader
        title="Security"
        subtitle="Posture, admins, auth metrics and event log"
        actions={
          <Button variant="secondary" onClick={() => void refetch()}>
            <RefreshCw className="h-4 w-4" />
            Refresh
          </Button>
        }
      />

      {data?.burst_warning ? (
        <p
          role="alert"
          className="spatial-banner flex items-start gap-2 rounded-xl border border-danger-200 bg-danger-50 px-3 py-2 text-[13px] text-danger-700"
        >
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            <strong>{data.failed_logins_last_hour}</strong> failed sign-ins in the last
            hour. Check the auth event log below for the source IPs.
          </span>
        </p>
      ) : null}

      {isLoading ? (
        <div className="grid gap-3 lg:grid-cols-2">
          <AdminSkeleton className="h-56" />
          <AdminSkeleton className="h-56" />
          <AdminSkeleton className="h-56" />
        </div>
      ) : error ? (
        <AdminError error={error} onRetry={() => void refetch()} />
      ) : data ? (
        <>
          <div className="grid gap-3 lg:grid-cols-2">
            <PostureCard posture={data.posture} />

            <AdminCard title="Admin accounts" hint={`${data.admins.length} platform admin${data.admins.length === 1 ? "" : "s"}`}>
              <ul className="divide-y divide-border-subtle">
                {data.admins.map((admin) => (
                  <li key={admin.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <div className="min-w-0">
                      <p className="flex items-center gap-1.5 truncate text-[13px] font-medium">
                        {admin.email ?? admin.id}
                        {admin.is_you ? (
                          <StatusBadge status="you" tone="brand" label="You" />
                        ) : null}
                      </p>
                      <p className="text-[11px] text-ink-muted">
                        {admin.id} · joined {formatDateTime(admin.created_at)}
                        {admin.last_admin_action_at
                          ? ` · last action ${timeAgo(admin.last_admin_action_at)}`
                          : ""}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <StatusBadge status={admin.status} />
                      <StatusBadge
                        status={admin.mfa_enabled ? "active" : "attention"}
                        tone={admin.mfa_enabled ? "positive" : "attention"}
                        label={admin.mfa_enabled ? "2FA on" : "2FA off"}
                      />
                    </div>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-[11px] text-ink-muted">
                Grant the platform-admin flag only through a controlled database change;
                the app can never grant it itself.
              </p>
            </AdminCard>
          </div>

          <AdminCard title="Auth metrics" hint="event counts from the auth audit trail">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[560px] border-collapse text-left text-[13px]">
                <thead>
                  <tr className="border-b border-border-subtle bg-surface-subtle text-[11px] uppercase tracking-wide text-ink-muted">
                    <th scope="col" className="px-3 py-2 font-medium">
                      Metric
                    </th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">
                      24 hours
                    </th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">
                      7 days
                    </th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">
                      30 days
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-subtle">
                  {METRIC_ROWS.map((row) => (
                    <tr key={row.key}>
                      <td className="px-3 py-2">
                        <span className="block font-medium text-ink-primary">
                          {row.label}
                        </span>
                        {row.hint ? (
                          <span className="block text-[11px] text-ink-muted">
                            {row.hint}
                          </span>
                        ) : null}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {data.metrics.last_24h[row.key]}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {data.metrics.last_7d[row.key]}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {data.metrics.last_30d[row.key]}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </AdminCard>

          <div className="grid gap-3 lg:grid-cols-2">
            <AdminCard title="Top failed sign-in IPs" hint="last 24 hours">
              {data.top_failed_ips.length === 0 ? (
                <p className="flex items-center gap-2 text-[13px] text-ink-muted">
                  <ShieldCheck className="h-4 w-4 text-positive-700" />
                  No failed sign-ins in the last 24 hours.
                </p>
              ) : (
                <ul className="divide-y divide-border-subtle text-[13px]">
                  {data.top_failed_ips.map((item, index) => (
                    <li
                      key={item.ip_address ?? `unknown-${index}`}
                      className="flex items-center justify-between gap-2 py-2"
                    >
                      <span className="font-mono text-[12px]">
                        {item.ip_address ?? "unknown"}
                      </span>
                      <span className="font-semibold tabular-nums text-danger-700">
                        {item.failures}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </AdminCard>

            <AdminSecurityCard />
          </div>

          <AuthEventsCard />
        </>
      ) : null}
    </div>
  );
}
