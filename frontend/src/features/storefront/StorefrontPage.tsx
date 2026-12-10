import {
  ArrowRight,
  Check,
  Clock,
  Copy,
  MapPin,
  Minus,
  MessageCircle,
  Phone,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";

import { Button } from "../../components/ui/Button";
import { AddressFields } from "../../components/ui/AddressFields";
import { PublicSheet } from "../../components/ui/PublicSheet";
import { TextArea, TextInput } from "../../components/ui/Field";
import { MoneyAmount } from "../../components/ui/MoneyAmount";
import { PlatformBrandingFooter } from "../../components/PlatformBrandingFooter";
import { StatusBadge } from "../../components/ui/StatusBadge";
import { emptyAddress, formatAddress, cityFromLocationLabel, type AddressValue } from "../../lib/address";
import { telLink, waLink } from "../../lib/customerLinks";
import { formatPaise } from "../../lib/money";
import { useAsync } from "../../lib/useAsync";
import { useCopy } from "../../lib/useCopy";
import { cn, initials } from "../../lib/utils";

interface ModifierOption {
  id: string;
  label: string;
  price_delta_paise: number;
}

interface ModifierGroup {
  id: string;
  name: string;
  selection_type: "single" | "multiple";
  is_required: boolean;
  min_select: number;
  max_select: number | null;
  options: ModifierOption[];
}

interface Variant {
  id: string;
  label: string;
  option1: string;
  option2?: string | null;
  option3?: string | null;
  price_paise: number | null;
  compare_at_price_paise: number | null;
  duration_mins: number | null;
  is_active: boolean;
}

interface StoreItem {
  id: string;
  slug: string;
  category_id: string | null;
  name: string;
  description: string | null;
  base_price_paise: number | null;
  compare_at_price_paise: number | null;
  pricing_mode: string;
  item_type: string;
  scheduling_mode: string;
  availability_badge: "available" | "low_stock" | "out_of_stock";
  min_order_qty: number;
  max_order_qty: number | null;
  qty_step: number;
  unit_label: string | null;
  duration_mins: number | null;
  lead_time_mins: number | null;
  media: Array<{ id: string; url: string }>;
  variants: Variant[];
  modifier_groups: ModifierGroup[];
}

interface StorefrontData {
  merchant: { id: string; slug: string; display_name: string; currency: string; timezone: string };
  storefront: {
    is_live: boolean;
    accepting_orders: boolean;
    contact_name: string | null;
    tagline: string | null;
    logo_url: string | null;
    pinned_notice: string | null;
    whatsapp_number: string;
    location_label: string | null;
    full_address: string | null;
    maps_url: string | null;
    fulfillment_modes: string[];
    service_area: string | null;
    order_notes: string[];
    links: Array<{ label: string; url: string }>;
    weekly_hours: Record<string, unknown> | null;
    away_until: string | null;
    away_note: string | null;
  };
  categories: Array<{
    id: string;
    parent_id: string | null;
    name: string;
    slug: string;
    children: Array<{ id: string; name: string; slug: string; items: StoreItem[] }>;
    items: StoreItem[];
  }>;
  featured: StoreItem[];
  items: StoreItem[];
}

interface CartLine {
  key: string;
  item: StoreItem;
  variant: Variant | null;
  modifiers: ModifierOption[];
  qty: number;
  note: string;
  startsAt?: string | null;
  endsAt?: string | null;
  slotLabel?: string;
}

/** Fixed vocabulary shared with the backend OG injector. */
const HIGHLIGHT_TAGS: Record<string, string> = {
  special: "Today's Special",
  new: "Just Added",
  picked: "Picked for You",
  offer: "Featured",
};

export function StorefrontPage() {
  const { slug = "" } = useParams();
  const [shareParams] = useSearchParams();
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<string>("all");
  const [activeItem, setActiveItem] = useState<StoreItem | null>(null);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [requestOpen, setRequestOpen] = useState(false);
  const { copied, copy } = useCopy();
  const [confirmation, setConfirmation] = useState<{
    tracking_url: string;
    order_number: string;
    whatsapp_share_url: string;
  } | null>(null);

  const store = useAsync<StorefrontData>(
    async () => {
      const response = await fetch(`/api/v1/public/s/${slug}`);
      if (!response.ok) throw new Error("Shop not found");
      return (await response.json()) as StorefrontData;
    },
    [slug],
    { enabled: Boolean(slug) },
  );

  const data = store.data;
  useEffect(() => {
    if (!data) return;
    const previous = document.title;
    document.title = `${data.merchant.display_name} | Powered by MyStore`;
    return () => {
      document.title = previous;
    };
  }, [data]);
  const allCategories = useMemo(() => {
    const flat: Array<{ id: string; name: string }> = [];
    for (const root of data?.categories ?? []) {
      flat.push({ id: root.id, name: root.name });
      for (const child of root.children) flat.push({ id: child.id, name: child.name });
    }
    return flat;
  }, [data]);

  const items = useMemo(() => {
    const list = data?.items ?? [];
    const needle = search.trim().toLowerCase();
    return list.filter((item) => {
      if (category !== "all" && item.category_id !== category) return false;
      if (needle && !`${item.name} ${item.description ?? ""}`.toLowerCase().includes(needle))
        return false;
      return true;
    });
  }, [data, category, search]);

  const groups = useMemo(() => {
    if (search.trim() || category !== "all") return null;
    const byCategory = new Map<string, StoreItem[]>();
    for (const item of items) {
      const key = item.category_id ?? "__more";
      byCategory.set(key, [...(byCategory.get(key) ?? []), item]);
    }
    const named = allCategories
      .filter((entry) => byCategory.has(entry.id))
      .map((entry) => ({ id: entry.id, name: entry.name, items: byCategory.get(entry.id)! }));
    const covered = new Set(named.flatMap((group) => group.items.map((item) => item.id)));
    const leftovers = items.filter((item) => !covered.has(item.id));
    if (leftovers.length) named.push({ id: "__more", name: "More items", items: leftovers });
    return named;
  }, [items, allCategories, search, category]);

  // Highlighted share: /shop?hi=item-a,item-b&tag=special
  const highlightSlugs = (shareParams.get("hi") ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .slice(0, 3);
  const highlightLabel =
    HIGHLIGHT_TAGS[(shareParams.get("tag") ?? "").toLowerCase()] ?? "Highlighted";
  const highlighted = highlightSlugs
    .map((itemSlug) => (data?.items ?? []).find((item) => item.slug === itemSlug))
    .filter((item): item is StoreItem => Boolean(item));

  const cartCount = cart.reduce((total, line) => total + line.qty, 0);
  const cartTotal = cart.reduce(
    (total, line) =>
      total +
      line.qty *
        ((line.variant?.price_paise ?? line.item.base_price_paise ?? 0) +
          line.modifiers.reduce((sum, option) => sum + option.price_delta_paise, 0)),
    0,
  );

  const addToCart = (line: CartLine) => {
    setCart((current) => {
      const existing = current.find((entry) => entry.key === line.key);
      if (existing) {
        return current.map((entry) =>
          entry.key === line.key ? { ...entry, qty: entry.qty + line.qty } : entry,
        );
      }
      return [...current, line];
    });
    setActiveItem(null);
  };

  if (store.isLoading) {
    return <StorefrontSkeleton />;
  }

  if (store.error || !data) {
    return (
      <div className="grid min-h-dvh place-items-center bg-canvas px-6 text-center">
        <div>
          <p className="text-lg font-semibold">Shop not found</p>
          <p className="mt-1 text-[15px] text-ink-secondary">
            This shop may be offline or the link is old.
          </p>
          <a href="https://app.in" className="mt-4 inline-block text-brand-600 underline">
            Create your own free shop page →
          </a>
        </div>
      </div>
    );
  }

  const { merchant, storefront } = data;
  const closed = !storefront.is_live || Boolean(storefront.away_until && new Date(storefront.away_until) > new Date());
  const orderingOpen = storefront.accepting_orders && !closed;

  return (
    <div className="min-h-dvh bg-canvas pb-24">
      <header className="border-b border-border-subtle bg-surface px-4 pb-3 pt-[max(1rem,env(safe-area-inset-top))]">
        <div className="mx-auto max-w-2xl">
          <div className="flex items-start gap-3">
            {storefront.logo_url ? (
              <img
                src={storefront.logo_url}
                alt=""
                className="h-14 w-14 shrink-0 rounded-2xl object-cover"
              />
            ) : (
              <span className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl bg-brand-50 text-base font-semibold text-brand-700">
                {initials(merchant.display_name)}
              </span>
            )}
            <div className="min-w-0 flex-1">
              <h1 className="truncate text-xl font-semibold tracking-tight">
                {merchant.display_name}
              </h1>
              <p className="truncate text-[13px] text-ink-secondary">
                {storefront.tagline || storefront.contact_name || "Local shop"}
              </p>
              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                <span
                  className={cn(
                    "rounded-full border px-2.5 py-0.5 text-xs font-medium",
                    closed
                      ? "border-danger-200 bg-danger-50 text-danger-700"
                      : "border-positive-200 bg-positive-50 text-positive-700",
                  )}
                >
                  {closed ? "Closed now" : "Open now"}
                </span>
                {storefront.location_label ? (
                  <span className="flex items-center gap-1 text-xs text-ink-muted">
                    <MapPin className="h-3 w-3" /> {storefront.location_label}
                  </span>
                ) : null}
                {storefront.service_area ? (
                  <span className="text-xs text-ink-muted">· {storefront.service_area}</span>
                ) : null}
              </div>
            </div>
          </div>

          <div className="no-scrollbar -mx-1 mt-3 flex gap-2 overflow-x-auto px-1">
            <a
              href={waLink(storefront.whatsapp_number, `Hi ${merchant.display_name}!`)}
              target="_blank"
              rel="noreferrer"
              className="flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-whatsapp-600 px-3.5 text-[13px] font-medium text-white"
            >
              <MessageCircle className="h-4 w-4" /> WhatsApp
            </a>
            {storefront.whatsapp_number ? (
              <a
                href={telLink(storefront.whatsapp_number)}
                className="flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-border-subtle bg-surface px-3.5 text-[13px] font-medium text-ink-secondary"
              >
                <Phone className="h-4 w-4" /> Call
              </a>
            ) : null}
            {storefront.maps_url ? (
              <a
                href={storefront.maps_url}
                target="_blank"
                rel="noreferrer"
                className="flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-border-subtle bg-surface px-3.5 text-[13px] font-medium text-ink-secondary"
              >
                <MapPin className="h-4 w-4" /> Directions
              </a>
            ) : null}
            {storefront.links.map((link) => (
              <a
                key={`${link.label}-${link.url}`}
                href={link.url}
                target="_blank"
                rel="noreferrer"
                className="flex h-9 shrink-0 items-center rounded-full border border-border-subtle bg-surface px-3.5 text-[13px] font-medium text-ink-secondary"
              >
                {link.label}
              </a>
            ))}
          </div>

          {storefront.pinned_notice ? (
            <p className="mt-2 rounded-lg bg-attention-50 px-3 py-1.5 text-[13px] text-attention-700">
              {storefront.pinned_notice}
            </p>
          ) : null}
          {storefront.full_address ? (
            <p className="mt-2 flex items-start gap-1.5 rounded-lg bg-surface-subtle px-3 py-1.5 text-xs text-ink-secondary">
              <MapPin className="mt-0.5 h-3 w-3 shrink-0" />
              {storefront.full_address}
            </p>
          ) : null}
        </div>
      </header>

      <div className="sticky top-0 z-20 border-b border-border-subtle bg-canvas/95 backdrop-blur">
        <div className="mx-auto max-w-2xl px-4 py-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
            <input
              type="search"
              aria-label="Search items"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search items"
              className="h-11 w-full appearance-none rounded-xl border border-border-subtle bg-surface pl-9 pr-10 text-[15px] outline-none focus:border-brand-600"
            />
            {search ? (
              <button
                aria-label="Clear search"
                onClick={() => setSearch("")}
                className="absolute right-1 top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-full text-ink-muted hover:bg-surface-subtle"
              >
                <X className="h-4 w-4" />
              </button>
            ) : null}
          </div>
          <div className="no-scrollbar -mx-1 mt-2 flex gap-2 overflow-x-auto px-1">
            <CategoryPill active={category === "all"} onClick={() => setCategory("all")}>
              All
            </CategoryPill>
            {allCategories.map((entry) => (
              <CategoryPill
                key={entry.id}
                active={category === entry.id}
                onClick={() => setCategory(entry.id)}
              >
                {entry.name}
              </CategoryPill>
            ))}
          </div>
        </div>
      </div>

      <main className="mx-auto max-w-2xl px-4 pt-3">
        {highlighted.length ? (
          <section className="mb-4 rounded-2xl border border-brand-200 bg-brand-50 p-3">
            <p className="mb-2 text-[13px] font-semibold uppercase tracking-wide text-brand-700">
              {highlightLabel}
            </p>
            <ul className="space-y-2">
              {highlighted.map((item) => (
                <li key={item.id}>
                  <button
                    onClick={() => setActiveItem(item)}
                    className="flex w-full items-center gap-3 rounded-xl bg-surface p-2 text-left shadow-card"
                  >
                    {item.media[0] ? (
                      <img
                        src={item.media[0].url}
                        alt=""
                        className="h-12 w-12 shrink-0 rounded-lg object-cover"
                      />
                    ) : (
                      <span className="grid h-12 w-12 shrink-0 place-items-center rounded-lg bg-surface-subtle text-sm font-semibold text-ink-muted">
                        {item.name.slice(0, 1).toUpperCase()}
                      </span>
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px] font-medium">{item.name}</span>
                      {item.base_price_paise != null ? (
                        <MoneyAmount paise={item.base_price_paise} size="sm" tone="muted" />
                      ) : null}
                    </span>
                    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-brand-50 text-brand-700">
                      <Plus className="h-4 w-4" />
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            <p className="mt-3 border-t border-brand-200 pt-2 text-xs font-medium text-ink-muted">
              Browse all items
            </p>
          </section>
        ) : null}
        {data.featured.length > 0 && category === "all" && !search.trim() ? (
          <section className="mb-4">
            <h2 className="mb-2 text-[15px] font-semibold">Popular right now</h2>
            <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4">
              {data.featured.map((item) => (
                <button
                  key={item.id}
                  onClick={() => setActiveItem(item)}
                  className="w-36 shrink-0 overflow-hidden rounded-2xl border border-border-subtle bg-surface text-left shadow-card"
                >
                  {item.media[0] ? (
                    <img src={item.media[0].url} alt="" className="h-24 w-full object-cover" />
                  ) : (
                    <span className="grid h-24 w-full place-items-center bg-surface-subtle text-lg font-semibold text-ink-muted">
                      {item.name.slice(0, 1).toUpperCase()}
                    </span>
                  )}
                  <span className="block p-2">
                    <span className="line-clamp-2 block text-[13px] font-medium leading-snug">
                      {item.name}
                    </span>
                    <MoneyAmount
                      paise={item.base_price_paise}
                      size="sm"
                      tone="muted"
                      className="mt-0.5 block"
                    />
                  </span>
                </button>
              ))}
            </div>
          </section>
        ) : null}
        {!storefront.accepting_orders ? (
          <p className="mb-3 rounded-xl bg-attention-50 px-3 py-2 text-[13px] text-attention-700">
            Shop is not accepting new orders right now. You can still browse.
          </p>
        ) : null}
        {storefront.away_until ? (
          <p className="mb-3 flex items-center gap-1.5 rounded-xl bg-attention-50 px-3 py-2 text-[13px] text-attention-700">
            <Clock className="h-4 w-4" /> Away until{" "}
            {new Date(storefront.away_until).toLocaleDateString("en-IN")}
            {storefront.away_note ? ` · ${storefront.away_note}` : ""}
          </p>
        ) : null}

        {items.length === 0 ? (
          search.trim() || category !== "all" ? (
            <div className="py-10 text-center">
              <p className="text-[15px] text-ink-secondary">No items match your search.</p>
              <Button
                variant="secondary"
                className="mt-3"
                onClick={() => {
                  setSearch("");
                  setCategory("all");
                }}
              >
                Clear search
              </Button>
            </div>
          ) : (
            <p className="py-10 text-center text-[15px] text-ink-secondary">
              This shop hasn't listed items yet. Check back soon.
            </p>
          )
        ) : groups ? (
          <div className="space-y-5">
            {groups.map((group) => (
              <section key={group.id}>
                <h2 className="mb-2 text-[15px] font-semibold">{group.name}</h2>
                <ul className="space-y-2">
                  {group.items.map((item) => (
                    <li key={item.id}>
                      <ItemCard item={item} onOpen={setActiveItem} />
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        ) : (
          <ul className="space-y-2">
            {items.map((item) => (
              <li key={item.id}>
                <ItemCard item={item} onOpen={setActiveItem} />
              </li>
            ))}
          </ul>
        )}

        {storefront.order_notes.length ? (
          <section className="mt-6 rounded-2xl border border-border-subtle bg-surface p-4">
            <h2 className="text-base font-semibold">Good to know</h2>
            <ul className="mt-1 space-y-1 text-[15px] text-ink-secondary">
              {storefront.order_notes.map((note) => (
                <li key={note}>• {note}</li>
              ))}
            </ul>
          </section>
        ) : null}

        <PlatformBrandingFooter surface="storefront" merchantSlug={merchant.slug} />
      </main>

      {cartCount > 0 ? (
        <div className="fixed inset-x-0 bottom-0 z-30 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <button
            onClick={() => setRequestOpen(true)}
            className="mx-auto flex h-14 w-full max-w-2xl items-center justify-between rounded-2xl bg-brand-600 px-4 text-white shadow-sheet"
          >
            <span className="flex items-center gap-2 text-[15px] font-medium">
              <span className="grid h-6 min-w-6 place-items-center rounded-full bg-white/20 px-1.5 text-xs font-semibold tabular-nums">
                {cartCount}
              </span>
              {formatPaise(cartTotal)}
            </span>
            <span className="flex items-center gap-1 text-[15px] font-semibold">
              Review request <ArrowRight className="h-4 w-4" />
            </span>
          </button>
        </div>
      ) : null}

      <ItemSheet
        key={activeItem?.id ?? "none"}
        item={activeItem}
        slug={slug}
        orderingOpen={orderingOpen}
        onClose={() => setActiveItem(null)}
        onAdd={addToCart}
      />

      <RequestSheet
        open={requestOpen}
        onOpenChange={setRequestOpen}
        slug={slug}
        cart={cart}
        onCartChange={setCart}
        merchant={merchant}
        defaultCity={cityFromLocationLabel(storefront.location_label)}
        orderingOpen={orderingOpen}
        onSent={(result) => {
          setCart([]);
          setRequestOpen(false);
          setConfirmation(result);
        }}
      />

      <PublicSheet
        open={confirmation !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmation(null);
        }}
        title="Request sent!"
        footer={
          confirmation ? (
            <a
              href={confirmation.whatsapp_share_url}
              target="_blank"
              rel="noreferrer"
              className="flex h-12 items-center justify-center gap-2 rounded-xl bg-whatsapp-600 font-medium text-white"
            >
              <MessageCircle className="h-4 w-4" /> Send details on WhatsApp
            </a>
          ) : null
        }
      >
        {confirmation ? (
          <div className="space-y-3 pb-2 text-center">
            <div className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-positive-50 text-positive-700">
              ✓
            </div>
            <p className="text-base font-semibold">Order {confirmation.order_number}</p>
            <p className="text-[15px] text-ink-secondary">
              The shop will confirm shortly. Save this link to check status:
            </p>
            <a
              href={confirmation.tracking_url}
              className="block break-all rounded-xl bg-surface-subtle p-3 text-[13px] text-brand-700"
            >
              {confirmation.tracking_url}
            </a>
            <Button
              variant="secondary"
              className="w-full"
              leading={copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
              onClick={() => void copy(confirmation.tracking_url)}
            >
              {copied ? "Copied!" : "Copy tracking link"}
            </Button>
          </div>
        ) : null}
      </PublicSheet>
    </div>
  );
}

function CategoryPill({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      className={cn(
        "min-h-9 shrink-0 rounded-full px-3.5 text-[13px] font-medium",
        active
          ? "bg-brand-50 text-brand-700 ring-1 ring-brand-200"
          : "border border-border-subtle bg-surface text-ink-secondary",
      )}
    >
      {children}
    </button>
  );
}

function ItemSheet({
  item,
  slug,
  orderingOpen,
  onClose,
  onAdd,
}: {
  item: StoreItem | null;
  slug: string;
  orderingOpen: boolean;
  onClose: () => void;
  onAdd: (line: CartLine) => void;
}) {
  const [variantId, setVariantId] = useState<string | null>(null);
  const [modifierIds, setModifierIds] = useState<string[]>([]);
  const [qty, setQty] = useState(item?.min_order_qty || 1);
  const [note, setNote] = useState("");
  const [slot, setSlot] = useState<{ startsAt: string; endsAt: string; label: string } | null>(null);

  const variant = item?.variants.find((entry) => entry.id === variantId) ?? null;
  const slotData = useAsync<Array<{ starts_at: string; ends_at: string }>>(
    async () => {
      const response = await fetch(`/api/v1/public/s/${slug}/items/${item!.slug}/slots`);
      if (!response.ok) return [];
      const payload = (await response.json()) as {
        slots: Array<{ starts_at: string; ends_at: string }>;
      };
      return payload.slots;
    },
    [slug, item?.id],
    { enabled: Boolean(item && item.scheduling_mode === "exact_slot") },
  );

  if (!item) return null;

  const selectedModifiers = item.modifier_groups.flatMap((group) =>
    group.options.filter((option) => modifierIds.includes(option.id)),
  );
  const base = variant?.price_paise ?? item.base_price_paise ?? 0;
  const total = (base + selectedModifiers.reduce((sum, option) => sum + option.price_delta_paise, 0)) * qty;
  const needsSlot = item.scheduling_mode === "exact_slot";

  const toggleModifier = (group: ModifierGroup, optionId: string) => {
    setModifierIds((current) => {
      if (group.selection_type === "single") {
        const others = group.options.map((option) => option.id);
        return [...current.filter((id) => !others.includes(id)), optionId];
      }
      if (current.includes(optionId)) return current.filter((id) => id !== optionId);
      if (group.max_select && current.filter((id) => group.options.some((option) => option.id === id)).length >= group.max_select) {
        return current;
      }
      return [...current, optionId];
    });
  };

  const groupValid = (group: ModifierGroup) => {
    const chosen = group.options.filter((option) => modifierIds.includes(option.id)).length;
    if (group.is_required && chosen < Math.max(group.min_select, 1)) return false;
    if (group.max_select && chosen > group.max_select) return false;
    return true;
  };

  const firstInvalidGroup = item.modifier_groups.find((group) => !groupValid(group));
  const hasPrice =
    item.base_price_paise != null ||
    item.variants.some((entry) => entry.is_active && entry.price_paise != null);
  const blockReason = !orderingOpen
    ? "This shop is not accepting orders right now"
    : item.variants.length > 0 && variantId === null
      ? "Choose an option to continue"
      : firstInvalidGroup
        ? `Choose ${firstInvalidGroup.name} to continue`
        : needsSlot && slot === null
          ? "Pick a time to continue"
          : null;

  const canAdd =
    orderingOpen &&
    item.modifier_groups.every(groupValid) &&
    (item.variants.length === 0 || variantId !== null) &&
    (!needsSlot || slot !== null);

  return (
    <PublicSheet
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={item.name}
      description={item.description ?? undefined}
      footer={
        <div className="space-y-2">
          {blockReason ? (
            <p className="text-center text-[13px] text-ink-secondary">{blockReason}</p>
          ) : null}
          <Button
            className="w-full"
            size="lg"
            disabled={!canAdd}
            onClick={() =>
              onAdd({
                key: [
                  item.id,
                  variantId ?? "",
                  [...modifierIds].sort().join(","),
                  slot?.startsAt ?? "",
                ].join("|"),
                item,
                variant,
                modifiers: selectedModifiers,
                qty,
                note,
                startsAt: slot?.startsAt ?? null,
                endsAt: slot?.endsAt ?? null,
                slotLabel: slot?.label,
              })
            }
          >
            {hasPrice ? `Add · ${formatPaise(total)}` : "Add to request"}
          </Button>
        </div>
      }
    >
      <div className="space-y-3 pb-2">
        {item.media.length ? (
          <div className="no-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1">
            {item.media.map((media) => (
              <img
                key={media.id}
                src={media.url}
                alt=""
                className="h-40 w-56 shrink-0 rounded-xl object-cover"
              />
            ))}
          </div>
        ) : null}
        {item.variants.length ? (
          <div>
            <p className="mb-1 text-[13px] font-medium text-ink-secondary">Choose option</p>
            <div className="flex flex-wrap gap-2">
              {item.variants.filter((entry) => entry.is_active).map((entry) => (
                <button
                  key={entry.id}
                  onClick={() => setVariantId(entry.id)}
                  className={cn(
                    "min-h-10 rounded-xl border px-3 text-[13px]",
                    variantId === entry.id
                      ? "border-brand-600 bg-brand-50 text-brand-700"
                      : "border-border-subtle bg-surface text-ink-secondary",
                  )}
                >
                  {entry.label}
                  {entry.price_paise != null ? ` · ${formatPaise(entry.price_paise)}` : ""}
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {item.modifier_groups.map((group) => (
          <div key={group.id}>
            <p className="mb-1 flex items-center justify-between text-[13px] font-medium text-ink-secondary">
              <span>
                {group.name}
                {group.is_required ? <span className="text-danger-700"> *</span> : null}
              </span>
              <span className="text-xs text-ink-muted">
                {group.selection_type === "single" ? "Choose 1" : `Up to ${group.max_select ?? "many"}`}
              </span>
            </p>
            <div className="space-y-1">
              {group.options.map((option) => (
                <label
                  key={option.id}
                  className="flex min-h-11 items-center gap-2 rounded-lg border border-border-subtle px-3 text-[15px]"
                >
                  <input
                    type={group.selection_type === "single" ? "radio" : "checkbox"}
                    name={group.id}
                    checked={modifierIds.includes(option.id)}
                    onChange={() => toggleModifier(group, option.id)}
                    className="h-4 w-4 accent-[var(--color-brand-600)]"
                  />
                  <span className="flex-1">{option.label}</span>
                  {option.price_delta_paise ? (
                    <MoneyAmount paise={option.price_delta_paise} size="sm" tone="muted" />
                  ) : null}
                </label>
              ))}
            </div>
          </div>
        ))}

        {needsSlot ? (
          <div>
            <p className="mb-1 text-[13px] font-medium text-ink-secondary">Pick a time</p>
            {slotData.data && slotData.data.length ? (
              <div className="grid grid-cols-3 gap-2">
                {slotData.data.slice(0, 12).map((entry) => {
                  const label = new Date(entry.starts_at).toLocaleString("en-IN", {
                    day: "numeric",
                    month: "short",
                    hour: "numeric",
                    minute: "2-digit",
                  });
                  const active = slot?.startsAt === entry.starts_at;
                  return (
                    <button
                      key={entry.starts_at}
                      onClick={() =>
                        setSlot({ startsAt: entry.starts_at, endsAt: entry.ends_at, label })
                      }
                      className={cn(
                        "min-h-10 rounded-lg border px-1 text-xs",
                        active
                          ? "border-brand-600 bg-brand-50 text-brand-700"
                          : "border-border-subtle text-ink-secondary",
                      )}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            ) : (
              <p className="text-[13px] text-ink-muted">
                No open slots in the next days. Contact the shop on WhatsApp.
              </p>
            )}
          </div>
        ) : null}

        <div className="flex items-center justify-between">
          <span className="text-[15px] font-medium">Quantity</span>
          <div className="flex items-center gap-1">
            <Button
              variant="secondary"
              size="icon"
              aria-label="Less"
              onClick={() => setQty((value) => Math.max(item.min_order_qty || 1, value - (item.qty_step || 1)))}
            >
              <Minus className="h-4 w-4" />
            </Button>
            <span className="w-10 text-center text-[15px] font-semibold tabular-nums">{qty}</span>
            <Button
              variant="secondary"
              size="icon"
              aria-label="More"
              onClick={() => setQty((value) => value + (item.qty_step || 1))}
              disabled={item.max_order_qty != null && qty >= item.max_order_qty}
            >
              <Plus className="h-4 w-4" />
            </Button>
          </div>
        </div>

        <TextInput
          label="Note for the shop"
          hint="optional"
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
      </div>
    </PublicSheet>
  );
}

function RequestSheet({
  open,
  onOpenChange,
  slug,
  cart,
  onCartChange,
  merchant,
  defaultCity,
  orderingOpen,
  onSent,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  slug: string;
  cart: CartLine[];
  onCartChange: (cart: CartLine[]) => void;
  merchant: { display_name: string };
  defaultCity?: string;
  orderingOpen: boolean;
  onSent: (result: {
    tracking_url: string;
    order_number: string;
    whatsapp_share_url: string;
  }) => void;
}) {
  const [saved] = useState(readSavedBuyer);
  const [name, setName] = useState(saved.name ?? "");
  const [phone, setPhone] = useState(saved.phone ?? "");
  const [address, setAddress] = useState<AddressValue>(() =>
    emptyAddress({ ...(saved.address ?? {}), city: saved.address?.city || defaultCity }),
  );
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const lineTotal = (line: CartLine) =>
    line.qty *
    ((line.variant?.price_paise ?? line.item.base_price_paise ?? 0) +
      line.modifiers.reduce((sum, option) => sum + option.price_delta_paise, 0));

  const updateQty = (key: string, delta: number) =>
    onCartChange(
      cart.map((line) =>
        line.key === key ? { ...line, qty: Math.max(1, line.qty + delta) } : line,
      ),
    );

  const removeLine = (key: string) => {
    const next = cart.filter((line) => line.key !== key);
    onCartChange(next);
    if (next.length === 0) onOpenChange(false);
  };

  const total = cart.reduce((sum, line) => sum + lineTotal(line), 0);

  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/v1/public/s/${slug}/orders`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          buyer_name: name.trim(),
          buyer_phone: phone.trim(),
          buyer_address: formatAddress(address) || null,
          customer_note: note || null,
          lines: cart.map((line) => ({
            item_id: line.item.id,
            variant_id: line.variant?.id ?? null,
            qty: line.qty,
            selected_modifier_option_ids: line.modifiers.map((option) => option.id),
            customer_note: line.note || null,
            scheduling_mode: line.item.scheduling_mode,
            starts_at: line.startsAt ?? null,
            ends_at: line.endsAt ?? null,
          })),
        }),
      });
      const payload = (await response.json()) as Record<string, unknown>;
      if (!response.ok) {
        throw new Error(String(payload.detail ?? "Could not send request"));
      }
      try {
        localStorage.setItem(
          BUYER_KEY,
          JSON.stringify({ name: name.trim(), phone: phone.trim(), address }),
        );
      } catch {
        /* private mode: keep going without remembering */
      }
      onSent({
        tracking_url: String(payload.tracking_url),
        order_number: String(payload.order_number),
        whatsapp_share_url: String(payload.whatsapp_share_url),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send request");
    } finally {
      setBusy(false);
    }
  };

  return (
    <PublicSheet
      open={open}
      onOpenChange={onOpenChange}
      title="Send request"
      description={`To ${merchant.display_name}. No account needed.`}
      footer={
        <div className="space-y-2">
          {!orderingOpen ? (
            <p className="text-center text-[13px] text-attention-700">
              This shop is not accepting new orders right now.
            </p>
          ) : null}
          <Button
            className="w-full"
            size="lg"
            loading={busy}
            disabled={
              !orderingOpen ||
              !name.trim() ||
              phone.trim().length < 6 ||
              !address.address_line1.trim() ||
              !address.city.trim() ||
              !address.pincode.trim()
            }
            onClick={() => void submit()}
          >
            Send Request · {formatPaise(total)}
          </Button>
        </div>
      }
    >
      <div className="space-y-3 pb-2">
        <div className="rounded-xl border border-border-subtle">
          {cart.map((line) => (
            <div
              key={line.key}
              className="border-b border-border-subtle px-3 py-2 last:border-0"
            >
              <div className="flex items-start justify-between gap-2 text-[13px]">
                <div className="min-w-0">
                  <p className="truncate font-medium">
                    {line.item.name}
                    {line.variant ? ` · ${line.variant.label}` : ""}
                  </p>
                  {line.slotLabel ? (
                    <p className="text-xs text-ink-muted">{line.slotLabel}</p>
                  ) : null}
                </div>
                <MoneyAmount paise={lineTotal(line)} size="sm" />
              </div>
              <div className="mt-1 flex items-center gap-1">
                <button
                  aria-label={`One less ${line.item.name}`}
                  disabled={line.qty <= 1}
                  onClick={() => updateQty(line.key, -1)}
                  className="grid h-10 w-10 place-items-center rounded-full border border-border-strong text-ink-secondary disabled:opacity-40"
                >
                  <Minus className="h-3.5 w-3.5" />
                </button>
                <span className="w-7 text-center text-[13px] font-semibold tabular-nums">
                  {line.qty}
                </span>
                <button
                  aria-label={`One more ${line.item.name}`}
                  onClick={() => updateQty(line.key, 1)}
                  className="grid h-10 w-10 place-items-center rounded-full border border-border-strong text-ink-secondary"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
                <button
                  aria-label={`Remove ${line.item.name}`}
                  onClick={() => removeLine(line.key)}
                  className="ml-auto grid h-10 w-10 place-items-center rounded-full text-danger-700 hover:bg-danger-50"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
        <TextInput
          label="Your name"
          autoFocus
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <TextInput
          label="WhatsApp number"
          type="tel"
          inputMode="tel"
          placeholder="+91 98111 22334"
          value={phone}
          onChange={(event) => setPhone(event.target.value)}
        />
        <AddressFields value={address} onChange={setAddress} compact required />
        <TextArea
          label="Anything else?"
          hint="optional"
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
        {error ? (
          <p className="rounded-xl bg-danger-50 px-3 py-2 text-[13px] text-danger-700">{error}</p>
        ) : null}
        <p className="text-xs text-ink-muted">
          The shop confirms every request. You pay only after confirmation.
        </p>
      </div>
    </PublicSheet>
  );
}

function ItemCard({ item, onOpen }: { item: StoreItem; onOpen: (item: StoreItem) => void }) {
  const variantPrices = item.variants
    .filter((entry) => entry.is_active && entry.price_paise != null)
    .map((entry) => entry.price_paise as number);
  const price = item.base_price_paise ?? (variantPrices.length ? Math.min(...variantPrices) : null);
  const hasOptions = item.variants.length > 0;
  const soldOut = item.availability_badge === "out_of_stock";

  return (
    <button
      onClick={() => onOpen(item)}
      className="flex w-full items-center gap-3 rounded-2xl border border-border-subtle bg-surface p-3 text-left shadow-card transition-colors hover:border-border-strong"
    >
      {item.media[0] ? (
        <img
          src={item.media[0].url}
          alt=""
          loading="lazy"
          className="h-20 w-20 shrink-0 rounded-xl object-cover"
        />
      ) : (
        <span className="grid h-20 w-20 shrink-0 place-items-center rounded-xl bg-surface-subtle text-lg font-semibold text-ink-muted">
          {item.name.slice(0, 1).toUpperCase()}
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px] font-medium">{item.name}</span>
        {item.description ? (
          <span className="line-clamp-2 block text-[13px] text-ink-secondary">
            {item.description}
          </span>
        ) : null}
        <span className="mt-1 flex flex-wrap items-center gap-2">
          {price != null ? (
            <span className="flex items-baseline gap-1">
              <MoneyAmount paise={price} />
              {hasOptions ? <span className="text-xs text-ink-muted">onwards</span> : null}
            </span>
          ) : (
            <span className="text-[15px] font-semibold text-ink-secondary">Ask for price</span>
          )}
          {item.availability_badge !== "available" ? (
            <StatusBadge
              status={item.availability_badge}
              tone={item.availability_badge === "low_stock" ? "attention" : "danger"}
              label={
                item.availability_badge === "low_stock" ? "Low Stock" : "Out of Stock · Ask"
              }
            />
          ) : null}
        </span>
      </span>
      <span
        className={cn(
          "grid h-10 w-10 shrink-0 place-items-center rounded-full",
          soldOut ? "bg-surface-subtle text-ink-muted" : "bg-brand-50 text-brand-700",
        )}
        aria-hidden
      >
        {soldOut ? <MessageCircle className="h-4 w-4" /> : <Plus className="h-5 w-5" />}
      </span>
    </button>
  );
}

function StorefrontSkeleton() {
  return (
    <div className="min-h-dvh bg-canvas px-4 pt-[max(1rem,env(safe-area-inset-top))]">
      <div className="mx-auto max-w-2xl animate-pulse space-y-3">
        <div className="flex items-center gap-3">
          <div className="h-14 w-14 rounded-2xl bg-surface-subtle" />
          <div className="flex-1 space-y-2">
            <div className="h-4 w-2/3 rounded bg-surface-subtle" />
            <div className="h-3 w-1/2 rounded bg-surface-subtle" />
          </div>
        </div>
        <div className="h-9 w-2/3 rounded-full bg-surface-subtle" />
        <div className="h-11 rounded-xl bg-surface-subtle" />
        {[0, 1, 2].map((index) => (
          <div key={index} className="flex gap-3 rounded-2xl bg-surface p-3">
            <div className="h-20 w-20 rounded-xl bg-surface-subtle" />
            <div className="flex-1 space-y-2 pt-1">
              <div className="h-4 w-3/4 rounded bg-surface-subtle" />
              <div className="h-3 w-1/2 rounded bg-surface-subtle" />
              <div className="h-3 w-1/3 rounded bg-surface-subtle" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

const BUYER_KEY = "mystore:buyer";

interface SavedBuyer {
  name?: string;
  phone?: string;
  address?: Partial<AddressValue>;
}

function readSavedBuyer(): SavedBuyer {
  try {
    return JSON.parse(localStorage.getItem(BUYER_KEY) ?? "{}") as SavedBuyer;
  } catch {
    return {};
  }
}

