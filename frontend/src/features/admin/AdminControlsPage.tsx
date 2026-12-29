import { RefreshCw } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/Button";
import { ConfirmButton } from "../../components/ui/ConfirmButton";
import { TextInput } from "../../components/ui/Field";
import { PageHeader } from "../../components/ui/PageHeader";
import { StatusBadge } from "../../components/ui/StatusBadge";
import { formatDateTime } from "../../lib/utils";
import {
  AdminCard,
  AdminError,
  AdminSpinner,
  Feedback,
  FormError,
  InfoRow,
} from "./adminUi";
import { useAdminControls, useSetPlatformControl } from "./queries";
import type { AdminPlatformControl } from "./types";

const CONTROL_COPY: Record<
  string,
  { title: string; description: string; onHint: string; offHint: string }
> = {
  upi_on_bills: {
    title: "UPI on bills",
    description:
      "When off, UPI QR codes and payment links are hidden from every customer bill and payment reminder. Each shop's own UPI settings are preserved and return when this is switched back on.",
    onHint: "UPI QR codes and links are currently allowed on bills.",
    offHint: "UPI QR codes and links are currently switched off on all bills.",
  },
};

export function AdminControlsPage() {
  const { data, error, isLoading, refetch } = useAdminControls();

  return (
    <div className="space-y-3">
      <PageHeader
        title="Controls"
        subtitle="Platform-wide emergency switches. Every change needs a reason and is audited."
        actions={
          <Button variant="secondary" onClick={() => void refetch()}>
            <RefreshCw className="h-4 w-4" />
            Refresh
          </Button>
        }
      />
      {isLoading ? (
        <AdminSpinner />
      ) : error || !data ? (
        <AdminError error={error} onRetry={() => void refetch()} />
      ) : (
        <div className="space-y-3">
          {data.map((control) => (
            <ControlCard key={control.key} control={control} />
          ))}
        </div>
      )}
    </div>
  );
}

function ControlCard({ control }: { control: AdminPlatformControl }) {
  const [reason, setReason] = useState("");
  const [feedback, setFeedback] = useState<string | null>(null);
  const mutation = useSetPlatformControl();
  const meta = CONTROL_COPY[control.key] ?? {
    title: control.key.replace(/_/g, " "),
    description: "Platform runtime switch.",
    onHint: "This control is on.",
    offHint: "This control is off.",
  };
  const nextEnabled = !control.enabled;
  const reasonValid = reason.trim().length >= 3;

  const apply = async () => {
    setFeedback(null);
    try {
      await mutation.mutateAsync({
        key: control.key,
        payload: { enabled: nextEnabled, reason: reason.trim() },
      });
      setReason("");
      setFeedback(
        `${meta.title} switched ${nextEnabled ? "on" : "off"}.`,
      );
    } catch {
      /* rendered by FormError */
    }
  };

  return (
    <AdminCard title={meta.title} hint={meta.description}>
      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge
          status={control.enabled ? "active" : "suspended"}
          tone={control.enabled ? "positive" : "danger"}
          label={control.enabled ? "ON" : "OFF"}
        />
        <span className="text-[13px] text-ink-secondary">
          {control.enabled ? meta.onHint : meta.offHint}
        </span>
      </div>

      <div className="mt-3">
        <InfoRow
          label="Last changed"
          value={control.updated_at ? formatDateTime(control.updated_at) : " - "}
        />
        <InfoRow label="Last reason" value={control.reason || " - "} />
      </div>

      <div className="mt-3 max-w-xl space-y-2">
        <TextInput
          label={nextEnabled ? "Reason for switching on" : "Reason for switching off"}
          placeholder="Why is this change needed?"
          maxLength={240}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />
        <div className="flex flex-wrap items-center gap-2">
          <ConfirmButton
            variant={nextEnabled ? "positive" : "danger"}
            confirmLabel={
              nextEnabled ? "Tap again to switch ON" : "Tap again to switch OFF"
            }
            disabled={!reasonValid}
            loading={mutation.isPending}
            onConfirm={() => void apply()}
          >
            {nextEnabled ? "Switch UPI on bills ON" : "Switch UPI on bills OFF"}
          </ConfirmButton>
          {!reasonValid ? (
            <span className="text-[12px] text-ink-muted">
              Enter a reason of at least 3 characters.
            </span>
          ) : null}
        </div>
        <FormError error={mutation.error} />
        <Feedback message={feedback} />
      </div>
    </AdminCard>
  );
}
