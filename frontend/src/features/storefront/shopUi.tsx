import { Check, Loader2, Minus, MessageCircle, Plus } from "lucide-react";
import type {
  ButtonHTMLAttributes,
  InputHTMLAttributes,
  ReactNode,
  TextareaHTMLAttributes,
} from "react";

import { formatItemPriceLabel, formatPaise } from "../../lib/money";
import { cn } from "../../lib/utils";

/**
 * Presentational pieces shared by the customer storefront and the merchant
 * "shop view". Keeping them in one module is what guarantees the merchant sees
 * exactly what the customer sees.
 */

export interface ModifierOption {
  id: string;
  label: string;
  price_delta_paise: number;
  track_inventory?: boolean;
  stock_qty?: number | null;
}

export interface ModifierGroup {
  id: string;
  name: string;
  selection_type: "single" | "multiple";
  is_required: boolean;
  min_select: number;
  max_select: number | null;
  options: ModifierOption[];
}

export interface Variant {
  id: string;
  label: string;
  option1: string;
  option2?: string | null;
  option3?: string | null;
  price_paise: number | null;
  compare_at_price_paise: number | null;
  duration_mins: number | null;
  recurring_interval?: string | null;
  is_active: boolean;
  availability_badge?: "available" | "low_stock" | "out_of_stock";
  media_id?: string | null;
}

export interface StoreItem {
  id: string;
  slug: string;
  category_id: string | null;
  name: string;
  description: string | null;
  highlights?: string[];
  customer_note_prompt?: string | null;
  base_price_paise: number | null;
  compare_at_price_paise: number | null;
  pricing_mode: string;
  fulfillment_type: string;
  recurring_interval?: string | null;
  timing_mode: string;
  schedule_label?: string | null;
  max_advance_days?: number | null;
  availability_badge: "available" | "low_stock" | "out_of_stock";
  min_order_qty: number;
  max_order_qty: number | null;
  qty_step: number;
  unit_label: string | null;
  duration_mins: number | null;
  lead_time_mins: number | null;
  max_qty_per_order?: number | null;
  tags?: string[];
  is_featured?: boolean;
  track_inventory?: boolean;
  is_out_of_stock?: boolean;
  media: Array<{
    id: string;
    url: string;
    alt_text?: string | null;
    og_thumb_url?: string | null;
  }>;
  variants: Variant[];
  modifier_groups: ModifierGroup[];
}

export function SfChip({
  selected,
  onClick,
  children,
}: {
  selected: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      aria-pressed={selected}
      className={cn(
        "spatial-sf-chip flex min-h-11 shrink-0 items-center gap-1.5 rounded-full px-4 text-[13px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-sf-primary/40",
        selected
          ? "spatial-sf-filled text-sf-on-primary shadow-sf-1"
          : "bg-sf-surface-container-low text-sf-on-surface-variant hover:bg-sf-surface-container-high",
      )}
    >
      {selected ? <Check className="h-3.5 w-3.5" /> : null}
      {children}
    </button>
  );
}

/** Lowest active variant price wins; the base price is only a fallback. */
export function displayPrice(item: StoreItem): number | null {
  const variantPrices = item.variants
    .filter((entry) => entry.is_active && entry.price_paise != null)
    .map((entry) => entry.price_paise as number);
  return variantPrices.length ? Math.min(...variantPrices) : item.base_price_paise;
}

/**
 * Same wording as the backend Open Graph price label (`_price_label` in
 * `backend/src/app/og_injector.py`), so the browser title and the shared
 * preview never disagree.
 */
export function itemPriceLabel(item: StoreItem): string {
  const variantPrices = item.variants
    .filter((entry) => entry.is_active && entry.price_paise != null)
    .map((entry) => entry.price_paise as number);
  const base = variantPrices.length ? Math.min(...variantPrices) : item.base_price_paise;
  if (item.pricing_mode === "ask_price" || base == null) return "Ask for Price";
  const label = formatPaise(base);
  if (item.pricing_mode === "starts_from" || variantPrices.length > 1) {
    return `Starts from ${label}`;
  }
  if (base === 0) return "Free";
  return label;
}

export function SfPrice({
  paise,
  pricingMode,
  className,
}: {
  paise: number | null | undefined;
  pricingMode?: string | null;
  className?: string;
}) {
  return (
    <span className={cn("text-[15px] font-semibold tabular-nums text-sf-on-surface", className)}>
      {formatItemPriceLabel(pricingMode, paise)}
    </span>
  );
}

export type SfVariant = "filled" | "tonal" | "outlined" | "text" | "elevated";

export function SfButton({
  variant = "filled",
  leading,
  loading = false,
  className,
  children,
  disabled,
  type = "button",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: SfVariant;
  leading?: ReactNode;
  loading?: boolean;
}) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      className={cn(
        "spatial-sf-key inline-flex min-h-12 items-center justify-center gap-2 rounded-full px-6 text-sm font-semibold outline-none disabled:cursor-not-allowed disabled:opacity-40",
        variant === "filled" && "spatial-sf-filled shadow-sf-1",
        variant === "tonal" && "spatial-sf-tonal bg-sf-secondary-container text-sf-on-secondary-container",
        variant === "outlined" && "spatial-sf-outlined border-sf-outline text-sf-primary",
        variant === "text" && "text-sf-primary hover:bg-sf-primary/5",
        variant === "elevated" &&
          "spatial-sf-outlined bg-sf-surface-container-lowest text-sf-primary shadow-sf-1 hover:shadow-sf-2",
        className,
      )}
      {...props}
    >
      {loading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : leading}
      {children}
    </button>
  );
}

export function ItemCard({
  item,
  onOpen,
  onQuickAdd,
  cartQty = 0,
  compact = false,
  action,
  statusBadge,
  archived = false,
}: {
  item: StoreItem;
  onOpen: (item: StoreItem) => void;
  onQuickAdd?: (item: StoreItem, delta: number) => void;
  cartQty?: number;
  compact?: boolean;
  /** Merchant mode: replaces the customer add / stepper control. */
  action?: ReactNode;
  /** Extra badge shown with the stock badges (for example Archived). */
  statusBadge?: ReactNode;
  /** Merchant mode: clearly marks an item that is not live. */
  archived?: boolean;
}) {
  const price = displayPrice(item);
  const activeVariants = item.variants.filter((entry) => entry.is_active);
  const hasOptions = activeVariants.length > 0;
  const soldOut = item.availability_badge === "out_of_stock";
  const canQuickAdd =
    Boolean(onQuickAdd) &&
    !soldOut &&
    !hasOptions &&
    item.modifier_groups.length === 0 &&
    item.timing_mode === "none" &&
    item.pricing_mode !== "ask_price";
  const compare = item.compare_at_price_paise;
  const optionBadge = soldOut
    ? null
    : hasOptions
      ? `${activeVariants.length} option${activeVariants.length === 1 ? "" : "s"}`
      : item.timing_mode === "exact_slot"
        ? item.duration_mins
          ? `${item.duration_mins} min`
          : "Book a slot"
        : item.recurring_interval
          ? `${item.recurring_interval} plan`
          : item.timing_mode === "date_window"
            ? "Book a date"
            : null;
  const quick = action ?? (canQuickAdd ? <QuickAdd qty={cartQty} onChange={(delta) => onQuickAdd?.(item, delta)} /> : null);

  if (compact) {
    return (
      <div className="flex h-full flex-col text-left">
        <div
          className={cn(
            "relative aspect-square w-full overflow-hidden rounded-sf-lg bg-sf-surface-container-low shadow-sf-1 ring-1 ring-sf-outline-variant/60",
            archived && "ring-2 ring-sf-error/50",
          )}
        >
          <button
            onClick={() => onOpen(item)}
            aria-label={`Open ${item.name}`}
            className="absolute inset-0 h-full w-full active:scale-[0.99]"
          >
            {item.media[0] ? (
              <img
                src={item.media[0].url}
                alt=""
                loading="lazy"
                className={cn("h-full w-full object-cover", archived && "opacity-60 grayscale")}
              />
            ) : (
              <span className="grid h-full w-full place-items-center bg-sf-surface-container-high text-lg font-semibold text-sf-on-surface-variant">
                {item.name.slice(0, 1).toUpperCase()}
              </span>
            )}
          </button>
          <div className="absolute bottom-2 right-2">
            {quick ?? (
              <button
                type="button"
                aria-label={`Open ${item.name}`}
                onClick={() => onOpen(item)}
                className="spatial-sf-key spatial-sf-filled grid h-11 w-11 shrink-0 place-items-center rounded-full shadow-sf-1 outline-none focus-visible:ring-2 focus-visible:ring-sf-primary/40"
              >
                <Plus className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
        <button onClick={() => onOpen(item)} className="min-w-0 flex-1 px-1 pt-1.5 text-left">
          <span className="block truncate text-[13px] font-semibold">{item.name}</span>
          <SfPrice
            paise={price}
            pricingMode={item.pricing_mode}
            className="mt-0.5 block text-[12px]"
          />
          {compare != null && price != null && compare > price ? (
            <span className="block text-[11px] text-sf-outline line-through">
              {formatPaise(compare)}
            </span>
          ) : null}
          {optionBadge ? (
            <span className="mt-0.5 block text-[11px] text-sf-outline">{optionBadge}</span>
          ) : null}
          {statusBadge ? <span className="mt-1 block">{statusBadge}</span> : null}
        </button>
      </div>
    );
  }

  return (
    <div
      className={cn(
        "flex h-full w-full min-w-0 items-center gap-3 rounded-sf-lg bg-sf-surface-container-lowest p-3 text-left shadow-sf-1 ring-1 ring-sf-outline-variant/60 transition hover:bg-sf-surface-container-low",
        archived && "bg-sf-error-container/10 ring-2 ring-sf-error/50",
      )}
    >
      <button
        onClick={() => onOpen(item)}
        className="flex min-w-0 flex-1 items-center gap-3 text-left active:scale-[0.99]"
      >
        {item.media[0] ? (
          <img
            src={item.media[0].url}
            alt=""
            loading="lazy"
            className={cn(
              "h-20 w-20 shrink-0 rounded-sf-md object-cover sm:h-24 sm:w-24",
              archived && "opacity-60 grayscale",
            )}
          />
        ) : (
          <span className="grid h-20 w-20 shrink-0 place-items-center rounded-sf-md bg-sf-surface-container-high text-lg font-semibold text-sf-on-surface-variant sm:h-24 sm:w-24">
            {item.name.slice(0, 1).toUpperCase()}
          </span>
        )}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[16px] font-semibold leading-snug">
            {item.name}
          </span>
          {item.description ? (
            <span className="line-clamp-2 text-[13px] leading-snug text-sf-on-surface-variant">
              {item.description}
            </span>
          ) : null}
          <span className="mt-1.5 flex flex-wrap items-center gap-2">
            <SfPrice paise={price} pricingMode={item.pricing_mode} className="text-[16px]" />
            {compare != null && price != null && compare > price ? (
              <span className="text-xs text-sf-outline line-through">
                {formatPaise(compare)}
              </span>
            ) : null}
            {optionBadge ? (
              <span className="spatial-badge rounded-full bg-sf-surface-container-high px-2 py-0.5 text-sf-on-surface-variant">
                {optionBadge}
              </span>
            ) : null}
            {item.availability_badge !== "available" ? (
              <span
                className={cn(
                  "rounded-full px-2 py-0.5 text-[11px] font-semibold",
                  item.availability_badge === "low_stock"
                    ? "bg-sf-tertiary-container text-sf-on-tertiary-container"
                    : "bg-sf-error-container text-sf-on-error-container",
                )}
              >
                {item.availability_badge === "low_stock"
                  ? "Low stock"
                  : "Out of stock · Ask"}
              </span>
            ) : null}
            {statusBadge}
          </span>
        </span>
      </button>
      {quick ?? (
        <button
          type="button"
          aria-label={soldOut ? `Ask about ${item.name}` : `Open ${item.name}`}
          onClick={() => onOpen(item)}
          className={cn(
            "spatial-sf-key grid h-11 w-11 shrink-0 place-items-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-sf-primary/40",
            soldOut
              ? "bg-sf-surface-container-highest text-sf-on-surface-variant"
              : "spatial-sf-filled text-sf-on-primary",
          )}
        >
          {soldOut ? <MessageCircle className="h-4 w-4" /> : <Plus className="h-5 w-5" />}
        </button>
      )}
    </div>
  );
}

/** Inline stepper: one tap adds, then − / + adjust without opening the sheet. */
function QuickAdd({ qty, onChange }: { qty: number; onChange: (delta: number) => void }) {
  if (qty <= 0) {
    return (
      <button
        type="button"
        aria-label="Add to cart"
        onClick={() => onChange(1)}
        className="spatial-sf-key spatial-sf-filled grid h-11 w-11 shrink-0 place-items-center rounded-full shadow-sf-1 outline-none focus-visible:ring-2 focus-visible:ring-sf-primary/40"
      >
        <Plus className="h-5 w-5" />
      </button>
    );
  }
  return (
    <div className="spatial-sf-key spatial-sf-filled flex shrink-0 items-center gap-0.5 rounded-full p-0.5 shadow-sf-1">
      <button
        type="button"
        aria-label="Remove one"
        onClick={() => onChange(-1)}
        className="grid h-10 w-10 place-items-center rounded-full transition active:scale-95"
      >
        <Minus className="h-4 w-4" />
      </button>
      <span className="min-w-5 text-center text-[13px] font-semibold tabular-nums">{qty}</span>
      <button
        type="button"
        aria-label="Add one"
        onClick={() => onChange(1)}
        className="grid h-10 w-10 place-items-center rounded-full transition active:scale-95"
      >
        <Plus className="h-4 w-4" />
      </button>
    </div>
  );
}

/** Sunday-first to match Date.getDay(). */
export const DAY_KEYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
export const DAY_ROWS = [
  ["mon", "Monday"],
  ["tue", "Tuesday"],
  ["wed", "Wednesday"],
  ["thu", "Thursday"],
  ["fri", "Friday"],
  ["sat", "Saturday"],
  ["sun", "Sunday"],
] as const;

/** One value from the flexible weekly_hours shapes the API accepts. */
function windowLabel(value: unknown): string | null {
  if (!value) return null;
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    if (value.length === 2 && typeof value[0] === "string") {
      return `${value[0]} - ${value[1]}`;
    }
    const labels = value.map(windowLabel).filter(Boolean);
    return labels.length ? labels.join(", ") : null;
  }
  if (typeof value === "object") {
    const row = value as Record<string, unknown>;
    const open = row.open ?? row.start;
    const close = row.close ?? row.end;
    if (open && close) return `${String(open).slice(0, 5)} - ${String(close).slice(0, 5)}`;
  }
  return null;
}

/** Normalize weekly_hours into day key -> display label. */
export function hoursByDay(raw: Record<string, unknown> | null): Record<string, string> {
  if (!raw) return {};
  const result: Record<string, string> = {};
  const put = (day: unknown, value: unknown) => {
    const key = String(day ?? "").slice(0, 3).toLowerCase();
    if (!(DAY_KEYS as readonly string[]).includes(key)) return;
    const label = windowLabel(value);
    if (label) result[key] = label;
  };
  const windows = (raw as { windows?: unknown }).windows;
  if (Array.isArray(windows)) {
    for (const entry of windows as Array<Record<string, unknown>>) put(entry.day, entry);
    return result;
  }
  for (const [day, value] of Object.entries(raw)) put(day, value);
  return result;
}

export interface CartLine {
  key: string;
  item: StoreItem;
  variant: Variant | null;
  modifiers: ModifierOption[];
  qty: number;
  note: string;
  startsAt?: string | null;
  endsAt?: string | null;
  slotLabel?: string;
  preferredDate?: string | null;
  preferredWindow?: string | null;
}


/** Preferred windows the backend understands for date-window bookings. */
export const WINDOW_OPTIONS = [
  { value: "morning", label: "Morning" },
  { value: "afternoon", label: "Afternoon" },
  { value: "evening", label: "Evening" },
  { value: "anytime", label: "Anytime" },
] as const;
export function SfField({
  label,
  hint,
  className,
  prefix,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { label?: string; hint?: string; prefix?: string }) {
  return (
    <div>
      {label ? (
        <div className="mb-1.5 flex items-baseline justify-between gap-2">
          <span className="text-[13px] font-medium text-sf-on-surface-variant">{label}</span>
          {hint ? <span className="text-xs text-sf-outline">{hint}</span> : null}
        </div>
      ) : null}
      <div className="relative">
        {prefix ? (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-[16px] font-medium text-sf-on-surface-variant"
          >
            {prefix}
          </span>
        ) : null}
        <input
          className={cn(
            "spatial-sf-field h-14 w-full rounded-sf-md px-4 text-[16px] text-sf-on-surface transition placeholder:text-sf-outline",
            prefix && "pl-14",
            className,
          )}
          {...props}
        />
      </div>
    </div>
  );
}

export function SfTextArea({
  label,
  hint,
  className,
  ...props
}: TextareaHTMLAttributes<HTMLTextAreaElement> & { label?: string; hint?: string }) {
  return (
    <div>
      {label ? (
        <div className="mb-1.5 flex items-baseline justify-between gap-2">
          <span className="text-[13px] font-medium text-sf-on-surface-variant">{label}</span>
          {hint ? <span className="text-xs text-sf-outline">{hint}</span> : null}
        </div>
      ) : null}
      <textarea
        className={cn(
          "spatial-sf-field min-h-24 w-full rounded-sf-md px-4 py-3 text-[16px] text-sf-on-surface transition placeholder:text-sf-outline",
          className,
        )}
        {...props}
      />
    </div>
  );
}

export const ACCENT_PRESETS = [
  { value: "teal", label: "Midnight Slate", color: "#2F446E" },
  { value: "terracotta", label: "Taupe", color: "#4A4238" },
  { value: "forest", label: "Deep Sage", color: "#33463D" },
  { value: "indigo", label: "Graphite", color: "#232936" },
  { value: "maroon", label: "Plum Graphite", color: "#4B2E3D" },
] as const;

export type AccentPreset = (typeof ACCENT_PRESETS)[number]["value"];
