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
    <div className="spatial-card rounded-xl p-3">
      <p className="spatial-label">{label}</p>
      <MoneyAmount paise={paise} tone={tone} size="lg" className="mt-0.5 block" />
    </div>
  );
}
