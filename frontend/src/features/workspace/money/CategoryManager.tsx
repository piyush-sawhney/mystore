import { useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";

import { api, errorMessage } from "../../../api/client";
import { useAuth } from "../../../auth/AuthProvider";
import { AdaptiveSheet } from "../../../components/ui/AdaptiveSheet";
import { Button } from "../../../components/ui/Button";
import { ConfirmButton } from "../../../components/ui/ConfirmButton";
import { Segmented, Select, TextInput } from "../../../components/ui/Field";
import { hasPermission, moneyPermissions } from "../../../lib/permissions";
import { useMoneyCategories } from "./queries";
import type { MoneyCategory } from "./types";

const KIND_LABELS: Record<string, string> = {
  operating: "Running cost",
  inventory_purchase: "Stock purchase",
  non_operating: "Personal (owner)",
};

const ENTRY_TYPE_LABELS: Record<"expense" | "other_income", string> = {
  expense: "Expenses",
  other_income: "Payment Received",
};

/**
 * Categories sheet opened from Money. This is the only place to add, hide,
 * resume or delete the buckets used by the expense and money-in forms.
 */
export function CategoriesSheet({
  open,
  onOpenChange,
  merchantId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  merchantId: string;
}) {
  const queryClient = useQueryClient();
  const { membership } = useAuth();
  const categories = useMoneyCategories(merchantId);
  const canManagePersonal = hasPermission(membership, moneyPermissions.nonOperatingManage);
  const [adding, setAdding] = useState(false);
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");
  const [showPaused, setShowPaused] = useState(false);
  const [listType, setListType] = useState<"expense" | "other_income">("expense");
  const [entryType, setEntryType] = useState<"expense" | "other_income">("expense");
  const [name, setName] = useState("");
  const [kind, setKind] = useState<"operating" | "inventory_purchase" | "non_operating">(
    "operating",
  );
  const [addBusy, setAddBusy] = useState(false);
  const [addError, setAddError] = useState("");

  const resetAddForm = () => {
    setName("");
    setKind("operating");
    setAddError("");
  };

  const handleOpenChange = (next: boolean) => {
    if (!next) {
      setAdding(false);
      resetAddForm();
      setError("");
    }
    onOpenChange(next);
  };

  const allRows = [...(categories.data ?? [])].sort(
    (a, b) =>
      a.entry_type.localeCompare(b.entry_type) ||
      (a.sort_order ?? 0) - (b.sort_order ?? 0) ||
      a.name.localeCompare(b.name),
  );
  const rowsFor = (type: "expense" | "other_income") =>
    allRows.filter((category) => category.entry_type === type);
  const listRows = rowsFor(listType);
  const pausedCount = listRows.filter((category) => category.is_active === false).length;
  const rows = showPaused
    ? listRows
    : listRows.filter((category) => category.is_active !== false);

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

  const create = async () => {
    setAddBusy(true);
    setAddError("");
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
      const createdType = entryType;
      resetAddForm();
      setAdding(false);
      setListType(createdType);
      setShowPaused(false);
      await queryClient.invalidateQueries({ queryKey: ["money-categories", merchantId] });
    } catch (err) {
      setAddError(errorMessage(err));
    } finally {
      setAddBusy(false);
    }
  };

  return (
    <AdaptiveSheet
      open={open}
      onOpenChange={handleOpenChange}
      title={adding ? "New category" : "Categories"}
      description={
        adding
          ? entryType === "expense"
            ? "Add an expense category."
            : "Add a Payment Received category."
          : "Expenses and Payment Received have separate category lists. Changes show up in the Expenses and Payment Received forms right away."
      }
      footer={
        adding ? (
          <div className="flex gap-2">
            <Button
              variant="secondary"
              className="flex-1"
              disabled={addBusy}
              onClick={() => {
                setAdding(false);
                resetAddForm();
                setEntryType(listType);
              }}
            >
              Back
            </Button>
            <Button
              className="flex-1"
              loading={addBusy}
              disabled={!name.trim()}
              onClick={() => void create()}
            >
              Save
            </Button>
          </div>
        ) : (
          <Button
            className="w-full"
            size="lg"
            leading={<Plus className="h-4 w-4" />}
            onClick={() => {
              resetAddForm();
              setEntryType(listType);
              setAdding(true);
            }}
          >
            New {listType === "expense" ? "expense" : "Payment Received"} category
          </Button>
        )
      }
    >
      {adding ? (
        <div className="space-y-3">
          <Segmented
            options={[
              { value: "expense", label: "Expenses" },
              { value: "other_income", label: "Payment Received" },
            ]}
            value={entryType}
            onChange={(next) => {
              setEntryType(next);
              if (next === "other_income" && kind === "inventory_purchase") {
                setKind("operating");
              }
            }}
          />
          <TextInput
            label="Name"
            autoFocus
            placeholder="Enter category name"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <Select
            label="What is it?"
            value={kind}
            onChange={(event) => setKind(event.target.value as typeof kind)}
          >
            <option value="operating">Running cost</option>
            {entryType === "expense" ? (
              <option value="inventory_purchase">Stock purchase</option>
            ) : null}
            {canManagePersonal ? (
              <option value="non_operating">Personal (owner)</option>
            ) : null}
          </Select>
          {addError ? (
            <p
              role="alert"
              className="spatial-banner rounded-xl bg-danger-50 border-danger-200 px-3 py-2 text-[13px] text-danger-700"
            >
              {addError}
            </p>
          ) : null}
        </div>
      ) : (
        <>
          <Segmented
            ariaLabel="Category direction"
            options={[
              {
                value: "expense",
                label: `${ENTRY_TYPE_LABELS.expense} (${rowsFor("expense").length})`,
              },
              {
                value: "other_income",
                label: `${ENTRY_TYPE_LABELS.other_income} (${rowsFor("other_income").length})`,
              },
            ]}
            value={listType}
            onChange={(next) => {
              setListType(next);
              setShowPaused(false);
            }}
          />
          {error ? (
            <p
              role="alert"
              className="spatial-banner mb-2 mt-2 rounded-xl bg-danger-50 border-danger-200 px-3 py-2 text-[13px] text-danger-700"
            >
              {error}
            </p>
          ) : null}
          {categories.isLoading ? (
            <p className="mt-2 text-sm text-ink-muted">Loading…</p>
          ) : rows.length === 0 ? (
            <p className="mt-3 text-[15px] text-ink-secondary">
              {listRows.length === 0
                ? `No ${listType === "expense" ? "expense" : "Payment Received"} categories yet. Add one so this direction is easy to read later.`
                : "All categories in this list are paused. Resume one to use it again."}
            </p>
          ) : (
            <ul className="mt-2 divide-y divide-border-subtle">
              {rows.map((category) => {
                const active = category.is_active ?? true;
                return (
                  <li key={category.id} className="flex items-center justify-between gap-2 py-2">
                    <div className="min-w-0">
                      <p
                        className={
                          active ? "truncate text-[15px]" : "truncate text-[15px] text-ink-muted"
                        }
                      >
                        {category.name}
                        <span className="ml-1.5 text-xs text-ink-muted">
                          {ENTRY_TYPE_LABELS[category.entry_type as "expense" | "other_income"] ??
                            category.entry_type}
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
        </>
      )}
    </AdaptiveSheet>
  );
}
