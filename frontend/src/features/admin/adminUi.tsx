import type { ReactNode } from "react";
import { useState } from "react";
import { ArrowDownRight, ArrowUpRight, Check, Copy, Minus } from "lucide-react";
import { Link } from "react-router-dom";

import { errorMessage } from "../../api/client";
import { Button } from "../../components/ui/Button";
import { Card } from "../../components/ui/Card";
import { EmptyStateCard } from "../../components/ui/EmptyStateCard";
import { cn } from "../../lib/utils";

/** Shared building blocks for the founder console screens. */

export function AdminCard({
  title,
  hint,
  action,
  children,
  className,
  id,
}: {
  title?: string;
  hint?: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  id?: string;
}) {
  return (
    <Card id={id} className={cn("rounded-2xl", className)}>
      {title ? (
        <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="spatial-title text-[15px] font-semibold text-ink-primary">
            {title}
          </h2>
          <div className="flex items-center gap-2">
            {hint ? <span className="text-[12px] text-ink-muted">{hint}</span> : null}
            {action}
          </div>
        </div>
      ) : null}
      {children}
    </Card>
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

export function AdminSkeleton({ className }: { className?: string }) {
  return (
    <div
      aria-hidden
      className={cn("animate-pulse rounded-xl bg-surface-subtle", className)}
    />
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

export function Feedback({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p
      role="status"
      className="spatial-banner rounded-xl border border-positive-200 bg-positive-50 px-3 py-2 text-[13px] text-positive-700"
    >
      {message}
    </p>
  );
}

export function FormError({ error }: { error: unknown }) {
  if (!error) return null;
  return (
    <p
      role="alert"
      className="spatial-banner rounded-xl border border-danger-200 bg-danger-50 px-3 py-2 text-[13px] text-danger-700"
    >
      {errorMessage(error)}
    </p>
  );
}

type DeltaTone = "neutral" | "positive" | "attention" | "danger";

export function MetricTile({
  label,
  value,
  hint,
  to,
  delta,
  deltaLabel,
  tone,
  footer,
}: {
  label: string;
  value: ReactNode;
  hint?: string;
  /** When the metric maps to a shop filter, the tile becomes a link. */
  to?: string;
  /** Percentage change vs the prior window (null/undefined hides the chip). */
  delta?: number | null;
  deltaLabel?: string;
  /** Override the delta colour; by default up = positive, down = attention. */
  tone?: DeltaTone;
  footer?: ReactNode;
}) {
  const toneClass: Record<DeltaTone, string> = {
    neutral: "text-ink-muted",
    positive: "text-positive-700",
    attention: "text-attention-700",
    danger: "text-danger-700",
  };
  const resolvedTone: DeltaTone =
    tone ??
    (typeof delta === "number"
      ? delta > 0
        ? "positive"
        : delta < 0
          ? "attention"
          : "neutral"
      : "neutral");
  const hasDelta = typeof delta === "number" && Number.isFinite(delta);
  const deltaIcon =
    delta === null || delta === undefined || delta === 0 ? (
      <Minus className="h-3 w-3" />
    ) : delta > 0 ? (
      <ArrowUpRight className="h-3 w-3" />
    ) : (
      <ArrowDownRight className="h-3 w-3" />
    );
  const content = (
    <>
      <p className="spatial-label truncate">{label}</p>
      <div className="mt-0.5 flex flex-wrap items-baseline gap-1.5">
        <p className="text-2xl font-semibold tabular-nums tracking-tight">{value}</p>
        {hasDelta ? (
          <span
            className={cn(
              "inline-flex items-center gap-0.5 text-[11px] font-medium tabular-nums",
              toneClass[resolvedTone],
            )}
          >
            {deltaIcon}
            {delta > 0 ? "+" : ""}
            {delta}%
          </span>
        ) : null}
      </div>
      {hint ? <p className="mt-0.5 text-[11px] text-ink-muted">{hint}</p> : null}
      {deltaLabel ? (
        <p className="text-[11px] text-ink-muted">{deltaLabel}</p>
      ) : null}
      {footer}
    </>
  );
  const base = "spatial-card block rounded-xl p-3";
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

export function ProgressMeter({
  label,
  used,
  max,
  usedLabel,
  maxLabel,
  caption,
}: {
  label: string;
  used: number;
  max: number | null;
  usedLabel: string;
  maxLabel: string;
  caption?: string;
}) {
  const pct =
    max !== null && max > 0 ? Math.min(100, Math.round((used * 100) / max)) : 0;
  const over = max !== null && max > 0 && used >= max;
  const near = max !== null && max > 0 && pct >= 85 && !over;
  const barClass = over ? "bg-danger-600" : near ? "bg-attention-600" : "bg-brand-600";
  return (
    <div className="spatial-inset rounded-xl p-3">
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-[12px] font-medium text-ink-secondary">{label}</p>
        <p className="text-[13px] font-semibold tabular-nums">
          {usedLabel}
          <span className="font-normal text-ink-muted"> / {maxLabel}</span>
        </p>
      </div>
      <div
        className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-surface-hover"
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={max ?? undefined}
        aria-valuenow={used}
      >
        {max !== null && max > 0 ? (
          <div
            className={cn("h-full rounded-full transition-[width]", barClass)}
            style={{ width: `${pct}%` }}
          />
        ) : null}
      </div>
      {caption ? (
        <p className="mt-1 text-[11px] text-ink-muted">{caption}</p>
      ) : null}
    </div>
  );
}

export function JsonBlock({ value, summary = "Raw details" }: { value: unknown; summary?: string }) {
  return (
    <details className="group">
      <summary className="cursor-pointer list-none text-[12px] font-medium text-brand-700 underline-offset-2 hover:underline">
        {summary}
      </summary>
      <pre className="spatial-inset mt-1 overflow-x-auto rounded-lg p-2 text-[11px] leading-snug text-ink-secondary">
        {JSON.stringify(value, null, 2)}
      </pre>
    </details>
  );
}

export function CopyValue({
  value,
  label = "Copy",
  className,
}: {
  value: string;
  label?: string;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard unavailable */
    }
  };
  return (
    <button
      type="button"
      onClick={() => void copy()}
      aria-label={label}
      title={label}
      className={cn(
        "spatial-icon-key inline-flex h-8 w-8 items-center justify-center rounded-lg text-ink-muted hover:text-ink-primary",
        className,
      )}
    >
      {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
    </button>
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

/** ISO timestamp -> value for <input type="date"> in local time. */
export function toDateInput(value: string | null | undefined): string {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** <input type="date"> value -> ISO timestamp at the start or end of that day. */
export function fromDateInput(value: string, endOfDay = false): string | null {
  if (!value) return null;
  const date = new Date(`${value}T${endOfDay ? "23:59:59" : "00:00:00"}`);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 MB";
  const mb = bytes / (1024 * 1024);
  if (mb >= 1024) return `${(mb / 1024).toFixed(mb >= 10240 ? 0 : 1)} GB`;
  return `${mb >= 10 ? Math.round(mb) : mb.toFixed(1)} MB`;
}

/** Percent change with safe division; null when there is no baseline. */
export function percentChange(current: number, previous: number): number | null {
  if (previous <= 0) return null;
  return Math.round(((current - previous) * 100) / previous);
}
