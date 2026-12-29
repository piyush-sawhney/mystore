import { useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, Trash2, X } from "lucide-react";
import { useState } from "react";

import { api, errorMessage } from "../../api/client";
import { AdaptiveSheet } from "../../components/ui/AdaptiveSheet";
import { Button } from "../../components/ui/Button";
import { MoneyInput, Segmented, TextInput } from "../../components/ui/Field";
import { SwitchRow } from "../../components/ui/Switches";
import { cn } from "../../lib/utils";
import { formatPaise, paiseToRupees, rupeesToPaise } from "../../lib/money";
import { useGstEnabled, useModifierGroups, useWorkspace, type ModifierGroupListRow } from "./hooks";

interface OptionDraft {
  label: string;
  price: string;
  hsn: string;
  taxRate: string;
  trackStock: boolean;
  stockQty: string;
  lowStock: string;
}

interface GroupDraft {
  name: string;
  multiple: boolean;
  required: boolean;
  maxSelect: string;
  options: OptionDraft[];
}

const emptyOption: OptionDraft = {
  label: "",
  price: "",
  hsn: "",
  taxRate: "",
  trackStock: false,
  stockQty: "",
  lowStock: "",
};

const emptyGroup: GroupDraft = {
  name: "",
  multiple: true,
  required: false,
  maxSelect: "",
  options: [{ ...emptyOption }],
};

function toDraft(group: ModifierGroupListRow | null): GroupDraft {
  if (!group) return { ...emptyGroup, options: [{ ...emptyOption }] };
  return {
    name: group.name,
    multiple: group.selection_type === "multiple",
    required: group.is_required,
    maxSelect: group.max_select ? String(group.max_select) : "",
    options: group.options.length
      ? group.options.map((option) => ({
          label: option.label,
          price:
            option.price_delta_paise != null ? paiseToRupees(option.price_delta_paise) : "",
          hsn: option.hsn_sac_code ?? "",
          taxRate: option.tax_rate_bps ? String(option.tax_rate_bps / 100) : "",
          trackStock: Boolean(option.track_inventory),
          stockQty: option.stock_qty != null ? String(option.stock_qty) : "",
          lowStock:
            option.low_stock_threshold != null ? String(option.low_stock_threshold) : "",
        }))
      : [{ ...emptyOption }],
  };
}


/** Panel behind the "Add-ons" tab: the reusable extras library. */
export function AddonsPanel() {
  const { merchantId } = useWorkspace();
  const gstEnabled = useGstEnabled(merchantId);
  const { data: groups, isLoading } = useModifierGroups(merchantId);
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<ModifierGroupListRow | "new" | null>(null);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [listError, setListError] = useState("");

  const deleteGroup = async (group: ModifierGroupListRow) => {
    setDeletingId(group.id);
    setListError("");
    try {
      const { error } = await api.DELETE(
        "/api/v1/m/{merchant_id}/catalog/modifier-groups/{group_id}",
        { params: { path: { merchant_id: merchantId, group_id: group.id } } },
      );
      if (error) throw error;
      setConfirmingId(null);
      await queryClient.invalidateQueries({ queryKey: ["modifier-groups", merchantId] });
    } catch (err) {
      setListError(errorMessage(err));
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3 spatial-card rounded-2xl p-4 shadow-e3">
        <div className="min-w-0">
          <p className="text-[15px] font-semibold">Extras</p>
          <p className="text-[13px] text-ink-secondary">
            Reusable groups of extras. Create once, attach to any item.
          </p>
        </div>
        <Button
          leading={<Plus className="h-4 w-4" />}
          className="shrink-0"
          onClick={() => setEditing("new")}
        >
          New
        </Button>
      </div>

      {listError ? (
        <p className="spatial-banner rounded-xl bg-danger-50 border-danger-200 px-3 py-2 text-[13px] text-danger-700">
          {listError}
        </p>
      ) : null}
      {isLoading ? <p className="text-sm text-ink-muted">Loading…</p> : null}
      {!isLoading && (groups ?? []).length === 0 ? (
        <div className="spatial-card rounded-2xl p-6 text-center shadow-e3">
          <p className="text-base font-semibold">No extras yet</p>
          <p className="mt-1 text-[15px] text-ink-secondary">
            An extras group holds the optional choices customers can add on top of an
            item.
          </p>
          <Button className="mt-4" onClick={() => setEditing("new")}>
            Create your first extras group
          </Button>
        </div>
      ) : null}

      <ul className="space-y-2">
        {(groups ?? []).map((group) => (
          <li
            key={group.id}
            className="spatial-card rounded-2xl p-3 shadow-e3"
          >
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1">
                <p className="truncate text-[15px] font-medium">
                  {group.name}
                  {group.is_required ? (
                    <span className="ml-0.5 font-semibold text-danger-700" title="Required">
                      *<span className="sr-only">(required)</span>
                    </span>
                  ) : null}
                </p>
                <p className="text-[12px] text-ink-muted">
                  {group.selection_type === "single" ? "Pick one" : "Pick any"} ·{" "}
                  {group.options.length} option{group.options.length === 1 ? "" : "s"}
                </p>
              </div>
              <Button
                variant="ghost"
                size="icon"
                aria-label={`Edit ${group.name}`}
                title="Edit extras"
                className="h-9 w-9 min-h-9 min-w-9"
                onClick={() => setEditing(group)}
              >
                <Pencil className="h-4 w-4" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                aria-label={`Delete ${group.name}`}
                title="Delete extras"
                className="h-9 w-9 min-h-9 min-w-9 text-danger-700"
                onClick={() => setConfirmingId(group.id)}
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
            {confirmingId === group.id ? (
              <div className="mt-2 rounded-xl bg-danger-50 p-3 text-[13px] text-danger-700">
                <p>
                  Delete “{group.name}”? It is removed from every item using it. Past
                  orders keep their names and prices.
                </p>
                <div className="mt-2 flex gap-2">
                  <Button
                    variant="secondary"
                    className="flex-1"
                    onClick={() => setConfirmingId(null)}
                  >
                    Keep it
                  </Button>
                  <Button
                    variant="danger"
                    className="flex-1"
                    loading={deletingId === group.id}
                    onClick={() => void deleteGroup(group)}
                  >
                    Delete
                  </Button>
                </div>
              </div>
            ) : null}
            {group.options.length ? (
              <ul className="mt-1.5 divide-y divide-border-subtle border-t border-border-subtle">
                {group.options.map((option) => (
                  <li
                    key={option.id}
                    className="flex items-center justify-between gap-2 py-1.5 text-[14px]"
                  >
                    <span className="min-w-0 truncate">{option.label}</span>
                    <span className="flex shrink-0 items-center gap-2 text-[12px] text-ink-secondary">
                      {gstEnabled && option.tax_rate_bps != null ? (
                        <span className="rounded-full bg-surface-subtle px-1.5 py-0.5">
                          GST {option.tax_rate_bps / 100}%
                        </span>
                      ) : null}
                      {option.track_inventory ? (
                        <span
                          className={cn(
                            "rounded-full px-1.5 py-0.5",
                            (option.stock_qty ?? 0) < 0
                              ? "bg-danger-50 font-semibold text-danger-700"
                              : "bg-surface-subtle",
                          )}
                        >
                          {(option.stock_qty ?? 0) < 0 ? "Oversold" : "Stock"}{" "}
                          {option.stock_qty ?? 0}
                        </span>
                      ) : null}
                      {option.price_delta_paise
                        ? formatPaise(option.price_delta_paise)
                        : "Free"}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
          </li>
        ))}
      </ul>

      <AdaptiveSheet
        open={editing !== null}
        onOpenChange={(open) => {
          if (!open) setEditing(null);
        }}
        title={editing === "new" ? "New extras group" : "Edit extras group"}
        description="One group with priced items. Attach it to as many items as you like."
      >
        {editing !== null ? (
          <AddonEditor
            initial={editing === "new" ? null : editing}
            gstEnabled={gstEnabled}
            onDone={() => setEditing(null)}
            onCancel={() => setEditing(null)}
          />
        ) : null}
      </AdaptiveSheet>
    </div>
  );
}

/**
 * The single add-on form used by the library tab and the item editor.
 * GST and stock fields appear only when they are switched on.
 */
export function AddonEditor({
  initial,
  gstEnabled,
  onCreated,
  onDone,
  onCancel,
}: {
  initial?: ModifierGroupListRow | null;
  gstEnabled: boolean;
  onCreated?: (groupId: string) => void;
  onDone?: () => void;
  onCancel: () => void;
}) {
  const { merchantId } = useWorkspace();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<GroupDraft>(() => toDraft(initial ?? null));
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const patch = (next: Partial<GroupDraft>) =>
    setDraft((current) => ({ ...current, ...next }));
  const patchOption = (index: number, next: Partial<OptionDraft>) =>
    setDraft((current) => ({
      ...current,
      options: current.options.map((option, position) =>
        position === index ? { ...option, ...next } : option,
      ),
    }));

  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: ["modifier-groups", merchantId] });

  const save = async () => {
    const name = draft.name.trim();
    const options = draft.options
      .filter((option) => option.label.trim())
      .map((option, index) => ({
        label: option.label.trim(),
        price_delta_paise: option.price ? rupeesToPaise(option.price) : 0,
        is_active: true,
        sort_order: index,
        tax_rate_bps:
          gstEnabled && option.taxRate ? Math.round(Number(option.taxRate) * 100) : null,
        hsn_sac_code: gstEnabled && option.hsn.trim() ? option.hsn.trim() : null,
        track_inventory: option.trackStock,
        stock_qty: option.trackStock && option.stockQty ? Number(option.stockQty) : null,
        low_stock_threshold:
          option.trackStock && option.lowStock ? Number(option.lowStock) : null,
      }));
    if (!name || options.length === 0) return;
    setSaving(true);
    setError("");
    try {
      const body = {
        name,
        selection_type: (draft.multiple ? "multiple" : "single") as "multiple" | "single",
        is_required: draft.required,
        min_select: draft.required ? 1 : 0,
        max_select: draft.multiple
          ? draft.maxSelect
            ? Number(draft.maxSelect)
            : null
          : 1,
        options,
      };
      if (initial) {
        const { error: apiError } = await api.PATCH(
          "/api/v1/m/{merchant_id}/catalog/modifier-groups/{group_id}",
          {
            params: { path: { merchant_id: merchantId, group_id: initial.id } },
            body,
          },
        );
        if (apiError) throw apiError;
      } else {
        const { data, error: apiError } = await api.POST(
          "/api/v1/m/{merchant_id}/catalog/modifier-groups",
          { params: { path: { merchant_id: merchantId } }, body },
        );
        if (apiError || !data) throw apiError ?? new Error("Could not create extras group");
        onCreated?.((data as unknown as { id: string }).id);
      }
      await refresh();
      onDone?.();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!initial) return;
    setConfirmingRemove(false);
    setSaving(true);
    setError("");
    try {
      const { error: apiError } = await api.DELETE(
        "/api/v1/m/{merchant_id}/catalog/modifier-groups/{group_id}",
        { params: { path: { merchant_id: merchantId, group_id: initial.id } } },
      );
      if (apiError) throw apiError;
      await refresh();
      onDone?.();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-3 pb-2">
      <TextInput
        label="Group name"
        placeholder="Enter group name"
        maxLength={80}
        value={draft.name}
        onChange={(event) => patch({ name: event.target.value })}
      />

      <Segmented
        label="How many can they pick?"
        options={[
          { value: "one", label: "Just one" },
          { value: "many", label: "As many as they like" },
        ]}
        value={draft.multiple ? "many" : "one"}
        onChange={(value) => patch({ multiple: value === "many" })}
      />

      <Segmented
        label="Can they skip it?"
        options={[
          { value: "optional", label: "Optional" },
          { value: "required", label: "Must pick at least one" },
        ]}
        value={draft.required ? "required" : "optional"}
        onChange={(value) => patch({ required: value === "required" })}
      />

      {draft.multiple ? (
        <TextInput
          label="Up to"
          hint="blank = no limit"
          inputMode="numeric"
          value={draft.maxSelect}
          onChange={(event) => patch({ maxSelect: event.target.value })}
        />
      ) : null}

      <p className="spatial-inset rounded-xl px-3 py-2 text-[12px] text-ink-secondary">
        {draft.multiple
          ? `Customers can pick ${draft.maxSelect ? `up to ${draft.maxSelect}` : "any number"}${draft.required ? ", and must pick at least one" : ""}.`
          : `Customers pick ${draft.required ? "exactly one" : "at most one"}.`}
      </p>
      {!draft.multiple ? (
        <p className="text-[12px] text-ink-muted">
          One choice only, with a different price per choice? Use a Choice on the
          item itself. Extras are optional choices customers can add on top of an
          item.
        </p>
      ) : null}

      <div className="space-y-2">
        <p className="text-[13px] font-medium text-ink-secondary">Extra items</p>
        {draft.options.map((option, index) => (
          <div key={index} className="spatial-card space-y-2 rounded-xl p-3">
            <div className="flex items-end gap-2">
              <div className="min-w-0 flex-1">
                <TextInput
                  label="Item"
                  aria-label={`Extra item ${index + 1}`}
                  placeholder="Enter extra item name"
                  maxLength={80}
                  value={option.label}
                  onChange={(event) => patchOption(index, { label: event.target.value })}
                />
              </div>
              <div className="w-28 shrink-0">
                <MoneyInput
                  label="Price"
                  aria-label={`Price for extra item ${index + 1}`}
                  placeholder="0"
                  value={option.price}
                  onChange={(event) => patchOption(index, { price: event.target.value })}
                />
              </div>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Remove option"
                title="Remove option"
                className="shrink-0 text-ink-muted"
                disabled={draft.options.length <= 1}
                onClick={() =>
                  patch({
                    options: draft.options.filter((_, position) => position !== index),
                  })
                }
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
            {gstEnabled ? (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <TextInput
                  label="HSN / SAC"
                  aria-label={`HSN for extra item ${index + 1}`}
                  placeholder="Optional"
                  value={option.hsn}
                  onChange={(event) => patchOption(index, { hsn: event.target.value })}
                />
                <TextInput
                  label="GST %"
                  hint="blank = item's"
                  aria-label={`GST % for extra item ${index + 1}`}
                  inputMode="decimal"
                  value={option.taxRate}
                  onChange={(event) => patchOption(index, { taxRate: event.target.value })}
                />
              </div>
            ) : null}
            <SwitchRow
              label="Track stock"
              hint="Count what is left of this option."
              checked={option.trackStock}
              onChange={(checked) => patchOption(index, { trackStock: checked })}
            />
            {option.trackStock ? (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <TextInput
                  label="Stock"
                  aria-label={`Stock for extra item ${index + 1}`}
                  inputMode="numeric"
                  value={option.stockQty}
                  onChange={(event) =>
                    patchOption(index, { stockQty: event.target.value })
                  }
                />
                <TextInput
                  label="Low stock at"
                  hint="optional"
                  aria-label={`Low stock alert for extra item ${index + 1}`}
                  inputMode="numeric"
                  value={option.lowStock}
                  onChange={(event) =>
                    patchOption(index, { lowStock: event.target.value })
                  }
                />
              </div>
            ) : null}
          </div>
        ))}
        <Button
          variant="secondary"
          className="w-full"
          leading={<Plus className="h-4 w-4" />}
          onClick={() => patch({ options: [...draft.options, { ...emptyOption }] })}
        >
          Add another item
        </Button>
      </div>

      <div className="spatial-inset rounded-xl p-3">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
          Customers see
        </p>
        <p className="mt-1 text-[15px] font-semibold text-ink-primary">
          {draft.name.trim() || "Extras group"}
          {draft.required ? <span className="text-danger-700"> *</span> : null}
        </p>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {draft.options
            .filter((option) => option.label.trim())
            .map((option, index) => (
              <span
                key={index}
                className="spatial-chip inline-flex h-8 items-center rounded-full border border-border-strong bg-surface px-3 text-[12px] text-ink-secondary"
              >
                {option.label}
                {option.price ? ` · ₹${option.price}` : ""}
              </span>
            ))}
          {draft.options.every((option) => !option.label.trim()) ? (
            <span className="text-[12px] text-ink-muted">No items yet</span>
          ) : null}
        </div>
      </div>

      {error ? (
        <p className="spatial-banner rounded-xl bg-danger-50 border-danger-200 px-3 py-2 text-[13px] text-danger-700">{error}</p>
      ) : null}

      {confirmingRemove && initial ? (
        <div className="rounded-xl bg-danger-50 p-3 text-[13px] text-danger-700">
          <p>
            Delete “{initial.name}”? It is removed from every item using it. Past orders keep
            their names and prices.
          </p>
          <div className="mt-2 flex gap-2">
            <Button
              variant="secondary"
              className="flex-1"
              onClick={() => setConfirmingRemove(false)}
            >
              Keep it
            </Button>
            <Button
              variant="danger"
              className="flex-1"
              loading={saving}
              onClick={() => void remove()}
            >
              Delete
            </Button>
          </div>
        </div>
      ) : null}
      <div className="sticky bottom-0 flex gap-2 bg-surface pt-2">
        {initial ? (
          <Button
            variant="danger"
            aria-label="Delete extras group"
            title="Delete extras group"
            loading={saving}
            onClick={() => setConfirmingRemove(true)}
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        ) : null}
        <Button variant="secondary" className="flex-1" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          className="flex-1"
          loading={saving}
          disabled={!draft.name.trim() || !draft.options.some((option) => option.label.trim())}
          onClick={() => void save()}
        >
          {initial ? "Save changes" : "Create extras group"}
        </Button>
      </div>
    </div>
  );
}
