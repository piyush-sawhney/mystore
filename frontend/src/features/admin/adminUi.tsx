import type { ReactNode } from "react";
import { Link } from "react-router-dom";

import { errorMessage } from "../../api/client";
import { Button } from "../../components/ui/Button";
import { EmptyStateCard } from "../../components/ui/EmptyStateCard";
import { cn } from "../../lib/utils";

/** Shared building blocks for the founder console screens. */

export function AdminCard({
  title,
  hint,
  action,
  children,
  className,
}: {
  title?: string;
  hint?: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={cn(
        "rounded-2xl border border-border-subtle bg-surface p-4 shadow-card",
        className,
      )}
    >
      {title ? (
        <div className="mb-2 flex items-baseline justify-between gap-2">
          <h2 className="text-[15px] font-semibold tracking-tight">{title}</h2>
          {hint ? <span className="text-[12px] text-ink-muted">{hint}</span> : null}
          {action}
        </div>
      ) : null}
      {children}
    </section>
  );
}

/** Inline loader that stays small inside the console layout. */
export function AdminSpinner() {
  return (
    <div className="grid place-items-center py-16" role="status" aria-label="Loading">
      <div className="h-8 w-8 animate-spin rounded-full border-2 border-border-strong border-t-brand-600" />
    </div>
  );
}

export function AdminError({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  return (
    <EmptyStateCard
      title="Couldn't load this screen"
      body={errorMessage(error)}
      action={
        onRetry ? (
          <Button variant="secondary" onClick={onRetry}>
            Retry
          </Button>
        ) : undefined
      }
    />
  );
}

export function MetricTile({
  label,
  value,
  hint,
  to,
}: {
  label: string;
  value: ReactNode;
  hint?: string;
  /** When the metric maps to a shop filter, the tile becomes a link. */
  to?: string;
}) {
  const content = (
    <>
      <p className="text-xs text-ink-secondary">{label}</p>
      <p className="mt-0.5 text-2xl font-semibold tabular-nums tracking-tight">{value}</p>
      {hint ? <p className="mt-0.5 text-[11px] text-ink-muted">{hint}</p> : null}
    </>
  );
  const base = "block rounded-xl border border-border-subtle bg-surface p-3";
  if (to) {
    return (
      <Link
        to={to}
        className={cn(
          base,
          "transition-colors hover:border-brand-200 hover:bg-surface-subtle",
        )}
      >
        {content}
      </Link>
    );
  }
  return <div className={base}>{content}</div>;
}

export function InfoRow({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-border-subtle py-1.5 last:border-0">
      <span className="shrink-0 text-[13px] text-ink-secondary">{label}</span>
      <span className="min-w-0 truncate text-right text-[13px] font-medium">{value}</span>
    </div>
  );
}

export function JsonBlock({ value, summary = "Raw details" }: { value: unknown; summary?: string }) {
  return (
    <details className="group">
      <summary className="cursor-pointer list-none text-[12px] font-medium text-brand-700 underline-offset-2 hover:underline">
        {summary}
      </summary>
      <pre className="mt-1 overflow-x-auto rounded-lg bg-surface-subtle p-2 text-[11px] leading-snug text-ink-secondary">
        {JSON.stringify(value, null, 2)}
      </pre>
    </details>
  );
}

/** ISO timestamp -> value for <input type="datetime-local"> in local time. */
export function toDateTimeInput(value: string | null | undefined): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** <input type="datetime-local"> value -> ISO timestamp (or null). */
export function fromDateTimeInput(value: string): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}
