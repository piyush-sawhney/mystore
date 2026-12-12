import { Plus, Trash2 } from "lucide-react";

import { cn } from "../../lib/utils";
import { Button } from "./Button";
import { MoneyInput, TextInput } from "./Field";

/** Shared draft shape for the item forms (workspace and local mode). */
export interface VariantAxisDraft {
  name: string;
  /** Comma-separated choices, e.g. "Small, Medium, Large". */
  values: string;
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
      values: axis.values
        .split(",")
        .map((value) => value.trim())
        .filter(Boolean),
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
 * Progressive-disclosure editor for up to 3 option axes (Size, Colour...) and
 * a price/stock override per generated combination.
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
          <p className="font-medium text-ink-primary">Selling sizes, colours or packs?</p>
          <p className="mt-0.5">
            Add an option group like “Size”, list its choices (Small, Medium, Large) and set a
            price for each combination. Skip this if the item has one price.
          </p>
        </div>
      ) : null}

      {value.axes.map((axis, index) => {
        const choices = axis.values
          .split(",")
          .map((choice) => choice.trim())
          .filter(Boolean);
        return (
          <div
            key={index}
            className="space-y-2 rounded-xl border border-border-subtle bg-surface p-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <p className="truncate text-[13px] font-medium text-ink-secondary">
                  {axis.name.trim() || `Option group ${index + 1}`}
                </p>
                {choices.length > 0 ? (
                  <span className="shrink-0 rounded-full bg-brand-50 px-2 py-0.5 text-[11px] font-medium text-brand-700">
                    {choices.length} {choices.length === 1 ? "choice" : "choices"}
                  </span>
                ) : null}
              </div>
              <button
                type="button"
                aria-label={`Remove ${axis.name.trim() || `option group ${index + 1}`}`}
                className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-ink-muted hover:bg-surface-subtle hover:text-danger-700"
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
              label="Group name"
              placeholder="Size"
              value={axis.name}
              onChange={(event) => updateAxis(index, { name: event.target.value })}
            />
            <TextInput
              label="Choices"
              hint="separate with commas"
              placeholder="Small, Medium, Large"
              value={axis.values}
              onChange={(event) => updateAxis(index, { values: event.target.value })}
            />
            {choices.length > 0 ? (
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
            onChange({ ...value, axes: [...value.axes, { name: "", values: "" }] })
          }
        >
          Add option group
        </Button>
      ) : null}

      {combinations.length > 0 ? (
        <div className="space-y-2">
          <div>
            <p className="text-[13px] font-medium text-ink-secondary">
              Price for each combination
              <span className="ml-1 font-normal text-ink-muted">({combinations.length})</span>
            </p>
            <p className="text-xs text-ink-muted">
              Leave a price empty to use the item's base price.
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
              return (
                <div key={key} className="rounded-xl bg-surface-subtle/60 p-2.5">
                  <p className="mb-1.5 flex items-baseline justify-between gap-2 text-[13px] font-medium text-ink-primary">
                    <span className="min-w-0 truncate">{autoLabel || key}</span>
                    {row?.label?.trim() ? (
                      <span className="shrink-0 text-[11px] font-normal text-ink-muted">
                        custom
                      </span>
                    ) : null}
                  </p>
                  <TextInput
                    aria-label={`Label for ${autoLabel || key}`}
                    placeholder={`Auto · ${autoLabel || key}`}
                    value={row?.label ?? ""}
                    onChange={(event) => setRow(key, { label: event.target.value })}
                  />
                  <div
                    className={cn(
                      "mt-2 grid gap-2",
                      trackStock ? "grid-cols-2" : "grid-cols-1",
                    )}
                  >
                    <MoneyInput
                      placeholder="Same as base price"
                      value={row?.price ?? ""}
                      onChange={(event) => setRow(key, { price: event.target.value })}
                    />
                    {trackStock ? (
                      <TextInput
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
