import { ArrowLeft, ArrowRight, Check, Eye, EyeOff, Package, Pencil, Plus, Trash2 } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode, type TouchEvent } from "react";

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
import { cn } from "../../lib/utils";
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
  // Create-flow (Q&A) state; edit mode keeps the full form below.
  const [flowStep, setFlowStep] = useState<string>("name");
  const [flowTouched, setFlowTouched] = useState<{ visibility: boolean; stock: boolean }>({
    visibility: false,
    stock: false,
  });

  const openAdd = () => {
    setEditing(null);
    setForm(EMPTY_FORM);
    setVariants(emptyVariantDraft);
    setError("");
    setFlowStep("name");
    setFlowTouched({ visibility: false, stock: false });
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

  // Create mode: short Q&A flow over the local field set. Name + price are
  // mandatory; once answered, Save is always available and the rest is
  // "add more details" at the user's pace. Edit mode below is untouched.
  const flowSteps = ["name", "price", "visibility", "stock", "closing"];
  const flowIndex = Math.max(0, flowSteps.indexOf(flowStep));
  const currentFlowStep = flowSteps[flowIndex];
  const nameAnswered = form.name.trim().length > 0;
  const priceValue = Number(String(form.price).replace(/[^0-9.]/g, ""));
  const priceAnswered = Number.isFinite(priceValue) && priceValue > 0;
  const mandatoryComplete = nameAnswered && priceAnswered;
  const nextFlow = () => setFlowStep(flowSteps[Math.min(flowIndex + 1, flowSteps.length - 1)]);
  const backFlow = () => setFlowStep(flowSteps[Math.max(flowIndex - 1, 0)]);
  const stepCanContinue =
    currentFlowStep === "name" ? nameAnswered : currentFlowStep === "price" ? priceAnswered : true;

  const flowAnswers: Array<{ step: string; label: string; value: string }> = [];
  if (nameAnswered) flowAnswers.push({ step: "name", label: "Name", value: form.name.trim() });
  if (priceAnswered) flowAnswers.push({ step: "price", label: "Price", value: `₹${priceValue}` });
  if (flowTouched.visibility) {
    flowAnswers.push({
      step: "visibility",
      label: "Shop page",
      value: form.isPublic ? "Public" : "Only me",
    });
  }
  if (form.trackStock) {
    flowAnswers.push({
      step: "stock",
      label: "Stock",
      value: form.stock ? `${form.stock} in stock` : "Tracking",
    });
  }

  const flowChoice = (
    selected: boolean,
    onPick: () => void,
    icon: ReactNode,
    title: string,
    hint: string,
  ) => (
    <button
      type="button"
      onClick={onPick}
      aria-pressed={selected}
      className={cn(
        "flex w-full items-start gap-3 rounded-3xl border p-4 text-left transition active:scale-[0.99]",
        selected
          ? "border-brand-600 bg-brand-50/60"
          : "border-border-subtle bg-surface hover:bg-surface-subtle",
      )}
    >
      <span
        className={cn(
          "grid h-11 w-11 shrink-0 place-items-center rounded-2xl",
          selected ? "bg-brand-600 text-white" : "bg-surface-subtle text-ink-secondary",
        )}
      >
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-base font-semibold text-ink">{title}</span>
        <span className="block text-sm text-ink-secondary">{hint}</span>
      </span>
      {selected ? <Check className="mt-1 h-4 w-4 shrink-0 text-brand-700" /> : null}
    </button>
  );

  const FLOW_INPUT =
    "h-14 rounded-2xl border-transparent bg-surface-subtle px-4 text-lg focus:border-brand-600 focus:bg-surface";

  const flowQuestion = (title: string, helper: string | undefined, children: ReactNode) => (
    <div className="space-y-4 rounded-3xl border border-border-subtle bg-surface p-5 shadow-card">
      <div>
        <h3 className="text-xl font-semibold tracking-tight text-ink">{title}</h3>
        {helper ? <p className="mt-1 text-sm text-ink-secondary">{helper}</p> : null}
      </div>
      {children}
    </div>
  );

  const renderFlowStep = () => {
    switch (currentFlowStep) {
      case "price":
        return flowQuestion("What's the price?", undefined, (
          <MoneyInput
            aria-label="Price"
            autoFocus
            className="h-14 rounded-2xl text-xl"
            placeholder="40"
            value={form.price}
            onChange={(event) => setForm((current) => ({ ...current, price: event.target.value }))}
            onKeyDown={(event) => {
              if (event.key === "Enter" && priceAnswered) {
                event.preventDefault();
                nextFlow();
              }
            }}
          />
        ));
      case "visibility":
        return flowQuestion("Show it on your shop page?", undefined, (
          <div className="space-y-2">
            {flowChoice(
              form.isPublic,
              () => {
                setForm((current) => ({ ...current, isPublic: true }));
                setFlowTouched((current) => ({ ...current, visibility: true }));
                nextFlow();
              },
              <Eye className="h-5 w-5" />,
              "Public",
              "Shown on your shop page",
            )}
            {flowChoice(
              !form.isPublic,
              () => {
                setForm((current) => ({ ...current, isPublic: false }));
                setFlowTouched((current) => ({ ...current, visibility: true }));
                nextFlow();
              },
              <EyeOff className="h-5 w-5" />,
              "Only me",
              "Hidden from the shop page — for your records only",
            )}
          </div>
        ));
      case "stock":
        return flowQuestion("Keep stock count?", "Only if you count what's left.", (
          <div className="space-y-3">
            <div className="space-y-2">
              {flowChoice(
                form.trackStock,
                () => {
                  setForm((current) => ({ ...current, trackStock: true }));
                  setFlowTouched((current) => ({ ...current, stock: true }));
                },
                <Package className="h-5 w-5" />,
                "Yes, count stock",
                "Count what is left as orders come in",
              )}
              {flowChoice(
                !form.trackStock,
                () => {
                  setForm((current) => ({ ...current, trackStock: false }));
                  setFlowTouched((current) => ({ ...current, stock: true }));
                  nextFlow();
                },
                <Check className="h-5 w-5" />,
                "No, don't track",
                "Always available — most items don't need counting",
              )}
            </div>
            {form.trackStock ? (
              <TextInput
                aria-label="Stock quantity"
                inputMode="numeric"
                className={FLOW_INPUT}
                placeholder="How many do you have?"
                value={form.stock}
                onChange={(event) =>
                  setForm((current) => ({ ...current, stock: event.target.value }))
                }
              />
            ) : null}
          </div>
        ));
      case "closing":
        return (
          <div className="space-y-3 rounded-2xl border border-border-subtle bg-surface p-4 text-center">
            <span className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-positive-50 text-positive-700">
              <Check className="h-6 w-6" />
            </span>
            <h3 className="text-base font-semibold text-ink">That's enough to save.</h3>
            <p className="text-[13px] text-ink-secondary">
              Sizes &amp; options can be added anytime — tap this item later and
              choose Edit. Nothing is lost by saving now.
            </p>
          </div>
        );
      default: // name
        return flowQuestion("What's it called?", undefined, (
          <TextInput
            aria-label="Item name"
            autoFocus
            className={FLOW_INPUT}
            placeholder="Masala Chai"
            value={form.name}
            onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))}
            onKeyDown={(event) => {
              if (event.key === "Enter" && nameAnswered) {
                event.preventDefault();
                nextFlow();
              }
            }}
          />
        ));
    }
  };

  const flowSummary = (
    <div className="space-y-2.5" aria-live="polite">
      <div className="flex items-center gap-2.5">
        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-subtle">
          <div
            className="h-full rounded-full bg-brand-600 transition-all duration-300"
            style={{ width: `${Math.round(((flowIndex + 1) / flowSteps.length) * 100)}%` }}
          />
        </div>
        <span className="shrink-0 text-[11px] font-medium tabular-nums text-ink-muted">
          {flowIndex + 1}/{flowSteps.length}
        </span>
      </div>
      {flowAnswers.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {flowAnswers.map((answer) => (
            <button
              key={answer.step}
              type="button"
              aria-label={`Edit ${answer.label}: ${answer.value}`}
              onClick={() => setFlowStep(answer.step)}
              className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-surface-subtle py-1.5 pl-3 pr-2.5 text-[13px] transition hover:bg-brand-50"
            >
              <span className="shrink-0 text-ink-muted">{answer.label}</span>
              <span className="max-w-44 truncate font-medium text-ink">{answer.value}</span>
              <Pencil className="h-3 w-3 shrink-0 text-ink-muted" />
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );

  const flowTouchX = useRef<number | null>(null);
  const onFlowTouchStart = (event: TouchEvent<HTMLDivElement>) => {
    flowTouchX.current = event.touches[0]?.clientX ?? null;
  };
  const onFlowTouchEnd = (event: TouchEvent<HTMLDivElement>) => {
    if (flowTouchX.current === null) return;
    const dx = (event.changedTouches[0]?.clientX ?? 0) - flowTouchX.current;
    flowTouchX.current = null;
    if (dx < -56 && stepCanContinue) nextFlow();
    else if (dx > 56 && flowIndex > 0) backFlow();
  };

  const flowFooter = (
    <div className="flex items-center pt-1">
      <span className="flex-1" />
      <div className="flex items-center gap-2">
        {flowIndex > 0 ? (
          <button
            type="button"
            aria-label="Back"
            onClick={backFlow}
            className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-surface-subtle text-ink-secondary transition hover:bg-surface-hover"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
        ) : null}
        {currentFlowStep !== "closing" ? (
          <button
            type="button"
            aria-label="Continue"
            disabled={!stepCanContinue}
            onClick={nextFlow}
            className={`grid h-12 w-12 shrink-0 place-items-center rounded-full transition disabled:cursor-not-allowed ${
              mandatoryComplete
                ? "bg-surface-subtle text-ink-secondary hover:bg-surface-hover disabled:opacity-70"
                : "bg-brand-600 text-white hover:bg-brand-700 disabled:bg-surface-subtle disabled:text-ink-muted"
            }`}
          >
            <ArrowRight className="h-5 w-5" />
          </button>
        ) : null}
      </div>
      <div className="flex flex-1 items-center justify-end">
        {mandatoryComplete || currentFlowStep === "closing" ? (
          <button
            type="button"
            disabled={!mandatoryComplete}
            onClick={() => void save()}
            className="h-12 shrink-0 rounded-full bg-brand-600 px-5 text-base font-semibold text-white transition hover:bg-brand-700 disabled:opacity-60"
          >
            Save now
          </button>
        ) : null}
      </div>
    </div>
  );

  const flowBody = (
    <div
      className="space-y-3 touch-pan-y"
      onTouchStart={onFlowTouchStart}
      onTouchEnd={onFlowTouchEnd}
    >
      {flowSummary}
      {renderFlowStep()}
      {flowFooter}
      {error ? (
        <p role="alert" className="rounded-xl bg-danger-50 px-3 py-2 text-[13px] text-danger-700">
          {error}
        </p>
      ) : null}
    </div>
  );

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
          editing ? (
            <div className="flex gap-2">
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
              <Button className="flex-1" size="lg" onClick={() => void save()}>
                Save Item
              </Button>
            </div>
          ) : undefined
        }
      >
        {!editing ? (
          flowBody
        ) : (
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
        )}
      </AdaptiveSheet>
    </div>
  );
}
