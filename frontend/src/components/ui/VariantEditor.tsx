import { Pencil, Plus, Trash2, X } from "lucide-react";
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

/** One-tap starters for the most common option groups. */
const OPTION_PRESETS = [
  { name: "Size", values: ["S", "M", "L"] },
  { name: "Weight", values: ["250 g", "500 g", "1 kg"] },
  { name: "Pack", values: ["Single", "Pack of 6"] },
  { name: "Colour", values: ["Black", "White"] },
];

/**
 * Plain-language options builder. Options and their per-combination pricing
 * stay in one group; the add button is the divider between the two.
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
  const [bulkPrice, setBulkPrice] = useState("");
  // Focus the control that was just created so adding never needs a second tap.
  const [focusTarget, setFocusTarget] = useState<{
    axis: number;
    choice: number | "name";
  } | null>(null);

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

  const bulkRow = (
    <div className="flex flex-wrap items-center gap-1.5 rounded-lg spatial-inset border border-dashed border-border-strong px-2.5 py-1.5">
      <span className="min-w-0 flex-1 basis-full text-[12px] text-ink-secondary sm:basis-auto">
        Same price for all
      </span>
      <div className="min-w-0 flex-1 sm:w-24 sm:flex-none">
        <MoneyInput
          aria-label="Price for all combinations"
          placeholder="₹"
          formatIndian
          className="h-8 pl-6 text-[12px]"
          value={bulkPrice}
          onChange={(event) => setBulkPrice(event.target.value)}
        />
      </div>
      <Button
        variant="secondary"
        className="h-8 min-h-8 shrink-0 px-2.5 text-[12px]"
        disabled={!bulkPrice.trim()}
        onClick={() => {
          const rows = { ...value.rows };
          for (const options of combinations.slice(0, 100)) {
            const key = variantKey(options);
            rows[key] = {
              ...(rows[key] ?? { label: "", price: "", stock: "" }),
              price: bulkPrice.trim(),
            };
          }
          onChange({ ...value, rows });
        }}
      >
        Apply
      </Button>
    </div>
  );

  return (
    <div className="space-y-3">
      {value.axes.length === 0 ? (
        <div className="spatial-inset rounded-xl p-3 text-[13px] text-ink-secondary">
          <p className="font-medium text-ink-primary">
            Does this come in sizes, packs or flavours?
          </p>
          <p className="mt-0.5">
            Add a choice like “Size” with values Small, Medium — each
            combination gets its own price. For extras on top of the item
            (extra cheese, gift wrap), use Extras instead. Skip this if the
            item has one price.
          </p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {OPTION_PRESETS.map((preset) => (
              <button
                key={preset.name}
                type="button"
                onClick={() =>
                  onChange({
                    ...value,
                    axes: [
                      ...value.axes,
                      { name: preset.name, values: [...preset.values] },
                    ],
                  })
                }
                className="spatial-chip rounded-full px-3 py-1 text-[12px] font-medium text-brand-700 ring-1 ring-brand-200" data-active="true"
              >
                + {preset.name}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      <div className="spatial-card overflow-hidden rounded-xl">
        {value.axes.map((axis, index) => (
          <div key={index} className="space-y-2 border-b border-border-subtle p-3">
            <div className="flex items-center gap-2">
              <div className="min-w-0 flex-1">
                <TextInput
                  aria-label={`Choice ${index + 1} name`}
                  placeholder="Choice name"
                  className="h-10"
                  autoFocus={focusTarget?.axis === index && focusTarget.choice === "name"}
                  onFocus={() => setFocusTarget(null)}
                  value={axis.name}
                  onChange={(event) => updateAxis(index, { name: event.target.value })}
                />
              </div>
              <Button
                variant="ghost"
                size="icon"
                aria-label={`Remove option ${index + 1}`}
                title="Remove option"
                className="h-10 w-10 min-h-10 min-w-10 shrink-0"
                onClick={() =>
                  onChange({
                    ...value,
                    axes: value.axes.filter((_, axisIndex) => axisIndex !== index),
                  })
                }
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {axis.values.map((choice, choiceIndex) => (
                <span
                  key={choiceIndex}
                  className="spatial-chip inline-flex h-8 items-center gap-1 rounded-full pl-3 pr-1 text-[12px] font-medium text-brand-700 ring-1 ring-brand-200" data-active="true"
                >
                  <input
                    aria-label={`Option ${index + 1} value ${choiceIndex + 1}`}
                    placeholder="Variant one"
                    className="w-16 min-w-0 bg-transparent text-[12px] font-medium text-brand-700 outline-none placeholder:text-brand-700/50"
                    autoFocus={focusTarget?.axis === index && focusTarget.choice === choiceIndex}
                    onFocus={() => setFocusTarget(null)}
                    onKeyDown={(event) => {
                      if (event.key !== "Enter") return;
                      event.preventDefault();
                      updateAxis(index, { values: [...axis.values, ""] });
                      setFocusTarget({ axis: index, choice: axis.values.length });
                    }}
                    value={choice}
                    onChange={(event) =>
                      updateAxis(index, {
                        values: axis.values.map((entry, entryIndex) =>
                          entryIndex === choiceIndex ? event.target.value : entry,
                        ),
                      })
                    }
                  />
                  <button
                    type="button"
                    aria-label="Remove value"
                    title="Remove value"
                    disabled={axis.values.length <= 1}
                    onClick={() =>
                      updateAxis(index, {
                        values: axis.values.filter(
                          (_, entryIndex) => entryIndex !== choiceIndex,
                        ),
                      })
                    }
                    className="spatial-icon-key grid h-6 w-6 place-items-center rounded-full disabled:opacity-30"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
              <button
                type="button"
                onClick={() => {
                  updateAxis(index, { values: [...axis.values, ""] });
                  setFocusTarget({ axis: index, choice: axis.values.length });
                }}
                className="inline-flex h-8 items-center gap-1 rounded-full spatial-inset border border-dashed border-border-strong px-3 text-[12px] font-medium text-ink-secondary hover:bg-surface-subtle"
              >
                <Plus className="h-3 w-3" /> Add value
              </button>
            </div>
            {axes.length === 1 ? (
              <div className="space-y-1.5 border-t border-border-subtle pt-2">
                <p className="text-[12px] font-medium text-ink-secondary">
                  Price for each {axis.name.trim() || "option"}
                </p>
                {axis.values
                  .map((choice) => choice.trim())
                  .filter(Boolean)
                  .map((choice) => {
                    const row = value.rows[choice];
                    return (
                      <div key={choice} className="flex flex-wrap items-center gap-1.5">
                        <span className="min-w-0 flex-1 basis-full truncate text-[12px] font-medium text-ink-primary sm:basis-auto">
                          {choice}
                        </span>
                        <div className="min-w-0 flex-1 sm:w-24 sm:flex-none">
                          <MoneyInput
                            aria-label={`Price for ${choice}`}
                            placeholder="Same"
                            formatIndian
                            className="h-8 pl-6 text-[12px]"
                            value={row?.price ?? ""}
                            onChange={(event) => setRow(choice, { price: event.target.value })}
                          />
                        </div>
                        {trackStock ? (
                          <div className="w-16 shrink-0">
                            <TextInput
                              aria-label={`Stock for ${choice}`}
                              placeholder="Qty"
                              inputMode="numeric"
                              className="h-8 px-2 text-center text-[12px]"
                              value={row?.stock ?? ""}
                              onChange={(event) => setRow(choice, { stock: event.target.value })}
                            />
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                {bulkRow}
              </div>
            ) : null}
          </div>
        ))}

        {value.axes.length < 3 ? (
          <button
            type="button"
            onClick={() => {
              onChange({ ...value, axes: [...value.axes, { name: "", values: [""] }] });
              setFocusTarget({ axis: value.axes.length, choice: "name" });
            }}
            className={cn(
              "flex w-full items-center gap-1.5 px-3 py-2 text-[12px] font-medium text-brand-700 hover:bg-surface-subtle",
              axes.length > 1 && combinations.length > 0 && "border-b border-border-subtle",
            )}
          >
            <Plus className="h-3.5 w-3.5" /> Add another option
          </button>
        ) : null}

        {axes.length > 1 && combinations.length > 0 ? (
          <div className="space-y-2 p-3">
            <div>
              <p className="text-[13px] font-medium text-ink-secondary">
                Price for each
                <span className="ml-1 font-normal text-ink-muted">
                  · {combinations.length} combination{combinations.length === 1 ? "" : "s"}
                </span>
              </p>
              <p className="text-xs text-ink-muted">
                Leave a price empty to use the item's price.
              </p>
            </div>
            {combinations.length > 100 ? (
              <p className="spatial-banner rounded-xl border border-danger-200 bg-danger-50 px-3 py-2 text-[13px] text-danger-700">
                Too many combinations ({combinations.length}). The limit is 100 - remove
                some values.
              </p>
            ) : null}
            {bulkRow}
            <div className="flex items-center gap-1.5 px-2.5 text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
              <span className="flex-1">Option</span>
              <span className="w-24">Price</span>
              {trackStock ? <span className="w-16 text-center">Stock</span> : null}
              <span className="w-8" />
            </div>
            <div className={cn("space-y-1.5", combinations.length > 100 && "opacity-60")}>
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
                  <div key={key} className="rounded-lg bg-surface-subtle/60 px-2.5 py-1.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <p className="min-w-0 flex-1 basis-full truncate text-[12px] font-medium text-ink-primary sm:basis-auto">
                        {row?.label?.trim() || autoLabel}
                      </p>
                      <div className="min-w-0 flex-1 sm:w-24 sm:flex-none">
                        <MoneyInput
                          aria-label={`Price for ${autoLabel}`}
                          placeholder="Same"
                          formatIndian
                          className="h-8 pl-6 text-[12px]"
                          value={row?.price ?? ""}
                          onChange={(event) => setRow(key, { price: event.target.value })}
                        />
                      </div>
                      {trackStock ? (
                        <div className="w-16 shrink-0">
                          <TextInput
                            aria-label={`Stock for ${autoLabel}`}
                            placeholder="Qty"
                            inputMode="numeric"
                            className="h-8 px-2 text-center text-[12px]"
                            value={row?.stock ?? ""}
                            onChange={(event) => setRow(key, { stock: event.target.value })}
                          />
                        </div>
                      ) : null}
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
                        <Pencil className="h-3 w-3" />
                      </button>
                    </div>
                    {isRenaming ? (
                      <div className="mt-1.5">
                        <TextInput
                          autoFocus
                          label="Name shown to customers"
                          hint="optional"
                          className="h-9"
                          placeholder={autoLabel}
                          value={row?.label ?? ""}
                          onChange={(event) => setRow(key, { label: event.target.value })}
                        />
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
