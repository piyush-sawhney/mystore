import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Plus, Repeat, UserRound } from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";

import { api, errorMessage } from "../../api/client";
import { useAuth } from "../../auth/AuthProvider";
import { AdaptiveSheet } from "../../components/ui/AdaptiveSheet";
import { Button } from "../../components/ui/Button";
import { ConfirmButton } from "../../components/ui/ConfirmButton";
import { Segmented, Select, TextArea, TextInput } from "../../components/ui/Field";
import { LoadMore } from "../../components/ui/LoadMore";
import { UndoToast } from "../../components/ui/UndoToast";
import { PageHeader } from "../../components/ui/PageHeader";
import { copy } from "../../lib/copy";
import { hasPermission } from "../../lib/permissions";
import { cn, formatDate } from "../../lib/utils";
import { setParam, useWorkspaceParams } from "../../lib/workspaceParams";
import {
  useCustomerQuery,
  useCustomers,
  useTasks,
  useToday,
  useWorkspace,
  type TaskRow,
} from "./hooks";

function localDateString(date: Date): string {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}

function addDaysToDate(date: string, days: number): string {
  const [year, month, day] = date.split("-").map(Number);
  const result = new Date(year, month - 1, day);
  result.setDate(result.getDate() + days);
  return localDateString(result);
}

function daysBetween(fromYmd: string, toYmd: string): number {
  const [fy, fm, fd] = fromYmd.split("-").map(Number);
  const [ty, tm, td] = toYmd.split("-").map(Number);
  return Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86_400_000);
}

type TaskScope = "all" | "mine";
type TaskStatus = "open" | "completed";
type GroupKey = "overdue" | "today" | "upcoming" | "nodate";

const GROUP_LABELS: Record<GroupKey, string> = {
  overdue: "Overdue",
  today: "Today",
  upcoming: "Upcoming",
  nodate: "No date",
};

function groupOf(task: TaskRow, today: string): GroupKey {
  if (!task.due_date) return "nodate";
  if (task.due_date < today) return "overdue";
  if (task.due_date === today) return "today";
  return "upcoming";
}

/** Relative due label + tone: "Overdue · 1 Dec", "Due today", "Tomorrow", … */
function dueMeta(task: TaskRow, today: string): { text: string; className: string } {
  if (!task.due_date) return { text: "No date", className: "text-ink-secondary" };
  const diff = daysBetween(today, task.due_date);
  if (diff < 0)
    return {
      text: `Overdue${diff < -1 ? ` ${-diff}d` : ""} · ${formatDate(task.due_date)}`,
      className: "font-medium text-danger-700",
    };
  if (diff === 0) return { text: "Due today", className: "font-medium text-attention-700" };
  if (diff === 1) return { text: `Tomorrow · ${formatDate(task.due_date)}`, className: "text-ink-secondary" };
  return { text: formatDate(task.due_date), className: "text-ink-secondary" };
}

/** Lightweight total for the scope/status labels (limit=1, only `total` is read). */
function useTaskTotal(merchantId: string, scope: TaskScope, status: TaskStatus) {
  return useQuery({
    queryKey: ["task-total", merchantId, scope, status],
    enabled: Boolean(merchantId),
    queryFn: async () => {
      const { data, error } = await api.GET("/api/v1/m/{merchant_id}/tasks", {
        params: {
          path: { merchant_id: merchantId },
          query: { status, scope, limit: 1, offset: 0 },
        },
      });
      if (error) throw error;
      return (data as { total: number }).total;
    },
  });
}

const REPEAT_OPTIONS = [
  { value: "none", label: "Does not repeat" },
  { value: "daily", label: "Daily" },
  { value: "weekly", label: "Weekly" },
  { value: "monthly", label: "Monthly" },
  { value: "quarterly", label: "Quarterly" },
  { value: "yearly", label: "Yearly" },
] as const;

export function TasksPage() {
  const { merchantId } = useWorkspace();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const { params, update } = useWorkspaceParams();
  const scope: TaskScope = params.get("scope") === "mine" ? "mine" : "all";
  const setScope = (value: TaskScope) =>
    update((next) => setParam(next, "scope", value === "all" ? null : value));
  const status: TaskStatus = params.get("status") === "completed" ? "completed" : "open";
  const setStatus = (value: TaskStatus) =>
    update((next) => setParam(next, "status", value === "open" ? null : value));

  // Everyone/Mine only means something once the shop has more than one
  // member; for a single-member shop the toggle is hidden and every task
  // is simply "all" (which the backend scopes identically anyway).
  const team = useQuery({
    queryKey: ["team", merchantId],
    enabled: Boolean(merchantId),
    queryFn: async () => {
      const { data, error } = await api.GET("/api/v1/m/{merchant_id}/team", {
        params: { path: { merchant_id: merchantId } },
      });
      if (error) throw error;
      return data as unknown as { members: TeamMember[] };
    },
  });
  const hasTeam = (team.data?.members.length ?? 0) > 1;
  const effectiveScope: TaskScope = hasTeam ? scope : "all";

  const { data, isLoading, hasNext, loadingMore, loadMore } = useTasks(
    merchantId,
    effectiveScope,
    status,
  );
  const todayQueue = useToday(merchantId);
  const today = todayQueue.data?.date ?? localDateString(new Date());
  const allOpenTotal = useTaskTotal(merchantId, "all", "open");
  const mineOpenTotal = useTaskTotal(merchantId, "mine", "open");
  const allDoneTotal = useTaskTotal(merchantId, "all", "completed");
  const mineDoneTotal = useTaskTotal(merchantId, "mine", "completed");
  const doneTotal = effectiveScope === "mine" ? mineDoneTotal.data : allDoneTotal.data;
  const openTotal = effectiveScope === "mine" ? mineOpenTotal.data : allOpenTotal.data;

  const [sheetTask, setSheetTask] = useState<TaskRow | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [toast, setToast] = useState<{ message: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");

  const openCreate = () => {
    setSheetTask(null);
    setSheetOpen(true);
  };
  const openEdit = (task: TaskRow) => {
    setSheetTask(task);
    setSheetOpen(true);
  };

  const complete = async (task: TaskRow) => {
    setBusy(task.id);
    setError("");
    try {
      const { error: apiError } = await api.POST("/api/v1/m/{merchant_id}/tasks/{task_id}/complete", {
        params: { path: { merchant_id: merchantId, task_id: task.id } },
      });
      if (apiError) throw apiError;
      setToast({
        message: task.repeat_cycle !== "none" ? "Task done • next one is set" : "Task done",
      });
      await queryClient.invalidateQueries();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const snooze = async (task: TaskRow, days: number) => {
    setBusy(task.id);
    setError("");
    try {
      const { error: apiError } = await api.POST(
        "/api/v1/m/{merchant_id}/tasks/{task_id}/snooze",
        {
          params: { path: { merchant_id: merchantId, task_id: task.id } },
          body: { due_date: addDaysToDate(today, days) },
        },
      );
      if (apiError) throw apiError;
      setToast({ message: "Task moved" });
      await queryClient.invalidateQueries();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const items = data?.items ?? [];
  const groups = useMemo(() => {
    if (status !== "open") return null;
    const order: GroupKey[] = ["overdue", "today", "upcoming", "nodate"];
    return order
      .map((key) => ({ key, tasks: items.filter((task) => groupOf(task, today) === key) }))
      .filter((group) => group.tasks.length > 0);
  }, [items, status, today]);

  const emptyTitle =
    status === "completed"
      ? "Nothing done yet"
      : effectiveScope === "mine"
        ? "Nothing for you right now"
        : copy.empty.tasks.title;
  const emptyBody =
    status === "completed"
      ? "Completed tasks will collect here."
      : effectiveScope === "mine"
        ? "No open tasks are assigned to you or unassigned."
        : copy.empty.tasks.body;

  const renderTaskCard = (task: TaskRow) => {
    const due = dueMeta(task, today);
    const isDone = status === "completed";
    return (
      <div className="spatial-card rounded-2xl p-2 shadow-e3">
        <div className="flex items-start gap-2 pl-1">
          {isDone ? (
            <span
              aria-hidden="true"
              className="mt-0.5 grid h-11 w-11 shrink-0 place-items-center rounded-full bg-positive-50 text-positive-700"
            >
              <Check className="h-5 w-5" />
            </span>
          ) : (
            <button
              aria-label={`Complete ${task.title}`}
              disabled={busy === task.id}
              onClick={() => void complete(task)}
              className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-border-strong text-ink-muted hover:border-positive-700 hover:text-positive-700 disabled:opacity-60"
            >
              <Check className="h-5 w-5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => openEdit(task)}
            aria-label={`Edit ${task.title}`}
            className="min-w-0 flex-1 py-1 text-left"
          >
            <p className="line-clamp-2 text-[15px] font-medium">{task.title}</p>
            {task.notes ? (
              <p className="mt-0.5 line-clamp-2 text-[13px] text-ink-secondary">{task.notes}</p>
            ) : null}
            <p className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[13px]">
              <span className={due.className}>
                {isDone && task.completed_at
                  ? `Done ${formatDate(task.completed_at)}`
                  : due.text}
              </span>
              {task.priority === "high" ? (
                <span className="rounded-full bg-danger-50 px-2 py-0.5 text-[11px] font-semibold text-danger-700">
                  High priority
                </span>
              ) : null}
              {task.repeat_cycle !== "none" ? (
                <span className="inline-flex items-center gap-0.5 text-ink-secondary">
                  <Repeat className="h-3 w-3" />{" "}
                  {REPEAT_OPTIONS.find((o) => o.value === task.repeat_cycle)?.label ??
                    task.repeat_cycle}
                </span>
              ) : null}
              {task.assigned_to_user_id ? (
                <span className="text-ink-secondary">
                  {user && task.assigned_to_user_id === user.id ? "Assigned to me" : "Assigned"}
                </span>
              ) : null}
            </p>
          </button>
        </div>
        {task.customer_id ? (
          <div className="mt-1 pl-3">
            <Link
              to={`/app/customers?customer=${task.customer_id}`}
              className="inline-flex min-h-8 items-center gap-1 rounded-full bg-surface-subtle px-2.5 text-[12px] font-medium text-ink-secondary hover:text-brand-700"
            >
              <UserRound className="h-3.5 w-3.5" /> View customer
            </Link>
          </div>
        ) : null}
        {!isDone && (!task.due_date || task.due_date <= today) ? (
          <div className="mt-1 flex justify-end gap-1">
            {[
              { label: "Later today", days: 0 },
              { label: "Tomorrow", days: 1 },
              { label: "Next week", days: 7 },
            ].map((choice) => (
              <button
                key={choice.label}
                type="button"
                aria-label={`Snooze ${task.title} until ${choice.label.toLowerCase()}`}
                disabled={busy === task.id}
                onClick={() => void snooze(task, choice.days)}
                className="min-h-9 rounded-lg px-2 text-xs font-medium text-brand-700 hover:bg-brand-50 disabled:opacity-50"
              >
                {choice.label}
              </button>
            ))}
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <div className="space-y-3">
      <PageHeader
        title="Tasks"
        actions={
          <Button leading={<Plus className="h-4 w-4" />} onClick={openCreate}>
            Reminder
          </Button>
        }
      />

      {hasTeam ? (
        <Segmented
          value={scope}
          onChange={(value) => setScope(value)}
          options={[
            {
              value: "all",
              label: `Everyone${allOpenTotal.data != null ? ` (${allOpenTotal.data})` : ""}`,
            },
            {
              value: "mine",
              label: `Mine${mineOpenTotal.data != null ? ` (${mineOpenTotal.data})` : ""}`,
            },
          ]}
        />
      ) : null}

      <div className="flex gap-2" role="group" aria-label="Task status">
        {(
          [
            { value: "open", label: "Open", count: openTotal ?? data?.total },
            { value: "completed", label: "Done", count: doneTotal },
          ] as const
        ).map((chip) => (
          <button
            key={chip.value}
            type="button"
            aria-pressed={status === chip.value}
            onClick={() => setStatus(chip.value)}
            className={
              status === chip.value
                ? "spatial-chip min-h-11 shrink-0 rounded-full bg-brand-50 px-3.5 text-[13px] font-medium text-brand-700 ring-1 ring-brand-200"
                : "spatial-chip min-h-11 shrink-0 rounded-full border border-border-subtle bg-surface px-3.5 text-[13px] text-ink-secondary"
            }
          >
            {chip.label}
            {chip.count != null ? ` (${chip.count})` : ""}
          </button>
        ))}
      </div>

      {isLoading ? (
        <div className="space-y-2" aria-label="Loading tasks">
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="h-[76px] animate-pulse spatial-card rounded-2xl"
            />
          ))}
        </div>
      ) : null}

      {!isLoading && items.length === 0 && !hasNext ? (
        <div className="spatial-card rounded-2xl p-6 text-center shadow-e3">
          <p className="text-base font-semibold">{emptyTitle}</p>
          <p className="mt-1 text-[15px] text-ink-secondary">{emptyBody}</p>
          {status === "open" ? (
            <Button className="mt-4" onClick={openCreate}>
              {copy.empty.tasks.cta}
            </Button>
          ) : null}
        </div>
      ) : null}

      {error ? (
        <p className="spatial-banner rounded-xl bg-danger-50 border-danger-200 px-3 py-2 text-[13px] text-danger-700">{error}</p>
      ) : null}

      {groups ? (
        <div className="space-y-4">
          {groups.map((group) => (
            <div key={group.key} className="space-y-2">
              <h3
                className={cn(
                  "px-1 text-[13px] font-semibold",
                  group.key === "overdue" ? "text-danger-700" : "text-ink-secondary",
                )}
              >
                {GROUP_LABELS[group.key]} ({group.tasks.length})
              </h3>
              <ul className="space-y-2">
                {group.tasks.map((task) => (
                  <li key={task.id}>{renderTaskCard(task)}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      ) : items.length ? (
        <ul className="space-y-2">
          {items.map((task) => (
            <li key={task.id}>{renderTaskCard(task)}</li>
          ))}
        </ul>
      ) : null}

      <LoadMore
        shown={items.length}
        total={data?.total ?? 0}
        hasNext={Boolean(hasNext)}
        loading={loadingMore}
        onLoadMore={loadMore}
      />

      <TaskSheet
        task={sheetTask}
        open={sheetOpen}
        today={today}
        onOpenChange={setSheetOpen}
        onSaved={(message) => setToast({ message })}
      />
      <UndoToast state={toast} onDismiss={() => setToast(null)} duration={3200} />
    </div>
  );
}

interface TeamMember {
  user_id: string;
  full_name: string;
}

/**
 * Add / edit one reminder. The form body is a separate component so its
 * customer/team queries only run while the sheet is open (Radix mounts
 * sheet children on open).
 */
function TaskSheet({
  task,
  open,
  today,
  onOpenChange,
  onSaved,
}: {
  task: TaskRow | null;
  open: boolean;
  today: string;
  onOpenChange: (open: boolean) => void;
  onSaved: (message: string) => void;
}) {
  return (
    <AdaptiveSheet
      open={open}
      onOpenChange={onOpenChange}
      title={task ? "Edit reminder" : "Add Reminder"}
    >
      {open ? (
        <TaskForm
          key={task?.id ?? "new"}
          task={task}
          today={today}
          onClose={() => onOpenChange(false)}
          onSaved={onSaved}
        />
      ) : null}
    </AdaptiveSheet>
  );
}

function TaskForm({
  task,
  today,
  onClose,
  onSaved,
}: {
  task: TaskRow | null;
  today: string;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const { merchantId } = useWorkspace();
  const { membership } = useAuth();
  const queryClient = useQueryClient();
  const isEdit = task !== null;
  const [title, setTitle] = useState(task?.title ?? "");
  const [notes, setNotes] = useState(task?.notes ?? "");
  const [dueDate, setDueDate] = useState(task?.due_date ?? "");
  const [priority, setPriority] = useState<"normal" | "high">(
    task?.priority === "high" ? "high" : "normal",
  );
  const [repeat, setRepeat] = useState<string>(task?.repeat_cycle ?? "none");
  const [customerId, setCustomerId] = useState(task?.customer_id ?? "");
  const [customerSearch, setCustomerSearch] = useState("");
  const [assigneeId, setAssigneeId] = useState(task?.assigned_to_user_id ?? "");
  const [busy, setBusy] = useState(false);
  const [cancelBusy, setCancelBusy] = useState(false);
  const [error, setError] = useState("");

  const canAssign = hasPermission(membership, "tasks.team.manage");
  const team = useQuery({
    queryKey: ["team", merchantId],
    enabled: canAssign,
    queryFn: async () => {
      const { data, error: apiError } = await api.GET("/api/v1/m/{merchant_id}/team", {
        params: { path: { merchant_id: merchantId } },
      });
      if (apiError) throw apiError;
      return data as unknown as { members: TeamMember[] };
    },
  });
  const customers = useCustomers(merchantId, customerSearch, "all", "recent");
  const { data: linkedCustomer } = useCustomerQuery(merchantId, task?.customer_id ?? null);
  const customerOptions = customers.data?.items ?? [];
  const linkedOption =
    linkedCustomer && !customerOptions.some((c) => c.id === linkedCustomer.id)
      ? [linkedCustomer]
      : [];

  const repeatNeedsDue = repeat !== "none" && !dueDate;
  const canSave = Boolean(title.trim()) && !repeatNeedsDue && !busy && !cancelBusy;

  const save = async () => {
    setBusy(true);
    setError("");
    try {
      const body = {
        title: title.trim(),
        notes: notes || null,
        due_date: dueDate || null,
        priority,
        repeat_cycle: repeat as
          | "none"
          | "daily"
          | "weekly"
          | "monthly"
          | "quarterly"
          | "yearly",
        // Nulls are dropped by the API's exclude_none patches, so only a
        // newly chosen link/assignee is sent — existing links stay put.
        ...(customerId ? { customer_id: customerId } : {}),
        ...(canAssign && assigneeId ? { assigned_to_user_id: assigneeId } : {}),
      };
      const { error: apiError } = isEdit
        ? await api.PATCH("/api/v1/m/{merchant_id}/tasks/{task_id}", {
            params: { path: { merchant_id: merchantId, task_id: task.id } },
            body,
          })
        : await api.POST("/api/v1/m/{merchant_id}/tasks", {
            params: { path: { merchant_id: merchantId } },
            body,
          });
      if (apiError) throw apiError;
      onClose();
      onSaved(isEdit ? "Reminder saved" : "Reminder added");
      await queryClient.invalidateQueries();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const cancelTask = async () => {
    if (!task) return;
    setCancelBusy(true);
    setError("");
    try {
      const { error: apiError } = await api.POST(
        "/api/v1/m/{merchant_id}/tasks/{task_id}/cancel",
        { params: { path: { merchant_id: merchantId, task_id: task.id } }, body: {} },
      );
      if (apiError) throw apiError;
      onClose();
      onSaved("Task cancelled");
      await queryClient.invalidateQueries();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setCancelBusy(false);
    }
  };

  const duePresets = [
    { label: "No date", value: "" },
    { label: "Today", value: today },
    { label: "Tomorrow", value: addDaysToDate(today, 1) },
    { label: "Next week", value: addDaysToDate(today, 7) },
  ];

  return (
    <div className="space-y-3 pb-2">
      <TextInput
        label="What to remember?"
        autoFocus
        placeholder="Call Sharma ji about Diwali order"
        value={title}
        onChange={(event) => setTitle(event.target.value)}
      />
      <div>
        <p className="mb-1 text-[13px] font-medium text-ink-secondary">Due</p>
        <div className="flex flex-wrap gap-1.5">
          {duePresets.map((preset) => (
            <button
              key={preset.label}
              type="button"
              aria-pressed={dueDate === preset.value}
              onClick={() => setDueDate(preset.value)}
              className={
                dueDate === preset.value
                  ? "spatial-chip min-h-11 rounded-full bg-brand-50 px-3 text-[12px] font-medium text-brand-700 ring-1 ring-brand-200"
                  : "spatial-chip min-h-11 rounded-full border border-border-subtle px-3 text-[12px] text-ink-secondary"
              }
            >
              {preset.label}
            </button>
          ))}
        </div>
        <div className="mt-2">
          <TextInput
            label="Due date"
            type="date"
            value={dueDate}
            onChange={(event) => setDueDate(event.target.value)}
          />
        </div>
      </div>
      <Select
        label="Repeat"
        hint={repeatNeedsDue ? "Repeating tasks need a due date" : undefined}
        value={repeat}
        onChange={(event) => setRepeat(event.target.value)}
      >
        {REPEAT_OPTIONS.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </Select>
      <Segmented
        label="Priority"
        value={priority}
        onChange={(value) => setPriority(value)}
        options={[
          { value: "normal", label: "Normal" },
          { value: "high", label: "High" },
        ]}
      />
      <div className="space-y-2">
        <TextInput
          label="Link a customer"
          hint="optional"
          placeholder="Search name or phone"
          value={customerSearch}
          onChange={(event) => setCustomerSearch(event.target.value)}
        />
        <Select
          aria-label="Customer"
          value={customerId}
          onChange={(event) => setCustomerId(event.target.value)}
        >
          <option value="">No customer</option>
          {[...linkedOption, ...customerOptions].map((customer) => (
            <option key={customer.id} value={customer.id}>
              {customer.name}
              {customer.phone ? ` · ${customer.phone}` : ""}
            </option>
          ))}
        </Select>
      </div>
      {canAssign && (team.data?.members.length ?? 0) > 1 ? (
        <Select
          label="Assigned to"
          hint="optional"
          value={assigneeId}
          onChange={(event) => setAssigneeId(event.target.value)}
        >
          <option value="">Anyone</option>
          {(team.data?.members ?? []).map((member) => (
            <option key={member.user_id} value={member.user_id}>
              {member.full_name}
            </option>
          ))}
        </Select>
      ) : null}
      <TextArea
        label="Notes"
        hint="optional"
        value={notes}
        onChange={(event) => setNotes(event.target.value)}
      />
      {error ? (
        <p role="alert" className="spatial-banner rounded-xl bg-danger-50 border-danger-200 px-3 py-2 text-[13px] text-danger-700">
          {error}
        </p>
      ) : null}
      <Button className="w-full" size="lg" loading={busy} disabled={!canSave} onClick={() => void save()}>
        {isEdit ? "Save changes" : "Save"}
      </Button>
      {isEdit ? (
        <div className="border-t border-border-subtle pt-3">
          <ConfirmButton
            variant="danger"
            className="w-full"
            loading={cancelBusy}
            disabled={busy}
            confirmLabel="Tap again to cancel this task"
            onConfirm={() => void cancelTask()}
          >
            Cancel this task
          </ConfirmButton>
          <p className="mt-1.5 text-center text-xs text-ink-muted">
            Cancelled tasks leave the open list straight away.
          </p>
        </div>
      ) : null}
    </div>
  );
}
