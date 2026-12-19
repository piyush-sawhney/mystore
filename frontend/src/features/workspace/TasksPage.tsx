import { useQueryClient } from "@tanstack/react-query";
import { Check, Plus, Repeat } from "lucide-react";
import { useState } from "react";

import { api, errorMessage } from "../../api/client";
import { AdaptiveSheet } from "../../components/ui/AdaptiveSheet";
import { Button } from "../../components/ui/Button";
import { Segmented, TextArea, TextInput } from "../../components/ui/Field";
import { LoadMore } from "../../components/ui/LoadMore";
import { UndoToast } from "../../components/ui/UndoToast";
import { PageHeader } from "../../components/ui/PageHeader";
import { copy } from "../../lib/copy";
import { formatDate } from "../../lib/utils";
import { useTasks, useWorkspace, type TaskRow } from "./hooks";

export function TasksPage() {
  const { merchantId } = useWorkspace();
  const queryClient = useQueryClient();
  const [scope, setScope] = useState<"all" | "mine">("all");
  const { data, isLoading, hasNext, loadingMore, loadMore } = useTasks(merchantId, scope);
  const [addOpen, setAddOpen] = useState(false);
  const [toast, setToast] = useState<{ message: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");

  const complete = async (task: TaskRow) => {
    setBusy(task.id);
    setError("");
    try {
      const { error: apiError } = await api.POST("/api/v1/m/{merchant_id}/tasks/{task_id}/complete", {
        params: { path: { merchant_id: merchantId, task_id: task.id } },
      });
      if (apiError) throw apiError;
      setToast({
        message: task.repeat_cycle !== "none" ? "Task done • next one scheduled" : "Task done",
      });
      await queryClient.invalidateQueries();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-3">
      <PageHeader
        title="Tasks"
        actions={
          <Button leading={<Plus className="h-4 w-4" />} onClick={() => setAddOpen(true)}>
            Reminder
          </Button>
        }
      />

      <Segmented
        value={scope}
        onChange={setScope}
        options={[
          { value: "all", label: "Everyone" },
          { value: "mine", label: "Mine" },
        ]}
      />

      {isLoading ? <p className="text-sm text-ink-muted">Loading…</p> : null}
      {!isLoading && (data?.items.length ?? 0) === 0 && !hasNext ? (
        <div className="rounded-2xl border border-border-subtle bg-surface p-6 text-center shadow-card">
          <p className="text-base font-semibold">{copy.empty.tasks.title}</p>
          <p className="mt-1 text-[15px] text-ink-secondary">{copy.empty.tasks.body}</p>
          <Button className="mt-4" onClick={() => setAddOpen(true)}>
            {copy.empty.tasks.cta}
          </Button>
        </div>
      ) : null}

      {error ? (
        <p className="rounded-xl bg-danger-50 px-3 py-2 text-[13px] text-danger-700">{error}</p>
      ) : null}

      <ul className="space-y-2">
        {data?.items.map((task) => (
          <li
            key={task.id}
            className="flex items-center gap-2 rounded-2xl border border-border-subtle bg-surface p-2 pl-3 shadow-card"
          >
            <button
              aria-label={`Complete ${task.title}`}
              disabled={busy === task.id}
              onClick={() => void complete(task)}
              className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-border-strong text-ink-muted hover:border-positive-700 hover:text-positive-700"
            >
              <Check className="h-5 w-5" />
            </button>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[15px]">{task.title}</p>
              <p className="flex items-center gap-1 text-[13px] text-ink-secondary">
                {task.due_date ? formatDate(task.due_date) : "No date"}
                {task.priority === "high" ? " · High" : ""}
                {task.repeat_cycle !== "none" ? (
                  <span className="inline-flex items-center gap-0.5">
                    <Repeat className="h-3 w-3" /> {task.repeat_cycle}
                  </span>
                ) : null}
              </p>
            </div>
          </li>
        ))}
      </ul>

      <LoadMore
        shown={data?.items.length ?? 0}
        total={data?.total ?? 0}
        hasNext={Boolean(hasNext)}
        loading={loadingMore}
        onLoadMore={loadMore}
      />

      <AddTaskSheet open={addOpen} onOpenChange={setAddOpen} />
      <UndoToast state={toast} onDismiss={() => setToast(null)} duration={3200} />
    </div>
  );
}

function AddTaskSheet({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { merchantId } = useWorkspace();
  const queryClient = useQueryClient();
  const [form, setForm] = useState({
    title: "",
    notes: "",
    due_date: "",
    priority: "normal" as "normal" | "high",
    repeat_cycle: "none",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      const { error: apiError } = await api.POST("/api/v1/m/{merchant_id}/tasks", {
        params: { path: { merchant_id: merchantId } },
        body: {
          title: form.title.trim(),
          notes: form.notes || null,
          due_date: form.due_date || null,
          priority: form.priority,
          repeat_cycle: form.repeat_cycle as "none",
        },
      });
      if (apiError) throw apiError;
      setForm({ title: "", notes: "", due_date: "", priority: "normal", repeat_cycle: "none" });
      onOpenChange(false);
      await queryClient.invalidateQueries();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AdaptiveSheet
      open={open}
      onOpenChange={onOpenChange}
      title="Add Reminder"
      footer={
        <Button className="w-full" size="lg" loading={busy} onClick={() => void submit()}>
          Save
        </Button>
      }
    >
      <div className="space-y-3">
        <TextInput
          label="What to remember?"
          autoFocus
          placeholder="Call Sharma ji about Diwali order"
          value={form.title}
          onChange={(event) => setForm((current) => ({ ...current, title: event.target.value }))}
        />
        <div className="grid grid-cols-2 gap-2">
          <TextInput
            label="Due date"
            type="date"
            value={form.due_date}
            onChange={(event) =>
              setForm((current) => ({ ...current, due_date: event.target.value }))
            }
          />
          <TextInput
            label="Repeat"
            hint="daily/weekly…"
            value={form.repeat_cycle === "none" ? "" : form.repeat_cycle}
            onChange={(event) =>
              setForm((current) => ({
                ...current,
                repeat_cycle: event.target.value || "none",
              }))
            }
          />
        </div>
        <Segmented
          label="Priority"
          value={form.priority}
          onChange={(priority) => setForm((current) => ({ ...current, priority }))}
          options={[
            { value: "normal", label: "Normal" },
            { value: "high", label: "High" },
          ]}
        />
        <TextArea
          label="Notes"
          hint="optional"
          value={form.notes}
          onChange={(event) => setForm((current) => ({ ...current, notes: event.target.value }))}
        />
        {error ? (
          <p className="rounded-xl bg-danger-50 px-3 py-2 text-[13px] text-danger-700">{error}</p>
        ) : null}
      </div>
    </AdaptiveSheet>
  );
}
