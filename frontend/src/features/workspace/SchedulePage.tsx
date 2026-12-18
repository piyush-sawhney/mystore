import { useSearchParams } from "react-router-dom";

import { PageHeader } from "../../components/ui/PageHeader";
import { useWorkspace } from "./hooks";
import { DailyTimelineView } from "./schedule/DailyTimelineView";

export function SchedulePage() {
  const { merchantId } = useWorkspace();
  const [params] = useSearchParams();
  const initialDay = params.get("date") ?? undefined;
  return (
    <div className="space-y-3">
      <PageHeader title="Schedule" />
      <DailyTimelineView merchantId={merchantId} initialDay={initialDay} />
    </div>
  );
}
