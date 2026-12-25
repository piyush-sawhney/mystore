import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { api, errorMessage } from "../../../api/client";
import { Button } from "../../../components/ui/Button";
import { ConfirmButton } from "../../../components/ui/ConfirmButton";
import { TextInput } from "../../../components/ui/Field";

interface ScheduleRowData {
  id: string;
  name: string;
  max_capacity: number;
  slot_step_minutes: number;
  is_active: boolean;
}

export function SchedulesManager({ merchantId }: { merchantId: string }) {
  const queryClient = useQueryClient();
  const [newName, setNewName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const resources = useQuery({
    queryKey: ["resources", merchantId],
    queryFn: async () => {
      const { data, error: apiError } = await api.GET("/api/v1/m/{merchant_id}/resources", {
        params: { path: { merchant_id: merchantId } },
      });
      if (apiError) throw apiError;
      return data as unknown as ScheduleRowData[];
    },
  });

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["resources", merchantId] });

  const add = async () => {
    const name = newName.trim();
    if (!name) return;
    setBusy(true);
    setError("");
    try {
      const { error: apiError } = await api.POST("/api/v1/m/{merchant_id}/resources", {
        params: { path: { merchant_id: merchantId } },
        body: { name, max_capacity: 1, slot_step_minutes: 15 },
      });
      if (apiError) throw apiError;
      setNewName("");
      await refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2 border-t border-border-subtle pt-3">
      <p className="text-[13px] font-medium text-ink-secondary">Appointment books</p>
      <p className="text-xs text-ink-muted">
        One appointment book is enough for most shops. Add more when services run in parallel
        (for example two staff taking appointments at once).
      </p>
      {(resources.data ?? []).map((resource) => (
        <ScheduleRow
          key={resource.id}
          merchantId={merchantId}
          resource={resource}
          onChanged={() => void refresh()}
        />
      ))}
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <TextInput
            label="New appointment book"
            placeholder="Second chair, Lab room…"
            className="h-10"
            value={newName}
            onChange={(event) => setNewName(event.target.value)}
          />
        </div>
        <Button
          variant="secondary"
          className="h-10 min-h-10 shrink-0"
          loading={busy}
          disabled={!newName.trim()}
          onClick={() => void add()}
        >
          Add
        </Button>
      </div>
      {error ? (
        <p className="spatial-banner rounded-xl bg-danger-50 border-danger-200 px-3 py-2 text-[13px] text-danger-700">{error}</p>
      ) : null}
    </div>
  );
}

function ScheduleRow({
  merchantId,
  resource,
  onChanged,
}: {
  merchantId: string;
  resource: ScheduleRowData;
  onChanged: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(resource.name);
  const [capacity, setCapacity] = useState(String(resource.max_capacity));
  const [step, setStep] = useState(String(resource.slot_step_minutes));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const save = async () => {
    setBusy(true);
    setError("");
    try {
      const { error: apiError } = await api.PATCH(
        "/api/v1/m/{merchant_id}/resources/{resource_id}",
        {
          params: { path: { merchant_id: merchantId, resource_id: resource.id } },
          body: {
            name: name.trim() || resource.name,
            max_capacity: Math.max(1, Number(capacity) || 1),
            slot_step_minutes: Number(step) || 15,
          },
        },
      );
      if (apiError) throw apiError;
      setOpen(false);
      onChanged();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const deactivate = async () => {
    setBusy(true);
    setError("");
    try {
      const { error: apiError } = await api.DELETE(
        "/api/v1/m/{merchant_id}/resources/{resource_id}",
        { params: { path: { merchant_id: merchantId, resource_id: resource.id } } },
      );
      if (apiError) throw apiError;
      onChanged();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="spatial-card rounded-xl px-3 py-2">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-[14px] font-medium">{resource.name}</span>
        <span className="shrink-0 text-[11px] text-ink-muted">
          {resource.max_capacity} at once · {resource.slot_step_minutes} min step
        </span>
        <button
          type="button"
          className="shrink-0 text-[12px] text-brand-600 underline"
          onClick={() => setOpen((value) => !value)}
        >
          {open ? "Close" : "Edit"}
        </button>
      </div>
      {open ? (
        <div className="mt-2 space-y-2">
          <TextInput
            label="Name"
            className="h-9"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <div className="grid grid-cols-2 gap-2">
            <TextInput
              label="Capacity at once"
              inputMode="numeric"
              className="h-9"
              value={capacity}
              onChange={(event) => setCapacity(event.target.value)}
            />
            <TextInput
              label="Slot step (min)"
              inputMode="numeric"
              className="h-9"
              value={step}
              onChange={(event) => setStep(event.target.value)}
            />
          </div>
          <div className="flex gap-2">
            <Button
              variant="secondary"
              className="h-9 min-h-9 flex-1 text-[13px]"
              loading={busy}
              onClick={() => void save()}
            >
              Save appointment book
            </Button>
            <ConfirmButton
              variant="danger"
              className="h-9 min-h-9 text-[13px]"
              confirmLabel="Tap again"
              disabled={busy}
              onConfirm={() => void deactivate()}
            >
              Remove
            </ConfirmButton>
          </div>
        </div>
      ) : null}
      {error ? <p className="mt-1 text-[12px] text-danger-700">{error}</p> : null}
    </div>
  );
}
