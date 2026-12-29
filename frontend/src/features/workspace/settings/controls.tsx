import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";

import { cn } from "../../../lib/utils";
import { IconTile } from "../../../components/ui/Card";
import { SwitchRow, type SwitchTone } from "../../../components/ui/Switches";

/** Inline switch used for simple on/off settings. Delegates to SwitchRow. */
export function ToggleRow({
  label,
  hint,
  checked,
  onChange,
  tone,
  offTone,
  disabled,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (value: boolean) => void;
  tone?: SwitchTone;
  offTone?: SwitchTone;
  disabled?: boolean;
}) {
  return (
    <SwitchRow
      label={label}
      hint={hint}
      checked={checked}
      onChange={onChange}
      tone={tone}
      offTone={offTone}
      disabled={disabled}
    />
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
      <IconTile
        className={
          tone === "danger" ? "border-danger-200 bg-danger-50 text-danger-700" : undefined
        }
      >
        {icon}
      </IconTile>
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
    "spatial-row flex w-full items-center gap-3 px-4 py-3 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-brand-200",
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
