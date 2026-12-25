import { cn } from "../../lib/utils";
import { copy } from "../../lib/copy";

type Tone = "neutral" | "positive" | "attention" | "danger" | "brand" | "whatsapp";

const tones: Record<Tone, string> = {
  neutral: "bg-surface-subtle text-ink-secondary border-border-subtle",
  positive: "bg-positive-50 text-positive-700 border-positive-200",
  attention: "bg-attention-50 text-attention-700 border-attention-200",
  danger: "bg-danger-50 text-danger-700 border-danger-200",
  brand: "bg-brand-50 text-brand-700 border-brand-200",
  whatsapp: "bg-whatsapp-50 text-whatsapp-700 border-whatsapp-200",
};

const statusTone: Record<string, Tone> = {
  requested: "attention",
  soft_held: "attention",
  claimed: "attention",
  pending: "attention",
  low_stock: "attention",
  confirmed: "brand",
  accepted: "positive",
  cancelled: "danger",
  in_progress: "brand",
  verified: "positive",
  paid: "positive",
  active: "positive",
  completed: "positive",
  trialing: "brand",
  grace_period: "attention",
  partial: "attention",
  unpaid: "danger",
  declined: "danger",
  canceled: "danger",
  rejected: "danger",
  voided: "danger",
  expired: "danger",
  revoked: "danger",
  suspended: "danger",
  out_of_stock: "danger",
  open: "neutral",
  released: "neutral",
  paused: "attention",
  ended: "neutral",
  downgraded: "neutral",
  overpaid: "positive",
};

const label = (status: string): string =>
  (copy.status as Record<string, string>)[status] ?? status.replace(/_/g, " ");

export function StatusBadge({
  status,
  tone,
  label: customLabel,
  className,
}: {
  status: string;
  tone?: Tone;
  label?: string;
  className?: string;
}) {
  const resolved = tone ?? statusTone[status] ?? "neutral";
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium leading-tight",
        tones[resolved],
        className,
      )}
    >
      {customLabel ?? label(status)}
    </span>
  );
}
