import { MoneyAmount } from "../../../components/ui/MoneyAmount";

/** One of the three cash tiles on the Money page. */
export function SummaryTile({
  label,
  paise,
  tone = "default",
}: {
  label: string;
  paise?: number;
  tone?: "default" | "positive" | "due";
}) {
  return (
    <div className="rounded-xl border border-border-subtle bg-surface p-3">
      <p className="text-xs text-ink-secondary">{label}</p>
      <MoneyAmount paise={paise} tone={tone} size="lg" className="mt-0.5 block" />
    </div>
  );
}
