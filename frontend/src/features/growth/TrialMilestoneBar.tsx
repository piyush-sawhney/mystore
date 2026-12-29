import { Sparkles } from "lucide-react";

/**
 * The 90 + 90 trial hook: a calm progress line, hidden once the bonus lands.
 * The backend grants the extra days automatically on the 10th accepted order.
 */
export function TrialMilestoneBar({
  acceptedOrders,
  bonusGranted,
  target = 10,
  bonusDays = 90,
}: {
  acceptedOrders: number;
  bonusGranted: boolean;
  target?: number;
  bonusDays?: number;
}) {
  if (bonusGranted || acceptedOrders >= target) return null;
  const pct = Math.min(100, Math.round((acceptedOrders / target) * 100));
  return (
    <div className="spatial-banner rounded-xl border border-brand-200 bg-brand-50 px-3 py-2.5">
      <div className="flex items-center gap-1.5 whitespace-nowrap text-[12px] font-medium text-brand-700">
        <Sparkles className="h-3.5 w-3.5 shrink-0" />
        <span className="min-w-0 truncate">
          {acceptedOrders}/{target} completed orders · Get {bonusDays} days extra free
        </span>
      </div>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-brand-200">
        <div
          className="h-full rounded-full bg-brand-600 transition-[width]"
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}
