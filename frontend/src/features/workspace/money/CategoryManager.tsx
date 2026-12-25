import { useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";

import { api, errorMessage } from "../../../api/client";
import { AdaptiveSheet } from "../../../components/ui/AdaptiveSheet";
import { Button } from "../../../components/ui/Button";
import { ConfirmButton } from "../../../components/ui/ConfirmButton";
import { Segmented, Select, TextInput } from "../../../components/ui/Field";
import { useMoneyCategories } from "./queries";
import type { MoneyCategory } from "./types";

const KIND_LABELS: Record<string, string> = {
  operating: "Running cost",
  inventory_purchase: "Stock purchase",
  non_operating: "Personal (owner)",
};

/** Owner-only list of expense/income buckets, with add and pause/resume. */
export function CategoryManager({ merchantId }: { merchantId: string }) {
  const queryClient = useQueryClient();
  const categories = useMoneyCategories(merchantId);
  const [addOpen, setAddOpen] = useState(false);
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");
  const [showPaused, setShowPaused] = useState(false);

  const allRows = [...(categories.data ?? [])].sort(
    (a, b) =>
      a.entry_type.localeCompare(b.entry_type) ||
      (a.sort_order ?? 0) - (b.sort_order ?? 0) ||
      a.name.localeCompare(b.name),
  );
  const pausedCount = allRows.filter((category) => category.is_active === false).length;
  const rows = showPaused
    ? allRows
    : allRows.filter((category) => category.is_active !== false);

  const toggleActive = async (category: MoneyCategory) => {
    setBusyId(category.id);
    setError("");
    try {
      const { error: apiError } = await api.PATCH(
        "/api/v1/m/{merchant_id}/money/categories/{category_id}",
        {
          params: { path: { merchant_id: merchantId, category_id: category.id } },
          body: { is_active: !(category.is_active ?? true) },
        },
      );
      if (apiError) throw apiError;
      await queryClient.invalidateQueries({ queryKey: ["money-categories", merchantId] });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusyId("");
    }
  };

  const remove = async (category: MoneyCategory) => {
    setBusyId(category.id);
    setError("");
    try {
      const { error: apiError } = await api.DELETE(
        "/api/v1/m/{merchant_id}/money/categories/{category_id}",
        { params: { path: { merchant_id: merchantId, category_id: category.id } } },
      );
      if (apiError) throw apiError;
      await queryClient.invalidateQueries({ queryKey: ["money-categories", merchantId] });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusyId("");
    }
  };

  return (
    <section className="spatial-card rounded-2xl p-4 shadow-e3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="text-base font-semibold">Expense categories</h2>
        <Button
          variant="secondary"
          leading={<Plus className="h-4 w-4" />}
          onClick={() => setAddOpen(true)}
        >
          New
        </Button>
      </div>
      <p className="mb-2 text-[13px] text-ink-secondary">
        Every shop starts with a few common categories. The expense form shows only
        active ones - rename, pause or add your own here.
      </p>
      {error ? (
        <p className="spatial-banner mb-2 rounded-xl bg-danger-50 border-danger-200 px-3 py-2 text-[13px] text-danger-700">
          {error}
        </p>
      ) : null}
      {rows.length === 0 ? (
        <p className="text-[15px] text-ink-secondary">
          {allRows.length === 0
            ? "No categories yet. Add one so expenses are easy to read later."
            : "All categories are paused. Resume one to use it again."}
        </p>
      ) : (
        <ul className="divide-y divide-border-subtle">
          {rows.map((category) => {
            const active = category.is_active ?? true;
            return (
              <li key={category.id} className="flex items-center justify-between gap-2 py-2">
                <div className="min-w-0">
                  <p className={active ? "truncate text-[15px]" : "truncate text-[15px] text-ink-muted"}>
                    {category.name}
                    <span className="ml-1.5 text-xs text-ink-muted">
                      {category.entry_type === "expense" ? "out" : "in"}
                    </span>
                  </p>
                  <p className="text-[13px] text-ink-secondary">
                    {KIND_LABELS[category.accounting_kind] ?? category.accounting_kind}
                  </p>
                </div>
                <Button
                  variant="ghost"
                  size="md"
                  className="px-2"
                  loading={busyId === category.id}
                  onClick={() => void toggleActive(category)}
                >
                  {active ? "Hide" : "Show"}
                </Button>
                <ConfirmButton
                  variant="ghost"
                  size="md"
                  className="px-2 text-ink-muted"
                  aria-label={`Delete ${category.name}`}
                  confirmLabel="Sure?"
                  disabled={busyId === category.id}
                  onConfirm={() => void remove(category)}
                >
                  <Trash2 className="h-4 w-4" />
                </ConfirmButton>
              </li>
            );
          })}
        </ul>
      )}
      {pausedCount > 0 ? (
        <button
          type="button"
          className="mt-1 min-h-9 text-[13px] font-medium text-brand-600"
          onClick={() => setShowPaused((current) => !current)}
        >
          {showPaused ? "Hide paused" : `Show paused (${pausedCount})`}
        </button>
      ) : null}
      <AddCategorySheet
        open={addOpen}
        onOpenChange={setAddOpen}
        merchantId={merchantId}
      />
    </section>
  );
}

function AddCategorySheet({
  open,
  onOpenChange,
  merchantId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  merchantId: string;
}) {
  const queryClient = useQueryClient();
  const [entryType, setEntryType] = useState<"expense" | "other_income">("expense");
  const [name, setName] = useState("");
  const [kind, setKind] = useState<"operating" | "inventory_purchase" | "non_operating">(
    "operating",
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      const { error: apiError } = await api.POST(
        "/api/v1/m/{merchant_id}/money/categories",
        {
          params: { path: { merchant_id: merchantId } },
          body: {
            entry_type: entryType,
            name: name.trim(),
            accounting_kind:
              entryType === "other_income" && kind === "inventory_purchase"
                ? "operating"
                : kind,
            sort_order: 0,
            is_active: true,
          },
        },
      );
      if (apiError) throw apiError;
      setName("");
      setKind("operating");
      onOpenChange(false);
      await queryClient.invalidateQueries({ queryKey: ["money-categories", merchantId] });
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
      title="New category"
      footer={
        <Button
          className="w-full"
          size="lg"
          loading={busy}
          disabled={!name.trim()}
          onClick={() => void submit()}
        >
          Save
        </Button>
      }
    >
      <div className="space-y-3">
        <Segmented
          options={[
            { value: "expense", label: "Money out" },
            { value: "other_income", label: "Money in" },
          ]}
          value={entryType}
          onChange={setEntryType}
        />
        <TextInput
          label="Name"
          autoFocus
          placeholder="Rent, Stock, Delivery…"
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <Select label="What is it?" value={kind} onChange={(event) => setKind(event.target.value as typeof kind)}>
          <option value="operating">Running cost</option>
          {entryType === "expense" ? (
            <option value="inventory_purchase">Stock purchase</option>
          ) : null}
          <option value="non_operating">Personal (owner)</option>
        </Select>
        {error ? (
          <p className="spatial-banner rounded-xl bg-danger-50 border-danger-200 px-3 py-2 text-[13px] text-danger-700">
            {error}
          </p>
        ) : null}
      </div>
    </AdaptiveSheet>
  );
}
