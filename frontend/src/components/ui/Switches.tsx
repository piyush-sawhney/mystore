import type { ReactNode } from "react";

import { cn } from "../../lib/utils";
import { Segmented } from "./Field";

export type SwitchTone = "brand" | "positive" | "attention" | "danger";

const segmentTone: Record<SwitchTone, string> = {
  brand: "bg-brand-50 text-brand-700 ring-brand-200",
  positive: "bg-positive-50 text-positive-700 ring-positive-200",
  attention: "bg-attention-50 text-attention-700 ring-attention-200",
  danger: "bg-danger-50 text-danger-700 ring-danger-200",
};

/**
 * The one floating-thumb switch visual. `SwitchRow` (labelled rows) and the
 * settings/shop toggles all render through this so size, groove and thumb
 * never drift again.
 */
export function SwitchVisual({
  checked,
  tone = "brand",
  offTone,
}: {
  checked: boolean;
  tone?: SwitchTone;
  /** Optional semantic colour while the switch is off (e.g. closed shop). */
  offTone?: SwitchTone;
}) {
  return (
    <span className="relative inline-flex h-6 w-10 shrink-0 items-center">
      <span
        aria-hidden
        data-checked={checked || undefined}
        data-tone={tone}
        data-off-tone={!checked ? offTone : undefined}
        className="spatial-switch-track absolute inset-0 rounded-full peer-focus-visible:ring-2 peer-focus-visible:ring-brand-200 peer-focus-visible:ring-offset-1 peer-focus-visible:ring-offset-canvas"
      />
      <span
        aria-hidden
        data-checked={checked || undefined}
        className={cn(
          "spatial-switch-thumb relative z-10 ml-0.5 h-5 w-5 rounded-full",
          checked && "translate-x-4",
        )}
      />
    </span>
  );
}

/**
 * Label + on/off control, the one boolean toggle used across the app.
 * Uses the same segmented tray as the Appearance Light/Dark/System control.
 */
export function SwitchRow({
  label,
  hint,
  checked,
  onChange,
  disabled = false,
  className,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  tone?: SwitchTone;
  offTone?: SwitchTone;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex min-h-11 items-center justify-between gap-3",
        disabled && "opacity-60",
        className,
      )}
    >
      <div className="min-w-0 flex-1">
        <span className="block text-[15px] text-ink-primary">{label}</span>
        {hint ? (
          <span className="mt-0.5 block text-[12px] leading-snug text-ink-muted">{hint}</span>
        ) : null}
      </div>
      <Segmented
        size="compact"
        ariaLabel={label}
        className="shrink-0"
        options={[
          { value: "off", label: "Off", tone: "danger" },
          { value: "on", label: "On", tone: "positive" },
        ]}
        value={checked ? "on" : "off"}
        onChange={(value) => onChange(value === "on")}
        disabled={disabled}
      />
    </div>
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
        "spatial-tray inline-flex items-center gap-0.5 rounded-full p-0.5",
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
            data-active={selected || undefined}
            onClick={() => onChange(option.value)}
            className={cn(
              "spatial-segment inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[11px] font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-brand-200",
              selected
                ? cn("shadow-e3 ring-1", segmentTone[option.tone ?? "brand"])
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
