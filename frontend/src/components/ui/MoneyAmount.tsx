import { cn } from "../../lib/utils";
import { formatPaise } from "../../lib/money";

type Tone = "default" | "positive" | "due" | "muted" | "inverse";
type Size = "sm" | "md" | "lg" | "hero";

const tones: Record<Tone, string> = {
  default: "text-ink-primary",
  positive: "text-positive-700",
  due: "text-danger-700",
  muted: "text-ink-secondary",
  inverse: "text-ink-inverse",
};

const sizes: Record<Size, string> = {
  sm: "text-[13px] font-semibold",
  md: "text-[15px] font-semibold",
  lg: "spatial-caption text-lg font-semibold",
  hero: "spatial-title text-2xl sm:text-3xl font-semibold",
};

export interface MoneyAmountProps {
  paise: number | null | undefined;
  tone?: Tone;
  size?: Size;
  exact?: boolean;
  className?: string;
  /** Show a leading +/- for ledger rows. */
  signed?: boolean;
}

/** Every rupee figure goes through here: tabular-nums + en-IN grouping. */
export function MoneyAmount({
  paise,
  tone = "default",
  size = "md",
  exact = false,
  className,
  signed = false,
}: MoneyAmountProps) {
  const value = Number(paise ?? 0);
  const label = formatPaise(value, { exact });
  return (
    <span
      className={cn("tabular-nums whitespace-nowrap", tones[tone], sizes[size], className)}
    >
      {signed && value !== 0 ? (value > 0 ? "+" : "-") : null}
      {signed ? formatPaise(Math.abs(value), { exact }) : label}
    </span>
  );
}
