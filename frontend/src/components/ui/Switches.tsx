import type { ReactNode } from "react";

import { cn } from "../../lib/utils";

export type SwitchTone = "brand" | "positive" | "attention" | "danger";

const switchFill: Record<SwitchTone, string> = {
  brand: "bg-brand-600",
  positive: "bg-positive-600",
  attention: "bg-attention-600",
  danger: "bg-danger-600",
};

const segmentTone: Record<SwitchTone, string> = {
  brand: "bg-brand-50 text-brand-700 ring-brand-200",
  positive: "bg-positive-50 text-positive-700 ring-positive-200",
  attention: "bg-attention-50 text-attention-700 ring-attention-200",
  danger: "bg-danger-50 text-danger-700 ring-danger-200",
};

/** Label + switch row, the one on/off control used across the app. */
export function SwitchRow({
  label,
  hint,
  checked,
  onChange,
  disabled = false,
  tone = "brand",
  className,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  tone?: SwitchTone;
  className?: string;
}) {
  return (
    <label
      className={cn(
        "flex min-h-11 cursor-pointer items-center justify-between gap-3",
        disabled && "cursor-not-allowed opacity-50",
        className,
      )}
    >
      <span className="min-w-0">
        <span className="block text-[15px] text-ink-primary">{label}</span>
        {hint ? (
          <span className="mt-0.5 block text-[12px] leading-snug text-ink-muted">{hint}</span>
        ) : null}
      </span>
      <span className="relative inline-flex h-6 w-10 shrink-0 items-center">
        <input
          type="checkbox"
          role="switch"
          checked={checked}
          disabled={disabled}
          onChange={(event) => onChange(event.target.checked)}
          className="peer sr-only"
        />
        <span
          aria-hidden
          className={cn(
            "absolute inset-0 rounded-full transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-brand-200",
            checked ? switchFill[tone] : "bg-border-strong",
          )}
        />
        <span
          aria-hidden
          className={cn(
            "relative z-10 ml-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform",
            checked && "translate-x-4",
          )}
        />
      </span>
    </label>
  );
}

/** Two or three mutually exclusive states, each with its own colour. */
export function StatusSwitch<T extends string>({
  options,
  value,
  onChange,
  label,
  className,
}: {
  options: Array<{ value: T; label: string; tone?: SwitchTone; icon?: ReactNode }>;
  value: T;
  onChange: (value: T) => void;
  label: string;
  className?: string;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cn(
        "inline-flex items-center gap-0.5 rounded-full bg-surface-subtle p-0.5",
        className,
      )}
    >
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={selected}
            onClick={() => onChange(option.value)}
            className={cn(
              "inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[11px] font-medium transition-colors",
              selected
                ? cn("shadow-card ring-1", segmentTone[option.tone ?? "brand"])
                : "text-ink-secondary hover:text-ink-primary",
            )}
          >
            {option.icon}
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
