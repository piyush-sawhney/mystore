import { Clock, MapPin, Minus, MessageCircle, Plus, Search, ShoppingBag } from "lucide-react";
import { useMemo, useState } from "react";
import { useParams } from "react-router-dom";

import { Button } from "../../components/ui/Button";
import { PublicSheet } from "../../components/ui/PublicSheet";
import { TextArea, TextInput } from "../../components/ui/Field";
import { MoneyAmount } from "../../components/ui/MoneyAmount";
import { PlatformBrandingFooter } from "../../components/PlatformBrandingFooter";
import { StatusBadge } from "../../components/ui/StatusBadge";
import { waLink } from "../../lib/customerLinks";
import { formatPaise } from "../../lib/money";
import { useAsync } from "../../lib/useAsync";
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

export function StorefrontPage() {
  const { slug = "" } = useParams();
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<string>("all");
  const [activeItem, setActiveItem] = useState<StoreItem | null>(null);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [requestOpen, setRequestOpen] = useState(false);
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
    return <div className="grid min-h-dvh place-items-center bg-canvas text-sm text-ink-muted">Loading shop…</div>;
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

  return (
    <div className="min-h-dvh bg-canvas pb-24">
      <header className="border-b border-border-subtle bg-surface px-4 pb-3 pt-[max(1rem,env(safe-area-inset-top))]">
        <div className="mx-auto flex max-w-2xl items-center gap-3">
          {storefront.logo_url ? (
            <img src={storefront.logo_url} alt="" className="h-11 w-11 rounded-full object-cover" />
          ) : (
            <span className="grid h-11 w-11 place-items-center rounded-full bg-brand-50 text-sm font-semibold text-brand-700">
              {initials(merchant.display_name)}
            </span>
          )}
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-lg font-semibold tracking-tight">{merchant.display_name}</h1>
            <p className="truncate text-[13px] text-ink-secondary">
              {storefront.tagline || storefront.contact_name || "Local shop"}
            </p>
          </div>
          <span
            className={cn(
              "rounded-full border px-2.5 py-1 text-xs font-medium",
              closed
                ? "border-danger-200 bg-danger-50 text-danger-700"
                : "border-positive-200 bg-positive-50 text-positive-700",
            )}
          >
            {closed ? "Closed" : "Open"}
          </span>
          <a
            href={waLink(storefront.whatsapp_number, `Hi ${merchant.display_name}!`)}
            target="_blank"
            rel="noreferrer"
            aria-label="WhatsApp the shop"
            className="grid h-11 w-11 place-items-center rounded-full text-whatsapp-600 hover:bg-whatsapp-50"
          >
            <MessageCircle className="h-5 w-5" />
          </a>
        </div>
        {storefront.pinned_notice ? (
          <p className="mx-auto mt-2 max-w-2xl rounded-lg bg-attention-50 px-3 py-1.5 text-[13px] text-attention-700">
            {storefront.pinned_notice}
          </p>
        ) : null}
        {storefront.location_label || storefront.service_area ? (
          <p className="mx-auto mt-1 max-w-2xl flex items-center gap-1 text-xs text-ink-muted">
            <MapPin className="h-3 w-3" />
            {[storefront.location_label, storefront.service_area].filter(Boolean).join(" · ")}
          </p>
        ) : null}
      </header>

      <div className="sticky top-0 z-20 border-b border-border-subtle bg-canvas/95 backdrop-blur">
        <div className="mx-auto max-w-2xl px-4 py-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search items"
              className="h-11 w-full rounded-xl border border-border-subtle bg-surface pl-9 pr-3 text-[15px] outline-none focus:border-brand-600"
            />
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
          <p className="py-10 text-center text-[15px] text-ink-secondary">
            No items match your search.
          </p>
        ) : (
          <ul className="space-y-2">
            {items.map((item) => (
              <li key={item.id}>
                <button
                  onClick={() => setActiveItem(item)}
                  className="flex w-full items-center gap-3 rounded-2xl border border-border-subtle bg-surface p-3 text-left shadow-card hover:border-border-strong"
                >
                  {item.media[0] ? (
                    <img
                      src={item.media[0].url}
                      alt=""
                      className="h-16 w-16 shrink-0 rounded-xl object-cover"
                    />
                  ) : (
                    <span className="grid h-16 w-16 shrink-0 place-items-center rounded-xl bg-surface-subtle text-lg font-semibold text-ink-muted">
                      {item.name.slice(0, 1).toUpperCase()}
                    </span>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[15px] font-medium">{item.name}</p>
                    {item.description ? (
                      <p className="line-clamp-1 text-[13px] text-ink-secondary">{item.description}</p>
                    ) : null}
                    <div className="mt-1 flex items-center gap-2">
                      {item.base_price_paise != null ? (
                        <MoneyAmount paise={item.base_price_paise} />
                      ) : (
                        <span className="text-[15px] font-semibold text-ink-secondary">
                          Ask for price
                        </span>
                      )}
                      {item.availability_badge !== "available" ? (
                        <StatusBadge
                          status={item.availability_badge}
                          tone={item.availability_badge === "low_stock" ? "attention" : "danger"}
                          label={
                            item.availability_badge === "low_stock"
                              ? "Low Stock"
                              : "Out of Stock • Tap to inquire"
                          }
                        />
                      ) : null}
                    </div>
                  </div>
                  <Plus className="h-5 w-5 shrink-0 text-ink-muted" />
                </button>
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
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-border-subtle bg-surface p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <button
            onClick={() => setRequestOpen(true)}
            className="mx-auto flex h-12 w-full max-w-2xl items-center justify-between rounded-xl bg-brand-600 px-4 text-white"
          >
            <span className="flex items-center gap-2 text-[15px] font-medium">
              <ShoppingBag className="h-4 w-4" /> {cartCount} {cartCount === 1 ? "item" : "items"}
            </span>
            <span className="flex items-center gap-2 text-[15px] font-semibold tabular-nums">
              {formatPaise(cartTotal)} · Review Request →
            </span>
          </button>
        </div>
      ) : null}

      <ItemSheet
        key={activeItem?.id ?? "none"}
        item={activeItem}
        slug={slug}
        onClose={() => setActiveItem(null)}
        onAdd={addToCart}
      />

      <RequestSheet
        open={requestOpen}
        onOpenChange={setRequestOpen}
        slug={slug}
        cart={cart}
        merchant={merchant}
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
  onClose,
  onAdd,
}: {
  item: StoreItem | null;
  slug: string;
  onClose: () => void;
  onAdd: (line: CartLine) => void;
}) {
  const [variantId, setVariantId] = useState<string | null>(null);
  const [modifierIds, setModifierIds] = useState<string[]>([]);
  const [qty, setQty] = useState(1);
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

  const canAdd =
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
          Add · {formatPaise(total)}
        </Button>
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
  merchant,
  onSent,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  slug: string;
  cart: CartLine[];
  merchant: { display_name: string };
  onSent: (result: {
    tracking_url: string;
    order_number: string;
    whatsapp_share_url: string;
  }) => void;
}) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [address, setAddress] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const total = cart.reduce(
    (sum, line) =>
      sum +
      line.qty *
        ((line.variant?.price_paise ?? line.item.base_price_paise ?? 0) +
          line.modifiers.reduce((acc, option) => acc + option.price_delta_paise, 0)),
    0,
  );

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
          buyer_address: address || null,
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
        <Button
          className="w-full"
          size="lg"
          loading={busy}
          disabled={!name.trim() || phone.trim().length < 6}
          onClick={() => void submit()}
        >
          Send Request · {formatPaise(total)}
        </Button>
      }
    >
      <div className="space-y-3 pb-2">
        <div className="rounded-xl border border-border-subtle">
          {cart.map((line) => (
            <div
              key={line.key}
              className="flex items-center justify-between gap-2 border-b border-border-subtle px-3 py-2 text-[13px] last:border-0"
            >
              <span className="min-w-0 truncate">
                {line.qty} × {line.item.name}
                {line.variant ? ` (${line.variant.label})` : ""}
                {line.slotLabel ? ` · ${line.slotLabel}` : ""}
              </span>
              <MoneyAmount
                paise={
                  line.qty *
                  ((line.variant?.price_paise ?? line.item.base_price_paise ?? 0) +
                    line.modifiers.reduce((sum, option) => sum + option.price_delta_paise, 0))
                }
                size="sm"
              />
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
        <TextInput
          label="Address / delivery area"
          hint="optional"
          value={address}
          onChange={(event) => setAddress(event.target.value)}
        />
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

