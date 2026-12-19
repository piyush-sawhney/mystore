import { Package, Pencil, Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";

import { AdaptiveSheet } from "../../components/ui/AdaptiveSheet";
import { Button } from "../../components/ui/Button";
import { ConfirmButton } from "../../components/ui/ConfirmButton";
import { PageHeader } from "../../components/ui/PageHeader";
import { MoneyInput, Segmented, TextInput } from "../../components/ui/Field";
import { MoneyAmount } from "../../components/ui/MoneyAmount";
import {
  VariantEditor,
  emptyVariantDraft,
  parseVariantAxes,
  variantCombinations,
  variantKey,
  type VariantDraft,
} from "../../components/ui/VariantEditor";
import { rupeesToPaise } from "../../lib/money";
import { useLocal, type ItemInput } from "../LocalProvider";
import type { LocalItem } from "../types";

interface ItemForm {
  name: string;
  price: string;
  trackStock: boolean;
  stock: string;
  isPublic: boolean;
}

const EMPTY_FORM: ItemForm = {
  name: "",
  price: "",
  trackStock: false,
  stock: "",
  isPublic: true,
};

function draftFromItem(item: LocalItem): VariantDraft {
  return {
    axes: item.variantOptions.map((axis) => ({
      name: axis.name,
      values: axis.values,
    })),
    rows: Object.fromEntries(
      item.variants.map((variant) => [
        variantKey([variant.option1, variant.option2, variant.option3]),
        {
          label: variant.label ?? "",
          price: variant.pricePaise != null ? String(variant.pricePaise / 100) : "",
          stock: variant.stockQty != null ? String(variant.stockQty) : "",
        },
      ]),
    ),
  };
}

export function LocalItemsPage({
  intent,
  onIntentDone,
}: {
  intent: string | null;
  onIntentDone: () => void;
}) {
  const { items, addItem, updateItem, deleteItem } = useLocal();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<LocalItem | null>(null);
  const [form, setForm] = useState<ItemForm>(EMPTY_FORM);
  const [variants, setVariants] = useState<VariantDraft>(emptyVariantDraft);
  const [error, setError] = useState("");

  const openAdd = () => {
    setEditing(null);
    setForm(EMPTY_FORM);
    setVariants(emptyVariantDraft);
    setError("");
    setOpen(true);
  };

  const openEdit = (item: LocalItem) => {
    setEditing(item);
    setForm({
      name: item.name,
      price: String(item.pricePaise / 100),
      trackStock: item.trackStock,
      stock: item.stockQty != null ? String(item.stockQty) : "",
      isPublic: item.isPublic,
    });
    setVariants(draftFromItem(item));
    setError("");
    setOpen(true);
  };

  useEffect(() => {
    if (intent === "add") {
      openAdd();
      onIntentDone();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [intent]);

  const save = async () => {
    if (!form.name.trim()) {
      setError("Give the item a name.");
      return;
    }
    const axes = parseVariantAxes(variants.axes);
    const combinations = variantCombinations(axes);
    const input: ItemInput = {
      name: form.name,
      pricePaise: rupeesToPaise(form.price),
      isPublic: form.isPublic,
      trackStock: form.trackStock,
      stockQty: form.trackStock ? Number(form.stock || 0) : null,
      variantOptions: axes,
      variants: combinations.map((options) => ({
        option1: options[0],
        option2: options[1] ?? null,
        option3: options[2] ?? null,
        label: variants.rows[variantKey(options)]?.label?.trim() || undefined,
        pricePaise: variants.rows[variantKey(options)]?.price
          ? rupeesToPaise(variants.rows[variantKey(options)].price)
          : null,
        stockQty: form.trackStock
          ? Number(variants.rows[variantKey(options)]?.stock || 0)
          : null,
      })),
    };
    if (editing) await updateItem(editing.id, input);
    else await addItem(input);
    setOpen(false);
  };

  return (
    <div className="space-y-3">
      <PageHeader
        title="Items"
        actions={
          <Button leading={<Plus className="h-4 w-4" />} onClick={openAdd}>
            Add Item
          </Button>
        }
      />

      {items.length === 0 ? (
        <div className="rounded-2xl border border-border-subtle bg-surface p-6 text-center shadow-card">
          <Package className="mx-auto mb-2 h-6 w-6 text-ink-muted" />
          <p className="text-base font-semibold">No items yet</p>
          <p className="mt-1 text-[15px] text-ink-secondary">
            Add your first item with just a name and price.
          </p>
          <Button className="mt-4" onClick={openAdd}>
            Add First Item
          </Button>
        </div>
      ) : null}

      <ul className="space-y-2">
        {items.map((item) => (
          <li key={item.id}>
            <button
              className="flex w-full items-center gap-3 rounded-2xl border border-border-subtle bg-surface p-3 text-left shadow-card"
              onClick={() => openEdit(item)}
            >
              <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-surface-subtle text-sm font-semibold text-ink-muted">
                {item.name.slice(0, 1).toUpperCase()}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[15px] font-medium">{item.name}</span>
                <span className="mt-0.5 flex items-center gap-1.5 text-[13px] text-ink-secondary">
                  <MoneyAmount paise={item.pricePaise} size="sm" tone="muted" />
                  {item.variants.length > 0 ? <span>· {item.variants.length} options</span> : null}
                  {item.trackStock ? <span>· {item.stockQty ?? 0} in stock</span> : null}
                </span>
              </span>
              <Pencil className="h-4 w-4 shrink-0 text-ink-muted" />
            </button>
          </li>
        ))}
      </ul>

      <AdaptiveSheet
        open={open}
        onOpenChange={setOpen}
        title={editing ? "Edit Item" : "Add Item"}
        footer={
          <div className="flex gap-2">
            {editing ? (
              <ConfirmButton
                variant="danger"
                leading={<Trash2 className="h-4 w-4" />}
                confirmLabel="Tap to remove"
                onConfirm={() => {
                  void deleteItem(editing.id).then(() => setOpen(false));
                }}
              >
                Remove
              </ConfirmButton>
            ) : null}
            <Button className="flex-1" size="lg" onClick={() => void save()}>
              Save Item
            </Button>
          </div>
        }
      >
        <div className="space-y-3">
          <TextInput
            label="Item name"
            autoFocus
            placeholder="Masala Chai"
            value={form.name}
            onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))}
          />
          <MoneyInput
            label="Price"
            placeholder="40"
            value={form.price}
            onChange={(event) => setForm((current) => ({ ...current, price: event.target.value }))}
          />
          <Segmented
            label="Show on shop page"
            value={form.isPublic ? "yes" : "no"}
            onChange={(value) =>
              setForm((current) => ({ ...current, isPublic: value === "yes" }))
            }
            options={[
              { value: "yes", label: "Public" },
              { value: "no", label: "Only me" },
            ]}
          />
          <label className="flex min-h-11 items-center justify-between gap-2 text-[15px]">
            Track stock
            <input
              type="checkbox"
              className="h-5 w-5 accent-[var(--color-brand-600)]"
              checked={form.trackStock}
              onChange={(event) =>
                setForm((current) => ({ ...current, trackStock: event.target.checked }))
              }
            />
          </label>
          {form.trackStock ? (
            <TextInput
              label="Stock quantity"
              inputMode="numeric"
              placeholder="10"
              value={form.stock}
              onChange={(event) =>
                setForm((current) => ({ ...current, stock: event.target.value }))
              }
            />
          ) : null}

          <div className="rounded-xl border border-border-subtle p-3">
            <p className="mb-2 text-base font-semibold">Options & variants</p>
            <VariantEditor value={variants} onChange={setVariants} trackStock={form.trackStock} />
          </div>

          {error ? (
            <p className="rounded-xl bg-danger-50 px-3 py-2 text-[13px] text-danger-700">{error}</p>
          ) : null}
        </div>
      </AdaptiveSheet>
    </div>
  );
}
