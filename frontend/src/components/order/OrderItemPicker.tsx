import { Check, Plus, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { AdaptiveSheet } from "../ui/AdaptiveSheet";
import { Button } from "../ui/Button";
import { MoneyInput, SearchInput, TextInput } from "../ui/Field";
import { LoadMore } from "../ui/LoadMore";
import { cn } from "../../lib/utils";
import { itemUnitPriceLabel } from "./draft";
import type { OrderCatalogItem } from "./types";

export interface OrderItemPickerSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  items: OrderCatalogItem[];
  loading: boolean;
  error?: string | null;
  categories: Array<{ id: string; name: string }>;
  onFilterChange: (search: string, categoryId: string | null) => void;
  total?: number;
  hasNext?: boolean;
  loadingMore?: boolean;
  onLoadMore?: () => void;
  /** How many lines of each item are already in the draft. */
  addedCounts: Record<string, number>;
  onAdd: (item: OrderCatalogItem) => void;
  /** Create an item inline (name + price) and add it to the draft. */
  onCreateItem?: (input: { name: string; pricePaise: number }) => Promise<void>;
  /** Open the full Add item flow; the saved item is added to the draft. */
  onNewItem?: () => Promise<void>;
}

function ItemBadge({
  children,
  tone = "neutral",
}: {
  children: React.ReactNode;
  tone?: "neutral" | "attention" | "danger";
}) {
  return (
    <span
      className={cn(
        "spatial-badge inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium leading-tight",
        tone === "neutral" && "bg-surface-subtle text-ink-secondary",
        tone === "attention" && "bg-attention-50 text-attention-700",
        tone === "danger" && "bg-danger-50 text-danger-700",
      )}
    >
      {children}
    </span>
  );
}

function itemBadges(item: OrderCatalogItem) {
  const badges: Array<{ label: string; tone?: "neutral" | "attention" | "danger" }> = [];
  if (item.variantCount > 0) badges.push({ label: "Options" });
  if (item.modifierGroupCount > 0) badges.push({ label: "Extras" });
  if (item.timingMode === "exact_slot") badges.push({ label: "Time slot" });
  if (item.timingMode === "date_window") badges.push({ label: "By date" });
  if (item.recurringInterval) badges.push({ label: `Renews ${item.recurringInterval}` });
  if (item.fulfillmentType === "service") badges.push({ label: "Service" });
  if (item.fulfillmentType === "digital") badges.push({ label: "Digital" });
  if (item.visibility === "internal") badges.push({ label: "Internal" });
  if (item.isOutOfStock) {
    badges.push({ label: "Out of stock", tone: "attention" });
  } else if (item.trackInventory && item.stockQty !== null) {
    badges.push({
      label: item.stockQty > 0 ? `Stock ${item.stockQty}` : "Out of stock",
      tone: item.stockQty > 0 ? "neutral" : "attention",
    });
  }
  return badges;
}

/**
 * Searchable catalog sheet shared by the workspace New Order and the offline
 * local counter. Tapping a row adds it to the order; the picker stays open so
 * several items can be added in a row.
 */
export function OrderItemPickerSheet({
  open,
  onOpenChange,
  items,
  loading,
  error,
  categories,
  onFilterChange,
  total,
  hasNext,
  loadingMore,
  onLoadMore,
  addedCounts,
  onAdd,
  onCreateItem,
  onNewItem,
}: OrderItemPickerSheetProps) {
  const [search, setSearch] = useState("");
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [newItemOpen, setNewItemOpen] = useState(false);
  const [newItem, setNewItem] = useState({ name: "", price: "" });
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState("");

  useEffect(() => {
    if (!open) return;
    setSearch("");
    setCategoryId(null);
    setNewItemOpen(false);
    setNewItem({ name: "", price: "" });
    setCreateError("");
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(() => onFilterChange(search.trim(), categoryId), 180);
    return () => clearTimeout(timer);
  }, [search, categoryId, open, onFilterChange]);

  const totalAdded = useMemo(
    () => Object.values(addedCounts).reduce((sum, count) => sum + count, 0),
    [addedCounts],
  );

  const createAndAdd = async () => {
    if (!onCreateItem) return;
    const name = newItem.name.trim();
    if (!name) return;
    setCreating(true);
    setCreateError("");
    try {
      const price = Number(newItem.price.replace(/[₹,\s]/g, "")) || 0;
      await onCreateItem({ name, pricePaise: Math.round(price * 100) });
      setNewItem({ name: "", price: "" });
      setNewItemOpen(false);
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : "Could not create item.");
    } finally {
      setCreating(false);
    }
  };

  return (
    <AdaptiveSheet
      open={open}
      onOpenChange={onOpenChange}
      title="Add item"
      description="Tap items to add them to this order."
      footer={
        <Button className="w-full" size="lg" onClick={() => onOpenChange(false)}>
          Done{totalAdded > 0 ? ` · ${totalAdded} added` : ""}
        </Button>
      }
    >
      <div className="space-y-3 pb-2">
        <SearchInput
          aria-label="Search items"
          placeholder="Search items by name"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          onClear={() => setSearch("")}
          loading={loading && search.trim().length > 0}
        />

        {categories.length > 0 ? (
          <div
            className="no-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1"
            role="group"
            aria-label="Filter by category"
          >
            <button
              type="button"
              aria-pressed={categoryId === null}
              onClick={() => setCategoryId(null)}
              className={cn(
                "min-h-9 shrink-0 rounded-full px-3.5 text-[13px] font-medium",
                categoryId === null
                  ? "bg-brand-50 text-brand-700 ring-1 ring-brand-200"
                  : "border border-border-subtle bg-surface text-ink-secondary",
              )}
            >
              All
            </button>
            {categories.map((category) => (
              <button
                key={category.id}
                type="button"
                aria-pressed={categoryId === category.id}
                onClick={() => setCategoryId(category.id)}
                className={cn(
                  "min-h-9 shrink-0 rounded-full px-3.5 text-[13px] font-medium",
                  categoryId === category.id
                    ? "bg-brand-50 text-brand-700 ring-1 ring-brand-200"
                    : "border border-border-subtle bg-surface text-ink-secondary",
                )}
              >
                {category.name}
              </button>
            ))}
          </div>
        ) : null}

        {error ? (
          <p role="alert" className="spatial-banner rounded-xl border-danger-200 bg-danger-50 px-3 py-2 text-[13px] text-danger-700">
            {error}
          </p>
        ) : null}

        {loading && items.length === 0 ? (
          <p className="px-1 py-3 text-[14px] text-ink-muted">Loading items…</p>
        ) : items.length === 0 ? (
          <p className="spatial-inset rounded-xl border border-dashed border-border-strong px-3 py-3 text-center text-[13px] text-ink-secondary">
            {search.trim()
              ? `No items match "${search.trim()}".`
              : "No items in your shop yet."}
          </p>
        ) : (
          <ul className="space-y-2">
            {items.map((item) => {
              const count = addedCounts[item.id] ?? 0;
              const badges = itemBadges(item);
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => onAdd(item)}
                    aria-label={`Add ${item.name}`}
                    className={cn(
                      "spatial-card flex w-full items-center gap-3 rounded-xl p-2.5 text-left transition-colors",
                      count > 0
                        ? "border-brand-200 ring-1 ring-brand-200"
                        : "hover:bg-surface-subtle/50",
                    )}
                  >
                    {item.imageUrl ? (
                      <img
                        src={item.imageUrl}
                        alt=""
                        loading="lazy"
                        className="h-12 w-12 shrink-0 rounded-lg object-cover"
                      />
                    ) : (
                      <span
                        aria-hidden="true"
                        className="spatial-inset grid h-12 w-12 shrink-0 place-items-center rounded-lg text-sm font-semibold text-brand-700"
                      >
                        {item.name.slice(0, 1).toUpperCase()}
                      </span>
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px] font-medium text-ink-primary">
                        {item.name}
                      </span>
                      <span className="block text-[13px] text-ink-secondary">
                        {itemUnitPriceLabel(item)}
                        {item.unitLabel ? ` / ${item.unitLabel}` : ""}
                      </span>
                      {badges.length > 0 ? (
                        <span className="mt-1 flex flex-wrap gap-1">
                          {badges.map((badge) => (
                            <ItemBadge key={badge.label} tone={badge.tone}>
                              {badge.label}
                            </ItemBadge>
                          ))}
                        </span>
                      ) : null}
                    </span>
                    <span
                      aria-hidden="true"
                      className={cn(
                        "grid h-9 w-9 shrink-0 place-items-center rounded-full text-[13px] font-semibold",
                        count > 0
                          ? "bg-brand-600 text-ink-inverse"
                          : "spatial-inset text-brand-700",
                      )}
                    >
                      {count > 0 ? (
                        <span className="flex items-center gap-0.5">
                          <Check className="h-3.5 w-3.5" />
                          {count}
                        </span>
                      ) : (
                        <Plus className="h-4 w-4" />
                      )}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}

        {onLoadMore ? (
          <LoadMore
            shown={items.length}
            total={total ?? items.length}
            hasNext={Boolean(hasNext)}
            loading={Boolean(loadingMore)}
            onLoadMore={onLoadMore}
          />
        ) : null}

        {onNewItem ? (
          <div className="spatial-inset space-y-2 rounded-xl p-3">
            <p className="text-[13px] font-medium text-ink-secondary">
              Don&apos;t see it in your catalog?
            </p>
            <Button
              variant="secondary"
              className="w-full"
              leading={<Plus className="h-4 w-4" />}
              onClick={() => void onNewItem()}
            >
              New item
            </Button>
          </div>
        ) : onCreateItem ? (
          <div className="spatial-inset space-y-2 rounded-xl p-3">
            {newItemOpen || items.length === 0 ? (
              <>
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[13px] font-medium text-ink-secondary">
                    Create an item and add it
                  </p>
                  {items.length > 0 ? (
                    <button
                      type="button"
                      aria-label="Close new item form"
                      onClick={() => setNewItemOpen(false)}
                      className="grid h-8 w-8 place-items-center rounded-full text-ink-muted"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  ) : null}
                </div>
                <TextInput
                  label="Name"
                  placeholder="Enter item name"
                  value={newItem.name}
                  onChange={(event) =>
                    setNewItem((current) => ({ ...current, name: event.target.value }))
                  }
                />
                <MoneyInput
                  label="Price"
                  hint="optional"
                  placeholder="0"
                  value={newItem.price}
                  onChange={(event) =>
                    setNewItem((current) => ({ ...current, price: event.target.value }))
                  }
                />
                {createError ? (
                  <p role="alert" className="text-[12px] text-danger-700">
                    {createError}
                  </p>
                ) : null}
                <Button
                  className="w-full"
                  loading={creating}
                  disabled={!newItem.name.trim()}
                  onClick={() => void createAndAdd()}
                >
                  Create &amp; add
                </Button>
              </>
            ) : (
              <Button
                variant="secondary"
                className="w-full"
                leading={<Plus className="h-4 w-4" />}
                onClick={() => setNewItemOpen(true)}
              >
                New item
              </Button>
            )}
          </div>
        ) : null}
      </div>
    </AdaptiveSheet>
  );
}
