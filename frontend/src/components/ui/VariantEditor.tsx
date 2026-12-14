import { Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";

import { cn } from "../../lib/utils";
import { Button } from "./Button";
import { MoneyInput, TextInput } from "./Field";

/** Shared draft shape for the item forms (workspace and local mode). */
export interface VariantAxisDraft {
  name: string;
  /** One entry per choice; empty rows are ignored until filled in. */
  values: string[];
}

export interface VariantRowDraft {
  /** Merchant-written display label; empty means "auto from axis names". */
  label?: string;
  price: string;
  stock: string;
}

export interface VariantDraft {
  axes: VariantAxisDraft[];
  rows: Record<string, VariantRowDraft>;
}

export const emptyVariantDraft: VariantDraft = { axes: [], rows: {} };

export interface ParsedAxis {
  name: string;
  values: string[];
}

export function parseVariantAxes(axes: VariantAxisDraft[]): ParsedAxis[] {
  return axes
    .map((axis) => ({
      name: axis.name.trim(),
      values: axis.values.map((value) => value.trim()).filter(Boolean),
    }))
    .filter((axis) => axis.name && axis.values.length > 0);
}

/** Cartesian product of every axis, e.g. Size x Colour. */
export function variantCombinations(axes: ParsedAxis[]): string[][] {
  if (axes.length === 0) return [];
  return axes.reduce<string[][]>(
    (rows, axis) => rows.flatMap((row) => axis.values.map((value) => [...row, value])),
    [[]],
  );
}

export function variantKey(options: Array<string | null>): string {
  return options.filter((option): option is string => Boolean(option)).join(" / ");
}

/**
 * Plain-language options builder. Merchants add a named choice ("Size") and
 * type each choice as its own row ("Small", "Medium") instead of a
 * comma-separated matrix; per-combination pricing only appears once the
 * choices exist.
 */
export function VariantEditor({
  value,
  onChange,
  trackStock = false,
}: {
  value: VariantDraft;
  onChange: (value: VariantDraft) => void;
  trackStock?: boolean;
}) {
  const axes = parseVariantAxes(value.axes);
  const combinations = variantCombinations(axes);
  const [renaming, setRenaming] = useState<string | null>(null);

  const updateAxis = (index: number, patch: Partial<VariantAxisDraft>) => {
    onChange({
      ...value,
      axes: value.axes.map((axis, axisIndex) =>
        axisIndex === index ? { ...axis, ...patch } : axis,
      ),
    });
  };

  const setRow = (key: string, patch: Partial<VariantRowDraft>) => {
    const existing = value.rows[key] ?? { label: "", price: "", stock: "" };
    onChange({
      ...value,
      rows: {
        ...value.rows,
        [key]: { ...existing, ...patch },
      },
    });
  };

  return (
    <div className="space-y-3">
      {value.axes.length === 0 ? (
        <div className="rounded-xl bg-surface-subtle/70 p-3 text-[13px] text-ink-secondary">
          <p className="font-medium text-ink-primary">
            Does this come in sizes, packs or flavours?
          </p>
          <p className="mt-0.5">
            Add a choice like “Size” (Small, Medium) or “Weight” (500 g, 1 kg). Skip
            this if the item has one price.
          </p>
        </div>
      ) : null}

      {value.axes.map((axis, index) => {
        const choices = axis.values.map((choice) => choice.trim()).filter(Boolean);
        return (
          <div
            key={index}
            className="space-y-2 rounded-xl border border-border-subtle bg-surface p-3"
          >
            <div className="flex items-center justify-between gap-2">
              <p className="text-[13px] font-medium text-ink-secondary">
                Choice {index + 1}
              </p>
              <button
                type="button"
                aria-label={`Remove choice ${index + 1}`}
                className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-ink-muted hover:bg-surface-subtle hover:text-danger-700"
                onClick={() =>
                  onChange({
                    ...value,
                    axes: value.axes.filter((_, axisIndex) => axisIndex !== index),
                  })
                }
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
            <TextInput
              label="What varies?"
              placeholder="Size"
              value={axis.name}
              onChange={(event) => updateAxis(index, { name: event.target.value })}
            />
            <div className="space-y-1.5">
              <p className="text-[13px] font-medium text-ink-secondary">Pick from</p>
              {axis.values.map((choice, choiceIndex) => (
                <div key={choiceIndex} className="flex items-center gap-1.5">
                  <div className="min-w-0 flex-1">
                    <TextInput
                      aria-label={`Choice ${choiceIndex + 1}`}
                      placeholder={choiceIndex === 0 ? "Small" : "Medium"}
                      className="h-10"
                      value={choice}
                      onChange={(event) =>
                        updateAxis(index, {
                          values: axis.values.map((entry, entryIndex) =>
                            entryIndex === choiceIndex ? event.target.value : entry,
                          ),
                        })
                      }
                    />
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Remove choice ${choiceIndex + 1}`}
                    className="h-10 w-10 min-h-10 min-w-10 shrink-0"
                    disabled={axis.values.length <= 1}
                    onClick={() =>
                      updateAxis(index, {
                        values: axis.values.filter((_, entryIndex) => entryIndex !== choiceIndex),
                      })
                    }
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              ))}
              <Button
                variant="secondary"
                className="w-full"
                leading={<Plus className="h-4 w-4" />}
                onClick={() => updateAxis(index, { values: [...axis.values, ""] })}
              >
                Add a choice
              </Button>
            </div>
            {choices.length > 1 ? (
              <div className="flex flex-wrap gap-1">
                {choices.map((choice) => (
                  <span
                    key={choice}
                    className="rounded-full bg-brand-50 px-2 py-0.5 text-xs font-medium text-brand-700 ring-1 ring-brand-200"
                  >
                    {choice}
                  </span>
                ))}
              </div>
            ) : null}
          </div>
        );
      })}

      {value.axes.length < 3 ? (
        <Button
          type="button"
          variant="secondary"
          className="w-full"
          leading={<Plus className="h-4 w-4" />}
          onClick={() =>
            onChange({ ...value, axes: [...value.axes, { name: "", values: [""] }] })
          }
        >
          Add another choice group
        </Button>
      ) : null}

      {combinations.length > 0 ? (
        <div className="space-y-2">
          <div>
            <p className="text-[13px] font-medium text-ink-secondary">Price for each</p>
            <p className="text-xs text-ink-muted">
              Leave a price empty to use the item's price.
            </p>
          </div>
          {combinations.length > 100 ? (
            <p className="rounded-xl bg-danger-50 px-3 py-2 text-[13px] text-danger-700">
              Too many combinations ({combinations.length}). The limit is 100 - remove
              some choices.
            </p>
          ) : null}
          <div className={cn("space-y-2", combinations.length > 100 && "opacity-60")}>
            {combinations.slice(0, 100).map((options) => {
              const key = variantKey(options);
              const row = value.rows[key];
              const autoLabel = options
                .map((option, index) =>
                  axes[index]?.name ? `${axes[index].name}: ${option}` : option,
                )
                .join(" · ");
              const isRenaming = renaming === key;
              return (
                <div key={key} className="rounded-xl bg-surface-subtle/60 p-2.5">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <p className="min-w-0 truncate text-[13px] font-medium text-ink-primary">
                      {row?.label?.trim() || autoLabel}
                    </p>
                    <button
                      type="button"
                      aria-label={`Rename ${autoLabel}`}
                      aria-pressed={isRenaming}
                      className={cn(
                        "grid h-8 w-8 shrink-0 place-items-center rounded-full text-ink-muted hover:bg-surface",
                        isRenaming && "bg-surface text-brand-700",
                      )}
                      onClick={() => setRenaming(isRenaming ? null : key)}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  {isRenaming ? (
                    <div className="mb-2">
                      <TextInput
                        autoFocus
                        label="Name shown to customers"
                        hint="optional"
                        placeholder={autoLabel}
                        value={row?.label ?? ""}
                        onChange={(event) => setRow(key, { label: event.target.value })}
                      />
                    </div>
                  ) : null}
                  <div className={cn("grid gap-2", trackStock ? "grid-cols-2" : "grid-cols-1")}>
                    <MoneyInput
                      aria-label={`Price for ${autoLabel}`}
                      placeholder="Same as item price"
                      value={row?.price ?? ""}
                      onChange={(event) => setRow(key, { price: event.target.value })}
                    />
                    {trackStock ? (
                      <TextInput
                        aria-label={`Stock for ${autoLabel}`}
                        placeholder="Stock"
                        inputMode="numeric"
                        value={row?.stock ?? ""}
                        onChange={(event) => setRow(key, { stock: event.target.value })}
                      />
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}
