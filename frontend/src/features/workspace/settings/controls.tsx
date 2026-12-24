import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";

import { cn } from "../../../lib/utils";

/** Inline switch used for simple on/off settings. */
export function ToggleRow({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="flex min-h-11 w-full items-center justify-between gap-3 text-left text-[15px]"
    >
      <span className="min-w-0">
        {label}
        {hint ? <span className="block text-[12px] text-ink-muted">{hint}</span> : null}
      </span>
      <span
        className={cn(
          "relative h-6 w-10 shrink-0 rounded-full transition-colors",
          checked ? "bg-brand-600" : "bg-border-strong",
        )}
      >
        <span
          className={cn(
            "absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow-card transition-transform",
            checked && "translate-x-4",
          )}
        />
      </span>
    </button>
  );
}

/**
 * Row in the settings design language: icon tile, title, one-line description
 * and a chevron. Renders as a link when `to` is given, otherwise a button.
 */
export function SettingsRow({
  icon,
  label,
  description,
  to,
  onClick,
  trailing,
  tone = "default",
  disabled = false,
}: {
  icon: ReactNode;
  label: string;
  description?: string;
  to?: string;
  onClick?: () => void;
  trailing?: ReactNode;
  tone?: "default" | "danger";
  disabled?: boolean;
}) {
  const body = (
    <>
      <span
        className={cn(
          "grid h-9 w-9 shrink-0 place-items-center rounded-xl",
          tone === "danger"
            ? "bg-danger-50 text-danger-700"
            : "bg-surface-subtle text-ink-secondary",
        )}
      >
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span
          className={cn(
            "block text-[15px] font-semibold leading-tight",
            tone === "danger" ? "text-danger-700" : "text-ink-primary",
          )}
        >
          {label}
        </span>
        {description ? (
          <span className="mt-0.5 block text-[12px] leading-snug text-ink-muted">
            {description}
          </span>
        ) : null}
      </span>
      {trailing ?? <ChevronRight className="h-4 w-4 shrink-0 text-ink-muted" />}
    </>
  );
  const className = cn(
    "flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-surface-subtle",
    disabled && "pointer-events-none opacity-50",
  );
  if (to) {
    return (
      <Link to={to} onClick={onClick} className={className}>
        {body}
      </Link>
    );
  }
  if (!onClick) {
    return <div className={cn(className, "pointer-events-none opacity-50")}>{body}</div>;
  }
  return (
    <button type="button" disabled={disabled} onClick={onClick} className={className}>
      {body}
    </button>
  );
}
