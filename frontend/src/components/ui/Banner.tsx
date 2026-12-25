import type { ReactNode } from "react";

import { cn } from "../../lib/utils";

type Tone = "info" | "positive" | "attention" | "danger" | "brand" | "neutral";

const tones: Record<Tone, string> = {
  info: "bg-brand-50 text-brand-700 border-brand-200",
  positive: "bg-positive-50 text-positive-700 border-positive-200",
  attention: "bg-attention-50 text-attention-700 border-attention-200",
  danger: "bg-danger-50 text-danger-700 border-danger-200",
  brand: "bg-brand-50 text-brand-700 border-brand-200",
  neutral: "bg-surface-subtle text-ink-secondary border-border-subtle",
};

/** Tinted glass strip for errors, warnings and guidance. One look everywhere. */
export function Banner({
  tone = "info",
  className,
  children,
}: {
  tone?: Tone;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      role={tone === "danger" || tone === "attention" ? "alert" : undefined}
      className={cn(
        "spatial-banner rounded-xl border px-3 py-2 text-[13px]",
        tones[tone],
        className,
      )}
    >
      {children}
    </div>
  );
}
