import { AlertCircle, Minus, Pencil, Plus, Trash2 } from "lucide-react";

import { Button } from "../ui/Button";
import { MoneyInput, Select, TextInput } from "../ui/Field";
import { SlotPicker } from "../ui/SlotPicker";
import { formatPaise, paiseToRupees, rupeesToPaise } from "../../lib/money";
import { cn } from "../../lib/utils";
import {
  PREFERRED_WINDOWS,
  activeModifierGroups,
  activeVariants,
  isCustomLine,
  lineEffectiveUnitPaise,
  lineNetPaise,
  modifierSummary,
} from "./draft";
import type {
  OrderCatalogItem,
  OrderCatalogModifierGroup,
  OrderCatalogVariant,
  OrderComposerCapabilities,
  OrderComposerIssue,
  OrderDraftLine,
} from "./types";

export interface OrderLineCardProps {
  line: OrderDraftLine;
  item: OrderCatalogItem | null;
  capabilities: OrderComposerCapabilities;
  issues: OrderComposerIssue[];
  expanded: boolean;
  detailLoading?: boolean;
  onToggleExpanded: () => void;
  onChange: (patch: Partial<OrderDraftLine>) => void;
  onRemove: () => void;
  canRemove: boolean;
}

function timingSummary(line: OrderDraftLine): string | null {
  if (line.startsAt) return `Slot: ${new Date(line.startsAt).toLocaleString("en-IN")}`;
  if (line.preferredDate) {
    const window = PREFERRED_WINDOWS.find((entry) => entry.value === line.preferredWindow);
    return `Date: ${line.preferredDate}${window && line.preferredWindow !== "anytime" ? ` · ${window.label}` : ""}`;
  }
  if (line.timingMode === "exact_slot") return "Time slot needed";
  if (line.timingMode === "date_window") return "Preferred date needed";
  return null;
}

function missingOptionLabels(line: OrderDraftLine, item: OrderCatalogItem | null): string[] {
  if (!item) return [];
  const missing: string[] = [];
  if (activeVariants(item).length > 0 && !line.variantId) missing.push("option");
  for (const group of activeModifierGroups(item)) {
    const chosen = line.modifiers.filter((modifier) =>
      group.options.some((option) => option.id === modifier.optionId),
    ).length;
    if (group.isRequired && chosen < Math.max(group.minSelect, 1)) missing.push(group.name);
  }
  if (line.timingMode === "exact_slot" && !line.startsAt) missing.push("time slot");
  if (line.timingMode === "date_window" && !line.preferredDate) missing.push("date");
  return missing;
}

export function OrderLineCard({
  line,
  item,
  capabilities,
  issues,
  expanded,
  detailLoading,
  onToggleExpanded,
  onChange,
  onRemove,
  canRemove,
}: OrderLineCardProps) {
  const custom = isCustomLine(line);
  const variants = activeVariants(item);
  const groups = activeModifierGroups(item);
  const missing = missingOptionLabels(line, item);
  const summary = modifierSummary(line);
  const variant = variants.find((entry) => entry.id === line.variantId);
  const scheduleText = timingSummary(line);
  const lineTotal = lineNetPaise(line, item);
  const effectiveUnit = lineEffectiveUnitPaise(line, item);
  const qty = Number(line.qty) || 0;
  const step = item?.qtyStep && item.qtyStep > 0 ? item.qtyStep : 1;
  const minQty = item?.minQty && item.minQty > 0 ? item.minQty : 1;
  const maxQty = item?.maxQty ?? null;
  // Always open: even a plain item can take a note, discount, price override
  // or an optional walk-in slot/date.
  const hasOptions = true;
  const lowStock =
    item?.trackInventory && item.stockQty !== null && qty > item.stockQty && !item.isOutOfStock;

  const clampQty = (value: number): string => {
    const lower = custom ? 0.001 : minQty;
    let next = Math.max(lower, value);
    if (!custom && maxQty !== null) next = Math.min(maxQty, next);
    return String(Number.isInteger(next) ? next : Number(next.toFixed(2)));
  };
  const stepQty = (direction: 1 | -1) => {
    const next = qty + direction * step;
    if (direction < 0 && next < minQty) {
      onChange({ qty: String(minQty) });
      return;
    }
    onChange({ qty: clampQty(next) });
  };

  const pickVariant = (entry: OrderCatalogVariant) => {
    onChange({
      variantId: entry.id,
      basePricePaise: entry.pricePaise ?? item?.basePricePaise ?? null,
      unitPricePaise: null,
    });
  };

  const toggleModifier = (group: OrderCatalogModifierGroup, optionId: string) => {
    const selected = new Set(
      line.modifiers
        .map((modifier) => modifier.optionId)
        .filter((value): value is string => Boolean(value)),
    );
    if (selected.has(optionId)) {
      selected.delete(optionId);
    } else {
      if (group.selectionType === "single") {
        for (const option of group.options) selected.delete(option.id);
      } else if (
        group.maxSelect &&
        group.options.filter((option) => selected.has(option.id)).length >= group.maxSelect
      ) {
        return;
      }
      selected.add(optionId);
    }
    const modifiers = groups.flatMap((entry) =>
      entry.options
        .filter((option) => selected.has(option.id))
        .map((option) => ({
          optionId: option.id,
          groupName: entry.name,
          optionLabel: option.label,
          priceDeltaPaise: option.priceDeltaPaise,
        })),
    );
    onChange({ modifiers });
  };

  const title = custom ? line.name.trim() || "Custom item" : (item?.name ?? line.name);
  const subtitleParts = [
    variant?.label,
    summary,
    scheduleText,
    item?.recurringInterval ? `Renews ${item.recurringInterval}` : null,
  ].filter(Boolean);

  return (
    <div
      className={cn(
        "spatial-card rounded-xl p-2.5",
        issues.length > 0 && "border-attention-200",
      )}
    >
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="truncate text-[15px] font-medium text-ink-primary">{title}</p>
          {subtitleParts.length > 0 ? (
            <p className="truncate text-[12px] text-ink-secondary">
              {subtitleParts.join(" · ")}
            </p>
          ) : null}
        </div>
        <p className="shrink-0 text-[14px] font-semibold tabular-nums text-ink-primary">
          {formatPaise(lineTotal)}
        </p>
        <Button
          variant="ghost"
          size="icon"
          aria-label={`Remove ${title}`}
          className="h-9 w-9 min-h-9 min-w-9 shrink-0"
          disabled={!canRemove}
          onClick={onRemove}
        >
          <Trash2 className="h-4 w-4" />
        </Button>
      </div>

      <div className="mt-2 flex items-center gap-2">
        <button
          type="button"
          aria-label={`Decrease quantity of ${title}`}
          onClick={() => stepQty(-1)}
          className="spatial-key spatial-key-secondary grid h-9 w-9 min-h-9 min-w-9 place-items-center rounded-full text-ink-secondary"
        >
          <Minus className="h-3.5 w-3.5" />
        </button>
        <input
          aria-label={`Quantity for ${title}`}
          inputMode="decimal"
          value={line.qty}
          onChange={(event) => onChange({ qty: event.target.value })}
          className="spatial-field h-9 w-16 px-2 text-center text-[14px] outline-none"
        />
        <button
          type="button"
          aria-label={`Increase quantity of ${title}`}
          onClick={() => stepQty(1)}
          className="spatial-key spatial-key-secondary grid h-9 w-9 min-h-9 min-w-9 place-items-center rounded-full text-ink-secondary"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
        <span className="min-w-0 flex-1 truncate text-[12px] text-ink-muted">
          {!custom && item
            ? [
                `${formatPaise(effectiveUnit)} each`,
                item.unitLabel ? `per ${item.unitLabel}` : null,
                minQty > 1 ? `min ${minQty}` : null,
                maxQty !== null ? `max ${maxQty}` : null,
              ]
                .filter(Boolean)
                .join(" · ")
            : "Custom line"}
        </span>
      </div>

      {lowStock ? (
        <p className="mt-1.5 flex items-center gap-1 text-[12px] text-attention-700">
          <AlertCircle className="h-3.5 w-3.5 shrink-0" /> Only {item?.stockQty} in stock
        </p>
      ) : null}

      {hasOptions ? (
        <button
          type="button"
          onClick={onToggleExpanded}
          aria-expanded={expanded}
          className="mt-2 flex min-h-9 w-full items-center gap-1.5 rounded-lg bg-surface-subtle px-2 py-1 text-left text-[12px] text-ink-secondary"
        >
          <Pencil className="h-3 w-3 shrink-0" />
          <span
            className={cn(
              "min-w-0 flex-1 truncate",
              missing.length > 0 && "font-medium text-attention-700",
            )}
          >
            {detailLoading
              ? "Loading options…"
              : missing.length > 0
                ? `Needs ${missing.join(", ")}`
                : custom
                  ? "Edit custom item"
                  : "Options, price & note"}
          </span>
          <span className="shrink-0 text-[11px] text-brand-700">
            {expanded ? "Hide" : "Edit"}
          </span>
        </button>
      ) : null}

      {expanded ? (
        <div className="mt-2 space-y-3 rounded-lg bg-surface-subtle/60 p-2">
          {custom ? (
            <div className="space-y-2">
              <TextInput
                label="Item name"
                placeholder="Enter item name"
                className="h-9"
                value={line.name}
                onChange={(event) => onChange({ name: event.target.value })}
              />
              <div className="grid grid-cols-2 gap-2">
                <MoneyInput
                  label="Price (₹)"
                  placeholder="0"
                  className="h-9"
                  value={line.unitPricePaise !== null ? paiseToRupees(line.unitPricePaise) : ""}
                  onChange={(event) =>
                    onChange({
                      unitPricePaise:
                        event.target.value.trim() === ""
                          ? null
                          : rupeesToPaise(event.target.value),
                    })
                  }
                />
                <div className="w-full">
                  <Select
                    label="Type"
                    className="h-9"
                    value={line.itemType}
                    onChange={(event) =>
                      onChange({ itemType: event.target.value as OrderDraftLine["itemType"] })
                    }
                  >
                    <option value="custom">Custom</option>
                    <option value="physical">Physical</option>
                    <option value="service">Service</option>
                    <option value="digital">Digital</option>
                  </Select>
                </div>
              </div>
              {capabilities.gstEnabled ? (
                <div className="grid grid-cols-2 gap-2">
                  <TextInput
                    label="GST %"
                    inputMode="decimal"
                    placeholder="0"
                    className="h-9"
                    value={line.taxRateBps ? String(line.taxRateBps / 100) : ""}
                    onChange={(event) =>
                      onChange({
                        taxRateBps: event.target.value.trim()
                          ? Math.round(Number(event.target.value) * 100)
                          : null,
                      })
                    }
                  />
                  <TextInput
                    label="HSN / SAC"
                    placeholder="Enter HSN/SAC"
                    className="h-9"
                    value={line.hsnSacCode ?? ""}
                    onChange={(event) => onChange({ hsnSacCode: event.target.value })}
                  />
                </div>
              ) : null}
            </div>
          ) : null}

          {variants.length > 0 ? (
            <div>
              <p className="mb-1 text-[11px] font-semibold text-ink-secondary">
                Option <span className="font-normal text-attention-700">· choose one</span>
              </p>
              <div className="flex flex-wrap gap-1">
                {variants.map((entry) => {
                  const active = line.variantId === entry.id;
                  return (
                    <button
                      key={entry.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => pickVariant(entry)}
                      className={cn(
                        "rounded-full border px-2.5 py-1 text-[12px] font-medium",
                        active
                          ? "border-brand-600 bg-brand-50 text-brand-700"
                          : "border-border-strong bg-surface text-ink-secondary",
                      )}
                    >
                      {entry.label}
                      {entry.pricePaise != null ? ` · ₹${paiseToRupees(entry.pricePaise)}` : ""}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}

          {groups.map((group) => {
            const chosen = group.options.filter((option) =>
              line.modifiers.some((modifier) => modifier.optionId === option.id),
            ).length;
            const short = group.isRequired && chosen < Math.max(group.minSelect, 1);
            return (
              <div key={group.id}>
                <p className="mb-1 flex items-baseline justify-between gap-2 text-[11px] font-semibold text-ink-secondary">
                  <span className="truncate">{group.name}</span>
                  <span
                    className={cn(
                      "shrink-0 font-normal",
                      short ? "text-attention-700" : "text-ink-muted",
                    )}
                  >
                    {short
                      ? `choose ${Math.max(group.minSelect, 1)}`
                      : group.selectionType === "single"
                        ? "choose 1"
                        : group.maxSelect
                          ? `up to ${group.maxSelect}`
                          : "optional"}
                  </span>
                </p>
                <div className="flex flex-wrap gap-1">
                  {group.options.map((option) => {
                    const active = line.modifiers.some(
                      (modifier) => modifier.optionId === option.id,
                    );
                    return (
                      <button
                        key={option.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => toggleModifier(group, option.id)}
                        className={cn(
                          "rounded-full border px-2.5 py-1 text-[12px] font-medium",
                          active
                            ? "border-brand-600 bg-brand-50 text-brand-700"
                            : "border-border-strong bg-surface text-ink-secondary",
                        )}
                      >
                        {option.label}
                        {option.priceDeltaPaise
                          ? ` +₹${paiseToRupees(option.priceDeltaPaise)}`
                          : ""}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}

          {(item?.timingMode ?? "none") === "exact_slot" ||
          (item?.timingMode ?? "none") === "date_window" ||
          capabilities.slotsEnabled ? (
            <div className="space-y-1.5">
              {(item?.timingMode ?? "none") === "none" ? (
                <Select
                  label="Schedule"
                  className="h-9"
                  value={line.timingMode}
                  onChange={(event) => {
                    const mode = event.target.value as OrderDraftLine["timingMode"];
                    onChange({
                      timingMode: mode,
                      startsAt: null,
                      endsAt: null,
                      preferredDate: null,
                      preferredWindow: null,
                    });
                  }}
                >
                  <option value="none">No schedule</option>
                  <option value="date_window">Pick a date</option>
                  <option value="exact_slot">Pick a time slot</option>
                </Select>
              ) : null}
              {line.timingMode === "exact_slot" ? (
                capabilities.slotsEnabled && capabilities.merchantId && line.catalogItemId ? (
                  <div>
                    <p className="mb-1 text-[11px] font-semibold text-ink-secondary">Time slot</p>
                    <SlotPicker
                      merchantId={capabilities.merchantId}
                      itemId={line.catalogItemId}
                      variantId={line.variantId}
                      modifierIds={line.modifiers
                        .map((modifier) => modifier.optionId)
                        .filter((value): value is string => Boolean(value))}
                      qty={Math.max(1, Math.round(qty || 1))}
                      value={
                        line.startsAt && line.endsAt
                          ? { startsAt: line.startsAt, endsAt: line.endsAt }
                          : null
                      }
                      onChange={(slot) =>
                        onChange({
                          timingMode: "exact_slot",
                          startsAt: slot?.startsAt ?? null,
                          endsAt: slot?.endsAt ?? null,
                        })
                      }
                    />
                  </div>
                ) : (
                  <p className="text-[11px] text-ink-muted">
                    Time slots are available in the signed-in workspace.
                  </p>
                )
              ) : null}
              {line.timingMode === "date_window" ? (
                <div className="grid grid-cols-2 gap-2">
                  <TextInput
                    label="Preferred date"
                    type="date"
                    className="h-9"
                    value={line.preferredDate ?? ""}
                    onChange={(event) =>
                      onChange({
                        timingMode: "date_window",
                        preferredDate: event.target.value || null,
                      })
                    }
                  />
                  <div>
                    <Select
                      label="Preferred time"
                      className="h-9"
                      value={line.preferredWindow ?? "anytime"}
                      onChange={(event) =>
                        onChange({
                          preferredWindow: event.target.value as OrderDraftLine["preferredWindow"],
                        })
                      }
                    >
                      {PREFERRED_WINDOWS.map((entry) => (
                        <option key={entry.value} value={entry.value}>
                          {entry.label}
                        </option>
                      ))}
                    </Select>
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}

          {custom || capabilities.canPrice || item?.pricingMode === "ask_price" || item?.pricingMode === "starts_from" ? (
            <div className="space-y-2">
              {!custom ? (
                <MoneyInput
                  label={
                    item?.pricingMode === "ask_price" || item?.pricingMode === "starts_from"
                      ? "Final price (₹)"
                      : "Unit price (₹)"
                  }
                  hint={capabilities.canPrice ? "extras extra" : "ask a manager"}
                  placeholder={
                    item?.basePricePaise != null ? paiseToRupees(item.basePricePaise) : "0"
                  }
                  className="h-9"
                  disabled={!capabilities.canPrice}
                  required={
                    item?.pricingMode === "ask_price" ||
                    item?.pricingMode === "starts_from"
                  }
                  value={line.unitPricePaise !== null ? paiseToRupees(line.unitPricePaise) : ""}
                  onChange={(event) =>
                    onChange({
                      unitPricePaise:
                        event.target.value.trim() === ""
                          ? null
                          : rupeesToPaise(event.target.value),
                    })
                  }
                />
              ) : null}
              {capabilities.canPrice ? (
                <MoneyInput
                  label="Line discount (₹)"
                  hint="optional"
                  placeholder="0"
                  className="h-9"
                  value={line.lineDiscountPaise ? paiseToRupees(line.lineDiscountPaise) : ""}
                  onChange={(event) =>
                    onChange({
                      lineDiscountPaise: Math.max(rupeesToPaise(event.target.value), 0),
                    })
                  }
                />
              ) : null}
            </div>
          ) : null}

          <TextInput
            label="Item note"
            hint="optional"
            placeholder="Add a note for this item"
            className="h-9"
            value={line.customerNote}
            onChange={(event) => onChange({ customerNote: event.target.value })}
          />

          {issues.length > 0 ? (
            <ul className="space-y-1">
              {issues.map((issue, index) => (
                <li
                  key={`${issue.code}-${index}`}
                  className="flex items-start gap-1.5 text-[12px] text-attention-700"
                >
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{issue.message}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : issues.length > 0 ? (
        <ul className="mt-1.5 space-y-1">
          {issues.map((issue, index) => (
            <li
              key={`${issue.code}-${index}`}
              className="flex items-start gap-1.5 text-[12px] text-attention-700"
            >
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{issue.message}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
