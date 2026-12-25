import { cn } from "../../lib/utils";

export type StatusLightTone = "positive" | "danger" | "attention" | "brand";

/**
 * Glass LED lamp used for live shop status (open / closed) and availability
 * hints. Colour comes from `data-tone` in spatial.css so no utility class
 * can wash out the light.
 */
export function StatusLight({
  tone = "positive",
  label,
  pulse = false,
  className,
}: {
  tone?: StatusLightTone;
  /** Accessible label; also used as the tooltip. */
  label: string;
  /** Soft breathing halo — for states that need a human decision. */
  pulse?: boolean;
  className?: string;
}) {
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      data-tone={tone}
      data-pulse={pulse || undefined}
      className={cn(
        "spatial-status-light inline-grid h-4 w-4 shrink-0 place-items-center rounded-full",
        className,
      )}
    >
      <span aria-hidden="true" className="spatial-status-light-core" />
    </span>
  );
}

/**
 * Compact header indicator: glass pill with the LED and a short label.
 * The label collapses on very narrow screens so the shop title keeps room.
 */
export function StatusLightPill({
  tone = "positive",
  label,
  text,
  pulse = false,
  showText = true,
  className,
}: {
  tone?: StatusLightTone;
  label: string;
  text: string;
  pulse?: boolean;
  showText?: boolean;
  className?: string;
}) {
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className={cn(
        "spatial-status-pill inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-2.5",
        tone === "danger"
          ? "text-danger-700"
          : tone === "attention"
            ? "text-attention-700"
            : tone === "brand"
              ? "text-brand-700"
              : "text-positive-700",
        className,
      )}
    >
      <StatusLight tone={tone} label={label} pulse={pulse} className="h-3.5 w-3.5" />
      {showText ? (
        <span
          aria-hidden="true"
          className="max-[419px]:hidden text-[11px] font-semibold uppercase tracking-[0.05em]"
        >
          {text}
        </span>
      ) : null}
    </span>
  );
}
