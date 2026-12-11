import { PageHeader } from "../../components/ui/PageHeader";
import { useWorkspace } from "./hooks";
import { DailyTimelineView } from "./schedule/DailyTimelineView";

export function SchedulePage() {
  const { merchantId } = useWorkspace();
  return (
    <div className="space-y-3">
      <PageHeader title="Schedule" />
      <DailyTimelineView merchantId={merchantId} />
    </div>
  );
}
