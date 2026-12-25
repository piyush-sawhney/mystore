import type { ReactNode } from "react";

import { cn } from "../../lib/utils";

/** Glass pill filter chip. Selected chips look pressed into the layer. */
export function Chip({
  active = false,
  tone = "default",
  onClick,
  className,
  children,
  disabled = false,
  title,
  ariaLabel,
}: {
  active?: boolean;
  tone?: "default" | "attention";
  onClick?: () => void;
  className?: string;
  children: ReactNode;
  disabled?: boolean;
  title?: string;
  ariaLabel?: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      aria-label={ariaLabel}
      title={title}
      disabled={disabled}
      data-active={active || undefined}
      onClick={onClick}
      className={cn(
        "spatial-chip inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-medium outline-none disabled:opacity-40",
        tone === "attention" && !active
          ? "spatial-chip-attention border-attention-200 bg-attention-50 text-attention-700 ring-1 ring-attention-200"
          : !active && "text-ink-secondary hover:text-ink-primary",
        className,
      )}
    >
      {children}
    </button>
  );
}
