import {
  ArrowRight,
  Check,
  Clock,
  Loader2,
  MapPin,
  MessageCircle,
  Minus,
  Phone,
  Plus,
  Search,
  Share2,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, TextareaHTMLAttributes } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";

import { AddressFields } from "../../components/ui/AddressFields";
import { PublicSheet } from "../../components/ui/PublicSheet";
import { PlatformBrandingFooter } from "../../components/PlatformBrandingFooter";
import { emptyAddress, formatAddress, cityFromLocationLabel, type AddressValue } from "../../lib/address";
import { APP_BASE_URL, APP_NAME } from "../../lib/brand";
import { telLink, waLink } from "../../lib/customerLinks";
import { formatCartSummary, formatItemPriceLabel, formatPaise } from "../../lib/money";
import { buildCustomerMessage } from "../../lib/templates";
import { useAsync } from "../../lib/useAsync";
import { useShare } from "../../lib/useShare";
import { cn, formatDate, formatDateTime, initials } from "../../lib/utils";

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
  highlights?: string[];
  customer_note_prompt?: string | null;
  base_price_paise: number | null;
  compare_at_price_paise: number | null;
  pricing_mode: string;
  item_type: string;
  billing_cycle?: string;
  scheduling_mode: string;
  schedule_label?: string | null;
  max_advance_days?: number | null;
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
    banner_url?: string | null;
    pinned_notice: string | null;
    shop_notice?: string | null;
    storefront_layout?: "list" | "grid";
    storefront_accent?: string;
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

const LAST_ORDER_KEY = "mystore:last-order";

/** Fixed vocabulary shared with the backend OG injector. */
const HIGHLIGHT_TAGS: Record<string, string> = {
  special: "Today's Special",
  new: "Just Added",
  picked: "Picked for You",
  offer: "Featured",
};

export function StorefrontPage() {
  const { slug = "", itemSlug } = useParams();
  const navigate = useNavigate();
  const [shareParams] = useSearchParams();
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<string>("all");
  const [activeItem, setActiveItem] = useState<StoreItem | null>(null);
  const deepLinkRef = useRef<string | null>(null);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [requestOpen, setRequestOpen] = useState(false);
  const [confirmation, setConfirmation] = useState<{
    tracking_url: string;
    order_number: string;
    whatsapp_share_url: string;
    total_paise: number;
  } | null>(null);
  const [lastOrder, setLastOrder] = useState<string | null>(() => {
    try {
      return localStorage.getItem(LAST_ORDER_KEY);
    } catch {
      return null;
    }
  });
  const { shared, share: shareTracking } = useShare();
  const { shared: shopShared, share: shareShopLink } = useShare();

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
    const root = document.documentElement;
    root.dataset.accent = data.storefront.storefront_accent ?? "teal";
    return () => {
      delete root.dataset.accent;
    };
  }, [data]);
  useEffect(() => {
    if (!itemSlug || !data || deepLinkRef.current === itemSlug) return;
    const match = data.items.find((entry) => entry.slug === itemSlug);
    if (match) {
      deepLinkRef.current = itemSlug;
      setActiveItem(match);
    }
  }, [itemSlug, data]);
  useEffect(() => {
    if (!data) return;
    const previous = document.title;
    document.title = `${data.merchant.display_name} | Powered by ${APP_NAME}`;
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
  const cartLineTotal = (line: CartLine) =>
    line.qty *
    ((line.variant?.price_paise ?? line.item.base_price_paise ?? 0) +
      line.modifiers.reduce((sum, option) => sum + option.price_delta_paise, 0));
  const cartSummary = formatCartSummary(
    cart.map((line) => ({
      pricingMode: line.item.pricing_mode,
      lineTotalPaise: line.item.pricing_mode === "on_request" ? 0 : cartLineTotal(line),
    })),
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

  /** One-tap add for simple items; the stepper appears on the card afterwards. */
  const quickAdd = (item: StoreItem, delta: number) => {
    const key = `${item.id}|simple`;
    setCart((current) => {
      const existing = current.find((line) => line.key === key);
      if (existing) {
        const qty = existing.qty + delta;
        if (qty <= 0) return current.filter((line) => line.key !== key);
        return current.map((line) => (line.key === key ? { ...line, qty } : line));
      }
      if (delta <= 0) return current;
      return [
        ...current,
        { key, item, variant: null, modifiers: [], qty: 1, note: "" },
      ];
    });
  };

  const cartQtyFor = (item: StoreItem) =>
    cart.find((line) => line.key === `${item.id}|simple`)?.qty ?? 0;

  const shareShop = (name: string) => {
    // Native sheet on phones, clipboard (with a legacy fallback) elsewhere.
    void shareShopLink({ title: name, url: window.location.href });
  };

  if (store.isLoading) {
    return <StorefrontSkeleton />;
  }

  if (store.error || !data) {
    return (
      <div className="grid min-h-dvh place-items-center bg-sf-surface px-6 text-center text-sf-on-surface">
        <div className="max-w-sm rounded-sf-xl bg-sf-surface-container-low p-8 shadow-sf-1">
          <span className="mx-auto grid h-16 w-16 place-items-center rounded-sf-lg bg-sf-primary-container text-sf-on-primary-container">
            <MapPin className="h-7 w-7" />
          </span>
          <p className="mt-4 font-display text-2xl font-semibold">Shop not found</p>
          <p className="mt-2 text-[15px] text-sf-on-surface-variant">
            This shop may be offline or the link is old.
          </p>
          <a
            href={APP_BASE_URL || "/"}
            className="mt-5 inline-flex h-11 items-center rounded-full bg-sf-primary px-6 text-sm font-semibold text-sf-on-primary"
          >
            Create your own shop page
          </a>
        </div>
      </div>
    );
  }

  const { merchant, storefront } = data;
  const isGrid = (storefront.storefront_layout ?? "list") === "grid";
  const closed = !storefront.is_live || Boolean(storefront.away_until && new Date(storefront.away_until) > new Date());
  const orderingOpen = storefront.accepting_orders && !closed;

  return (
    <div
      data-accent={storefront.storefront_accent ?? "teal"}
      className="min-h-dvh bg-sf-surface pb-28 font-sans text-sf-on-surface"
    >
      <header className="relative bg-sf-surface pb-4 pt-[env(safe-area-inset-top)]">
        <div className="mx-auto max-w-2xl px-4 pt-3">
          <div className="relative h-20 overflow-hidden rounded-sf-lg sm:h-24">
            {storefront.banner_url ? (
              <img src={storefront.banner_url} alt="" className="h-full w-full object-cover" />
            ) : (
              <div className="h-full w-full bg-gradient-to-br from-sf-primary-container via-sf-surface-container-low to-sf-tertiary-container" />
            )}
          </div>
          <div className="relative -mt-6 flex items-end gap-3 px-2">
            <div className="shrink-0">
              {storefront.logo_url ? (
                <img
                  src={storefront.logo_url}
                  alt=""
                  className="h-14 w-14 rounded-sf-md object-cover shadow-sf-1 ring-4 ring-sf-surface"
                />
              ) : (
                <span className="grid h-14 w-14 place-items-center rounded-sf-md bg-sf-primary text-base font-semibold text-sf-on-primary shadow-sf-1 ring-4 ring-sf-surface">
                  {initials(merchant.display_name)}
                </span>
              )}
            </div>
            <div className="min-w-0 flex-1 pb-1">
              <h1 className="truncate font-display text-[26px] font-semibold leading-tight tracking-[-0.02em] text-sf-on-surface">
                {merchant.display_name}
              </h1>
              <p className="mt-0.5 line-clamp-2 text-[13px] leading-snug text-sf-on-surface-variant">
                {storefront.tagline || storefront.contact_name || "Your neighbourhood shop"}
              </p>
            </div>
          </div>

          <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px]">
            <span
              className={cn(
                "inline-flex items-center gap-1.5 font-semibold",
                closed ? "text-sf-error" : "text-sf-primary",
              )}
            >
              <span
                className={cn(
                  "h-1.5 w-1.5 rounded-full",
                  closed ? "bg-sf-error" : "bg-sf-primary",
                )}
              />
              {closed ? "Closed" : "Open now"}
            </span>
            {storefront.location_label ? (
              <span className="inline-flex min-w-0 items-center gap-1 text-sf-on-surface-variant">
                <MapPin className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{storefront.location_label}</span>
              </span>
            ) : null}
            {storefront.service_area ? (
              <span className="truncate text-sf-on-surface-variant">
                · {storefront.service_area}
              </span>
            ) : null}
          </div>

          <div className="no-scrollbar -mx-1 mt-3 flex gap-2 overflow-x-auto px-1">
            <a
              href={waLink(
                storefront.whatsapp_number,
                buildCustomerMessage("cust_shop_inquiry", "en", {
                  shop_name: merchant.display_name,
                }),
              )}
              target="_blank"
              rel="noreferrer"
              className="flex h-10 shrink-0 items-center gap-1.5 rounded-full bg-whatsapp-600 px-4 text-[13px] font-semibold text-white shadow-sf-1 transition active:scale-[0.98]"
            >
              <MessageCircle className="h-4 w-4" /> WhatsApp
            </a>
            {storefront.whatsapp_number ? (
              <a
                href={telLink(storefront.whatsapp_number)}
                className="flex h-10 shrink-0 items-center gap-1.5 rounded-full bg-sf-surface-container-low px-4 text-[13px] font-medium text-sf-on-surface-variant transition hover:bg-sf-surface-container"
              >
                <Phone className="h-4 w-4" /> Call
              </a>
            ) : null}
            {storefront.maps_url ? (
              <a
                href={storefront.maps_url}
                target="_blank"
                rel="noreferrer"
                className="flex h-10 shrink-0 items-center gap-1.5 rounded-full bg-sf-surface-container-low px-4 text-[13px] font-medium text-sf-on-surface-variant transition hover:bg-sf-surface-container"
              >
                <MapPin className="h-4 w-4" /> Directions
              </a>
            ) : null}
            <button
              type="button"
              onClick={() => shareShop(merchant.display_name)}
              className="flex h-10 shrink-0 items-center gap-1.5 rounded-full bg-sf-surface-container-low px-4 text-[13px] font-medium text-sf-on-surface-variant transition hover:bg-sf-surface-container"
            >
              <Share2 className="h-4 w-4" /> {shopShared ? "Link copied" : "Share"}
            </button>
            {storefront.links.map((link) => (
              <a
                key={`${link.label}-${link.url}`}
                href={link.url}
                target="_blank"
                rel="noreferrer"
                className="flex h-10 shrink-0 items-center rounded-full bg-sf-surface-container-low px-4 text-[13px] font-medium text-sf-on-surface-variant transition hover:bg-sf-surface-container"
              >
                {link.label}
              </a>
            ))}
          </div>

          {storefront.pinned_notice || storefront.shop_notice ? (
            <p className="mt-3 flex items-start gap-2 rounded-sf-md bg-sf-secondary-container/80 px-3.5 py-2.5 text-[13px] font-medium text-sf-on-secondary-container">
              <Sparkles className="mt-0.5 h-4 w-4 shrink-0" />
              {storefront.pinned_notice || storefront.shop_notice}
            </p>
          ) : null}
        </div>
      </header>

      <div className="sticky top-0 z-20 bg-sf-surface/90 shadow-sf-1 backdrop-blur-xl">
        <div className="mx-auto max-w-2xl px-4 py-2.5">
          <div className="flex h-12 items-center gap-3 rounded-full bg-sf-surface-container-low px-4 transition focus-within:ring-2 focus-within:ring-sf-primary/20">
            <Search className="h-5 w-5 shrink-0 text-sf-on-surface-variant" />
            <input
              type="search"
              aria-label="Search items"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search the shop"
              className="h-full min-w-0 flex-1 appearance-none bg-transparent text-[16px] text-sf-on-surface outline-none placeholder:text-sf-on-surface-variant"
            />
            {search ? (
              <button
                aria-label="Clear search"
                onClick={() => setSearch("")}
                className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-sf-on-surface-variant transition hover:bg-sf-surface-container-highest"
              >
                <X className="h-4 w-4" />
              </button>
            ) : null}
          </div>
          <div className="no-scrollbar -mx-1 mt-2.5 flex gap-2 overflow-x-auto px-1">
            <SfChip selected={category === "all"} onClick={() => setCategory("all")}>
              All
            </SfChip>
            {allCategories.map((entry) => (
              <SfChip
                key={entry.id}
                selected={category === entry.id}
                onClick={() => setCategory(entry.id)}
              >
                {entry.name}
              </SfChip>
            ))}
          </div>
        </div>
      </div>

      <main className="mx-auto max-w-2xl px-4 pt-5">
        {highlighted.length ? (
          <section className="mb-5 overflow-hidden rounded-sf-lg bg-sf-secondary-container p-4 shadow-sf-1">
            <p className="mb-3 flex items-center gap-1.5 text-[13px] font-semibold uppercase tracking-wide text-sf-on-secondary-container">
              <Sparkles className="h-4 w-4" /> {highlightLabel}
            </p>
            <ul className="space-y-2">
              {highlighted.map((item) => (
                <li key={item.id}>
                  <button
                    onClick={() => setActiveItem(item)}
                    className="flex w-full items-center gap-3 rounded-sf-md bg-sf-surface-container-lowest p-2.5 text-left shadow-sf-1 transition hover:shadow-sf-2"
                  >
                    {item.media[0] ? (
                      <img
                        src={item.media[0].url}
                        alt=""
                        className="h-12 w-12 shrink-0 rounded-sf-sm object-cover"
                      />
                    ) : (
                      <span className="grid h-12 w-12 shrink-0 place-items-center rounded-sf-sm bg-sf-surface-container-high text-sm font-semibold text-sf-on-surface-variant">
                        {item.name.slice(0, 1).toUpperCase()}
                      </span>
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px] font-medium">{item.name}</span>
                      {item.description ? (
                        <span className="line-clamp-1 block text-[12px] text-sf-on-surface-variant">
                          {item.description}
                        </span>
                      ) : null}
                      <SfPrice
                        paise={displayPrice(item)}
                        pricingMode={item.pricing_mode}
                        className="text-[13px] text-sf-on-surface-variant"
                      />
                    </span>
                    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-sf-primary text-sf-on-primary">
                      <Plus className="h-4 w-4" />
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {data.featured.length > 0 && category === "all" && !search.trim() ? (
          <section className="mb-6">
            <div className="mb-3 flex items-end justify-between gap-2">
              <h2 className="font-display text-xl font-semibold tracking-tight">
                Today's Special
              </h2>
              <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-sf-tertiary">
                Fresh picks from the shop
              </span>
            </div>
            <div className="no-scrollbar -mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-1">
              {data.featured.map((item) => (
                <button
                  key={item.id}
                  onClick={() => setActiveItem(item)}
                  className="w-40 shrink-0 snap-start overflow-hidden rounded-sf-lg bg-sf-surface-container-low text-left transition hover:bg-sf-surface-container active:scale-[0.98]"
                >
                  {item.media[0] ? (
                    <img src={item.media[0].url} alt="" className="h-28 w-full object-cover" />
                  ) : (
                    <span className="grid h-28 w-full place-items-center bg-sf-surface-container-high text-2xl font-semibold text-sf-on-surface-variant">
                      {item.name.slice(0, 1).toUpperCase()}
                    </span>
                  )}
                  <span className="block p-3">
                    <span className="line-clamp-1 block text-[14px] font-semibold leading-snug">
                      {item.name}
                    </span>
                    {item.description ? (
                      <span className="line-clamp-1 block text-[11px] text-sf-on-surface-variant">
                        {item.description}
                      </span>
                    ) : null}
                    <SfPrice
                      paise={displayPrice(item)}
                      pricingMode={item.pricing_mode}
                      className="mt-1 block text-[14px] text-sf-on-surface-variant"
                    />
                  </span>
                </button>
              ))}
            </div>
          </section>
        ) : null}

        {!storefront.accepting_orders ? (
          <p className="mb-3 flex items-start gap-2 rounded-sf-md bg-sf-secondary-container px-3.5 py-2.5 text-[13px] font-medium text-sf-on-secondary-container">
            <Clock className="mt-0.5 h-4 w-4 shrink-0" />
            Shop is not accepting new orders right now. You can still browse.
          </p>
        ) : null}
        {storefront.away_until ? (
          <p className="mb-3 flex items-start gap-2 rounded-sf-md bg-sf-secondary-container px-3.5 py-2.5 text-[13px] font-medium text-sf-on-secondary-container">
            <Clock className="mt-0.5 h-4 w-4 shrink-0" /> Away until{" "}
            {formatDate(storefront.away_until)}
            {storefront.away_note ? ` · ${storefront.away_note}` : ""}
          </p>
        ) : null}

        {items.length === 0 ? (
          search.trim() || category !== "all" ? (
            <div className="rounded-sf-lg bg-sf-surface-container-low py-12 text-center">
              <span className="mx-auto grid h-16 w-16 place-items-center rounded-sf-lg bg-sf-surface-container-high text-sf-on-surface-variant">
                <Search className="h-7 w-7" />
              </span>
              <p className="mt-4 font-display text-lg font-semibold">Nothing matches</p>
              <p className="mt-1 text-[15px] text-sf-on-surface-variant">
                Try a different word or category.
              </p>
              <SfButton
                variant="tonal"
                className="mt-4"
                onClick={() => {
                  setSearch("");
                  setCategory("all");
                }}
              >
                Clear search
              </SfButton>
            </div>
          ) : (
            <div className="rounded-sf-lg bg-sf-surface-container-low py-12 text-center">
              <span className="mx-auto grid h-16 w-16 place-items-center rounded-sf-lg bg-sf-surface-container-high text-sf-on-surface-variant">
                <Sparkles className="h-7 w-7" />
              </span>
              <p className="mt-4 font-display text-lg font-semibold">The shelves are being stocked</p>
              <p className="mt-1 text-[15px] text-sf-on-surface-variant">
                This shop hasn't listed items yet. Check back soon.
              </p>
              {storefront.whatsapp_number ? (
                <a
                  href={waLink(
                    storefront.whatsapp_number,
                    buildCustomerMessage("cust_shop_inquiry", "en", {
                      shop_name: merchant.display_name,
                    }),
                  )}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-4 inline-flex h-10 items-center gap-1.5 rounded-full bg-whatsapp-600 px-4 text-[13px] font-semibold text-white"
                >
                  <MessageCircle className="h-4 w-4" /> Ask on WhatsApp
                </a>
              ) : null}
            </div>
          )
        ) : groups ? (
          <div className="space-y-8">
            {groups.map((group) => (
              <section key={group.id}>
                <h2 className="mb-3 flex items-baseline gap-2 font-display text-xl font-semibold tracking-tight">
                  {group.name}
                  <span className="text-[12px] font-normal text-sf-outline">
                    {group.items.length}
                  </span>
                </h2>
                <ul className={cn("grid gap-3", isGrid ? "grid-cols-2" : "sm:grid-cols-2")}>
                  {group.items.map((item) => (
                    <li key={item.id}>
                      <ItemCard
                        item={item}
                        onOpen={setActiveItem}
                        onQuickAdd={quickAdd}
                        cartQty={cartQtyFor(item)}
                        compact={isGrid}
                      />
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        ) : (
          <ul className={cn("grid gap-3", isGrid ? "grid-cols-2" : "sm:grid-cols-2")}>
            {items.map((item) => (
              <li key={item.id}>
                <ItemCard
                        item={item}
                        onOpen={setActiveItem}
                        onQuickAdd={quickAdd}
                        cartQty={cartQtyFor(item)}
                        compact={isGrid}
                      />
              </li>
            ))}
          </ul>
        )}

        {lastOrder ? (
          <a
            href={lastOrder}
            className="mt-6 inline-flex items-center gap-1.5 rounded-full bg-sf-surface-container-low px-4 py-2 text-[13px] font-medium text-sf-primary"
          >
            Track your last order <ArrowRight className="h-3.5 w-3.5" />
          </a>
        ) : null}

        <section className="mt-8 rounded-sf-lg bg-sf-surface-container-low p-5">
          <h2 className="font-display text-base font-semibold">Good to know</h2>
          <div className="mt-2 space-y-2 text-[14px] text-sf-on-surface-variant">
            {storefront.full_address ? (
              <p className="flex gap-2">
                <MapPin className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{storefront.full_address}</span>
              </p>
            ) : null}
            {storefront.shop_notice ? <p>{storefront.shop_notice}</p> : null}
            {storefront.order_notes.map((note) => (
              <p key={note} className="flex gap-2">
                <span className="text-sf-tertiary">•</span>
                {note}
              </p>
            ))}
          </div>
        </section>

        <PlatformBrandingFooter surface="storefront" merchantSlug={merchant.slug} />
      </main>

      {cartCount > 0 ? (
        <div className="fixed inset-x-0 bottom-0 z-30 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <button
            onClick={() => setRequestOpen(true)}
            className="mx-auto flex h-16 w-full max-w-2xl items-center justify-between gap-3 rounded-full bg-sf-primary pl-5 pr-2 text-sf-on-primary shadow-sf-3 transition active:scale-[0.99]"
          >
            <span className="flex items-center gap-2.5 text-[15px] font-medium">
              <span className="grid h-8 min-w-8 place-items-center rounded-full bg-sf-on-primary/20 px-2 text-sm font-semibold tabular-nums">
                {cartCount}
              </span>
              {cartSummary.primary}
            </span>
            <span className="flex h-12 items-center gap-1.5 rounded-full bg-sf-on-primary/15 px-5 text-[15px] font-semibold">
              Review <ArrowRight className="h-4 w-4" />
            </span>
          </button>
        </div>
      ) : null}

      <ItemSheet
        key={activeItem?.id ?? "none"}
        item={activeItem}
        slug={slug}
        shopName={merchant.display_name}
        shopWhatsapp={storefront.whatsapp_number}
        orderingOpen={orderingOpen}
        asPage={Boolean(itemSlug)}
        related={(data.items ?? [])
          .filter(
            (entry) =>
              entry.id !== activeItem?.id &&
              entry.category_id === activeItem?.category_id,
          )
          .slice(0, 4)}
        onRelated={(next) => {
          setActiveItem(next);
          if (itemSlug) navigate(`/${slug}/i/${next.slug}`);
        }}
        onClose={() => {
          setActiveItem(null);
          if (itemSlug) navigate(`/${slug}`, { replace: true });
        }}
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
          setLastOrder(result.tracking_url);
          try {
            localStorage.setItem(LAST_ORDER_KEY, result.tracking_url);
          } catch {
            /* private mode: the link is still shown on the confirmation */
          }
        }}
      />

      <PublicSheet
        open={confirmation !== null}
        theme="storefront"
        onOpenChange={(open) => {
          if (!open) setConfirmation(null);
        }}
        title="Request sent!"
        footer={
          confirmation ? (
            <a
              href={waLink(
                storefront.whatsapp_number,
                buildCustomerMessage("cust_order_sent", "en", {
                  shop_name: merchant.display_name,
                  order_no: confirmation.order_number,
                  total: formatPaise(confirmation.total_paise),
                  parchi_url: confirmation.tracking_url,
                }),
              )}
              target="_blank"
              rel="noreferrer"
              className="flex h-12 items-center justify-center gap-2 rounded-full bg-whatsapp-600 font-semibold text-white transition active:scale-[0.99]"
            >
              <MessageCircle className="h-4 w-4" /> Send details on WhatsApp
            </a>
          ) : null
        }
      >
        {confirmation ? (
          <div className="space-y-4 pb-2 text-center">
            <div className="mx-auto grid h-16 w-16 place-items-center rounded-full bg-sf-primary-container text-sf-on-primary-container">
              <Check className="h-8 w-8" />
            </div>
            <div>
              <p className="font-display text-lg font-semibold">
                Order {confirmation.order_number}
              </p>
              <p className="mt-1 text-[15px] text-sf-on-surface-variant">
                The shop will confirm shortly. Save this link to check status:
              </p>
            </div>
            <a
              href={confirmation.tracking_url}
              className="block break-all rounded-sf-md bg-sf-surface-container-high p-3 text-[13px] text-sf-primary"
            >
              {confirmation.tracking_url}
            </a>
            <SfButton
              variant="tonal"
              className="w-full"
              leading={shared ? <Check className="h-4 w-4" /> : <Share2 className="h-4 w-4" />}
              onClick={() =>
                void shareTracking({
                  title: `Order ${confirmation.order_number}`,
                  url: confirmation.tracking_url,
                })
              }
            >
              {shared ? "Link copied!" : "Share tracking link"}
            </SfButton>
          </div>
        ) : null}
      </PublicSheet>
    </div>
  );
}

function SfChip({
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
        "flex h-10 shrink-0 items-center gap-1.5 rounded-full px-4 text-[13px] font-medium transition",
        selected
          ? "bg-sf-primary text-sf-on-primary shadow-sf-1"
          : "bg-sf-surface-container-low text-sf-on-surface-variant hover:bg-sf-surface-container-high",
      )}
    >
      {selected ? <Check className="h-3.5 w-3.5" /> : null}
      {children}
    </button>
  );
}

/** Lowest active variant price wins; the base price is only a fallback. */
function displayPrice(item: StoreItem): number | null {
  const variantPrices = item.variants
    .filter((entry) => entry.is_active && entry.price_paise != null)
    .map((entry) => entry.price_paise as number);
  return variantPrices.length ? Math.min(...variantPrices) : item.base_price_paise;
}

function SfPrice({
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

type SfVariant = "filled" | "tonal" | "outlined" | "text" | "elevated";

function SfButton({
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
        "inline-flex min-h-12 items-center justify-center gap-2 rounded-full px-6 text-sm font-semibold transition active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-40",
        variant === "filled" &&
          "bg-sf-primary text-sf-on-primary shadow-sf-1 hover:bg-sf-primary/90",
        variant === "tonal" &&
          "bg-sf-secondary-container text-sf-on-secondary-container hover:bg-sf-secondary-container/80",
        variant === "outlined" &&
          "border border-sf-outline text-sf-primary hover:bg-sf-primary/5",
        variant === "text" && "text-sf-primary hover:bg-sf-primary/5",
        variant === "elevated" &&
          "bg-sf-surface-container-lowest text-sf-primary shadow-sf-1 hover:shadow-sf-2",
        className,
      )}
      {...props}
    >
      {loading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : leading}
      {children}
    </button>
  );
}

function SfField({
  label,
  hint,
  className,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { label?: string; hint?: string }) {
  return (
    <div>
      {label ? (
        <div className="mb-1.5 flex items-baseline justify-between gap-2">
          <span className="text-[13px] font-medium text-sf-on-surface-variant">{label}</span>
          {hint ? <span className="text-xs text-sf-outline">{hint}</span> : null}
        </div>
      ) : null}
      <input
        className={cn(
          "h-14 w-full rounded-sf-md bg-sf-surface-container-low px-4 text-[16px] text-sf-on-surface outline-none transition placeholder:text-sf-outline focus:ring-2 focus:ring-sf-primary/20",
          className,
        )}
        {...props}
      />
    </div>
  );
}

function SfTextArea({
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
          "min-h-24 w-full rounded-sf-md bg-sf-surface-container-low px-4 py-3 text-[16px] text-sf-on-surface outline-none transition placeholder:text-sf-outline focus:ring-2 focus:ring-sf-primary/20",
          className,
        )}
        {...props}
      />
    </div>
  );
}

function ItemSheet({
  item,
  slug,
  shopName,
  shopWhatsapp,
  orderingOpen,
  asPage = false,
  related = [],
  onRelated,
  onClose,
  onAdd,
}: {
  item: StoreItem | null;
  slug: string;
  shopName: string;
  shopWhatsapp: string | null;
  orderingOpen: boolean;
  /** Full-screen item page (deep link) instead of a bottom sheet. */
  asPage?: boolean;
  related?: StoreItem[];
  onRelated?: (item: StoreItem) => void;
  onClose: () => void;
  onAdd: (line: CartLine) => void;
}) {
  const [variantId, setVariantId] = useState<string | null>(null);
  const [modifierIds, setModifierIds] = useState<string[]>([]);
  const [activeMedia, setActiveMedia] = useState(0);
  const [qty, setQty] = useState(item?.min_order_qty || 1);
  const [note, setNote] = useState("");
  const [slot, setSlot] = useState<{ startsAt: string; endsAt: string; label: string } | null>(null);
  // The button stays tappable so a missing choice can be pointed at, not just greyed out.
  const [showErrors, setShowErrors] = useState(false);

  const variant = item?.variants.find((entry) => entry.id === variantId) ?? null;
  const slotData = useAsync<Array<{ starts_at: string; ends_at: string }>>(
    async () => {
      const query = new URLSearchParams({ qty: String(qty) });
      if (variantId) query.set("variant_id", variantId);
      if (modifierIds.length) query.set("modifier_ids", [...modifierIds].sort().join(","));
      const response = await fetch(
        `/api/v1/public/s/${slug}/items/${item!.slug}/slots?${query.toString()}`,
      );
      if (!response.ok) return [];
      const payload = (await response.json()) as {
        slots: Array<{ starts_at: string; ends_at: string }>;
      };
      return payload.slots;
    },
    [slug, item?.id, variantId, modifierIds.join(","), qty],
    { enabled: Boolean(item && item.scheduling_mode === "exact_slot") },
  );

  if (!item) return null;

  const selectedModifiers = item.modifier_groups.flatMap((group) =>
    group.options.filter((option) => modifierIds.includes(option.id)),
  );
  const base = variant?.price_paise ?? item.base_price_paise ?? 0;
  const unitPrice = base + selectedModifiers.reduce((sum, option) => sum + option.price_delta_paise, 0);
  const total = unitPrice * qty;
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
    item.pricing_mode !== "on_request" &&
    (item.base_price_paise != null ||
      item.variants.some((entry) => entry.is_active && entry.price_paise != null));
  const fromPrice = item.variants.length > 0 && !variantId ? displayPrice(item) : null;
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
      theme="storefront"
      mode={asPage ? "page" : "sheet"}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={item.name}
      footer={
        <div className="space-y-2">
          {blockReason ? (
            <p className="text-center text-[13px] text-sf-on-surface-variant">{blockReason}</p>
          ) : null}
          <SfButton
            className="w-full"
            disabled={!orderingOpen}
            onClick={() => {
              if (!canAdd) {
                setShowErrors(true);
                return;
              }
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
              });
            }}
          >
            {hasPrice
              ? `Add · ${
                  item.pricing_mode === "starting_from"
                    ? `Starts from ${formatPaise(total)}`
                    : formatPaise(total)
                }`
              : "Add to request"}
          </SfButton>
          <p className="text-center text-[11px] text-sf-outline">
            The shop confirms every request · you pay after confirmation
          </p>
        </div>
      }
    >
      <div className="space-y-5 pb-2">
        {item.media.length ? (
          <div>
            <div className="-mx-4 -mt-4 mb-3 overflow-hidden rounded-b-sf-xl bg-sf-surface-container-low">
              <img
                src={item.media[Math.min(activeMedia, item.media.length - 1)]?.url}
                alt={item.name}
                className="max-h-[38dvh] w-full object-cover"
              />
            </div>
            {item.media.length > 1 ? (
              <div className="no-scrollbar mb-2 flex gap-2 overflow-x-auto">
                {item.media.map((media, index) => (
                  <button
                    key={media.id}
                    type="button"
                    aria-label={`Photo ${index + 1}`}
                    aria-pressed={index === activeMedia}
                    onClick={() => setActiveMedia(index)}
                    className={cn(
                      "h-14 w-14 shrink-0 overflow-hidden rounded-sf-sm border-2 transition",
                      index === activeMedia
                        ? "border-sf-primary"
                        : "border-transparent opacity-70 hover:opacity-100",
                    )}
                  >
                    <img src={media.url} alt="" className="h-full w-full object-cover" />
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        ) : (
          /* No photo yet: a branded tile instead of a blank gap. */
          <div className="-mx-4 -mt-4 mb-3 grid aspect-[4/3] max-h-[30dvh] w-[calc(100%+2rem)] place-items-center overflow-hidden rounded-b-sf-xl bg-gradient-to-br from-sf-primary-container via-sf-surface-container-low to-sf-tertiary-container">
            <span className="font-display text-6xl font-semibold text-sf-on-primary-container/50">
              {item.name.slice(0, 1).toUpperCase()}
            </span>
          </div>
        )}
        <div className="flex flex-wrap items-baseline gap-2">
          <span className="font-display text-[30px] font-semibold leading-none tracking-tight tabular-nums">
            {fromPrice != null
              ? `From ${formatPaise(fromPrice)}`
              : hasPrice
                ? formatPaise(unitPrice)
                : "Ask for price"}
          </span>
          {item.compare_at_price_paise != null &&
          item.compare_at_price_paise > unitPrice ? (
            <span className="text-[14px] text-sf-outline line-through">
              {formatPaise(item.compare_at_price_paise)}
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
              {item.availability_badge === "low_stock" ? "Low stock" : "Out of stock"}
            </span>
          ) : null}
        </div>
        {item.description ? (
          <p className="text-[14px] leading-relaxed text-sf-on-surface-variant">
            {item.description}
          </p>
        ) : null}
        {item.highlights?.length ? (
          <div className="flex flex-wrap gap-1.5">
            {item.highlights.map((highlight) => (
              <span
                key={highlight}
                className="rounded-full bg-sf-surface-container-high px-2.5 py-1 text-[11px] font-medium text-sf-on-surface-variant"
              >
                {highlight}
              </span>
            ))}
          </div>
        ) : null}
        {item.item_type === "digital" ||
        (item.billing_cycle && item.billing_cycle !== "one_time") ? (
          <div className="flex flex-wrap gap-1.5 text-[11px] text-sf-on-surface-variant">
            {item.item_type === "digital" ? (
              <span className="rounded-full bg-sf-primary-container px-2.5 py-1 font-medium text-sf-on-primary-container">
                Delivered after payment
              </span>
            ) : null}
            {item.billing_cycle && item.billing_cycle !== "one_time" ? (
              <span className="rounded-full bg-sf-surface-container-high px-2.5 py-1 font-medium">
                {item.billing_cycle.replace(/_/g, " ")} billing
              </span>
            ) : null}
          </div>
        ) : null}
        {item.availability_badge === "out_of_stock" && shopWhatsapp ? (
          <a
            href={waLink(
              shopWhatsapp,
              buildCustomerMessage("cust_item_inquiry", "en", {
                shop_name: shopName,
                item_name: item.name,
              }),
            )}
            target="_blank"
            rel="noreferrer"
            className="flex h-11 items-center justify-center gap-2 rounded-full bg-whatsapp-600 text-sm font-semibold text-white"
          >
            <MessageCircle className="h-4 w-4" /> Ask if available
          </a>
        ) : null}
        {item.variants.length ? (
          <div>
            <p
              className={cn(
                "mb-2 text-[13px] font-medium",
                showErrors && !variantId
                  ? "text-sf-error"
                  : "text-sf-on-surface-variant",
              )}
            >
              Choose option
            </p>
            <div className="flex flex-wrap gap-2">
              {item.variants.filter((entry) => entry.is_active).map((entry) => (
                <button
                  key={entry.id}
                  onClick={() => setVariantId(entry.id)}
                  className={cn(
                    "min-h-10 rounded-full border px-4 text-[13px] font-medium transition",
                    variantId === entry.id
                      ? "border-transparent bg-sf-primary text-sf-on-primary shadow-sf-1"
                      : "border-sf-outline-variant/70 text-sf-on-surface-variant hover:bg-sf-surface-container-high",
                  )}
                >
                  {variantId === entry.id ? <Check className="mr-1 inline h-3 w-3" /> : null}
                  {entry.label}
                  {entry.price_paise != null ? ` · ${formatPaise(entry.price_paise)}` : ""}
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {item.modifier_groups.map((group) => (
          <div key={group.id}>
            <p
              className={cn(
                "mb-2 flex items-center justify-between text-[13px] font-medium",
                showErrors && !groupValid(group)
                  ? "text-sf-error"
                  : "text-sf-on-surface-variant",
              )}
            >
              <span>
                {group.name}
                {group.is_required ? <span className="text-sf-error"> *</span> : null}
              </span>
              <span className="text-xs text-sf-outline">
                {group.selection_type === "single" ? "Choose 1" : `Up to ${group.max_select ?? "many"}`}
              </span>
            </p>
            <div className="space-y-1.5">
              {group.options.map((option) => {
                const checked = modifierIds.includes(option.id);
                return (
                <label
                  key={option.id}
                  className={cn(
                    "flex min-h-12 items-center gap-3 rounded-sf-md px-4 text-[15px] transition",
                    checked
                      ? "bg-sf-primary-container ring-1 ring-sf-primary"
                      : "bg-sf-surface-container-low hover:bg-sf-surface-container",
                  )}
                >
                  <input
                    type={group.selection_type === "single" ? "radio" : "checkbox"}
                    name={group.id}
                    checked={checked}
                    onChange={() => toggleModifier(group, option.id)}
                    className="peer sr-only"
                  />
                  <span
                    aria-hidden
                    className={cn(
                      "grid h-5 w-5 shrink-0 place-items-center border-2 transition",
                      group.selection_type === "single" ? "rounded-full" : "rounded-md",
                      checked
                        ? "border-sf-primary bg-sf-primary text-sf-on-primary"
                        : "border-sf-outline",
                    )}
                  >
                    {checked ? <Check className="h-3 w-3" /> : null}
                  </span>
                  <span className="flex-1">{option.label}</span>
                  {option.price_delta_paise ? (
                    <span className="text-[13px] font-medium text-sf-on-surface-variant">
                      +{formatPaise(option.price_delta_paise)}
                    </span>
                  ) : null}
                </label>
                );
              })}
            </div>
          </div>
        ))}

        {needsSlot ? (
          <div>
            <p
              className={cn(
                "mb-2 text-[13px] font-medium",
                showErrors && !slot ? "text-sf-error" : "text-sf-on-surface-variant",
              )}
            >
              Pick a time
            </p>
            {item.lead_time_mins || item.max_advance_days ? (
              <p className="-mt-1 mb-2 text-[11px] text-sf-outline">
                {item.lead_time_mins ? `Book at least ${item.lead_time_mins} min ahead` : ""}
                {item.lead_time_mins && item.max_advance_days ? " · " : ""}
                {item.max_advance_days ? `up to ${item.max_advance_days} days ahead` : ""}
              </p>
            ) : null}
            {slotData.data && slotData.data.length ? (
              <div className="grid grid-cols-3 gap-2">
                {slotData.data.slice(0, 12).map((entry) => {
                  const label = formatDateTime(entry.starts_at);
                  const active = slot?.startsAt === entry.starts_at;
                  return (
                    <button
                      key={entry.starts_at}
                      onClick={() =>
                        setSlot({ startsAt: entry.starts_at, endsAt: entry.ends_at, label })
                      }
                      className={cn(
                        "min-h-11 rounded-sf-sm px-1 text-xs font-medium transition",
                        active
                          ? "bg-sf-primary text-sf-on-primary shadow-sf-1"
                          : "bg-sf-surface-container-low text-sf-on-surface-variant hover:bg-sf-surface-container-high",
                      )}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            ) : (
              <p className="text-[13px] text-sf-outline">
                No open slots in the next days. Contact the shop on WhatsApp.
              </p>
            )}
          </div>
        ) : null}

        <div className="rounded-sf-md bg-sf-surface-container-low px-3 py-2">
          <div className="flex items-center justify-between">
            <span className="text-[15px] font-medium">Quantity</span>
            <div className="flex items-center gap-2">
              <button
                aria-label="Less"
                onClick={() => setQty((value) => Math.max(item.min_order_qty || 1, value - (item.qty_step || 1)))}
                className="grid h-11 w-11 place-items-center rounded-full bg-sf-secondary-container text-sf-on-secondary-container transition active:scale-95"
              >
                <Minus className="h-4 w-4" />
              </button>
              <span className="w-10 text-center text-[16px] font-semibold tabular-nums">{qty}</span>
              <button
                aria-label="More"
                onClick={() => setQty((value) => value + (item.qty_step || 1))}
                disabled={item.max_order_qty != null && qty >= item.max_order_qty}
                className="grid h-11 w-11 place-items-center rounded-full bg-sf-secondary-container text-sf-on-secondary-container transition active:scale-95 disabled:opacity-40"
              >
                <Plus className="h-4 w-4" />
              </button>
            </div>
          </div>
          <div className="mt-1 flex items-baseline justify-between text-[13px] text-sf-on-surface-variant">
            <span>
              {formatPaise(unitPrice)} each
              {item.unit_label ? ` · ${item.unit_label}` : ""}
            </span>
            <span className="text-[15px] font-semibold text-sf-on-surface">
              {formatPaise(total)}
            </span>
          </div>
        </div>

        <SfField
          label={item.customer_note_prompt || "Note for the shop"}
          hint="optional"
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />

        {related.length ? (
          <div>
            <p className="mb-2 text-[13px] font-medium text-sf-on-surface-variant">
              More from this shop
            </p>
            <div className="no-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1">
              {related.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  onClick={() => onRelated?.(entry)}
                  className="w-32 shrink-0 overflow-hidden rounded-sf-md bg-sf-surface-container-low text-left"
                >
                  {entry.media[0] ? (
                    <img
                      src={entry.media[0].url}
                      alt=""
                      loading="lazy"
                      className="h-20 w-full object-cover"
                    />
                  ) : (
                    <span className="grid h-20 w-full place-items-center bg-sf-surface-container-high text-sm font-semibold text-sf-on-surface-variant">
                      {entry.name.slice(0, 1).toUpperCase()}
                    </span>
                  )}
                  <span className="block p-2">
                    <span className="block truncate text-[12px] font-medium">
                      {entry.name}
                    </span>
                    <SfPrice
                      paise={displayPrice(entry)}
                      pricingMode={entry.pricing_mode}
                      className="text-[11px]"
                    />
                  </span>
                </button>
              ))}
            </div>
          </div>
        ) : null}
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
    total_paise: number;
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
  const summary = formatCartSummary(
    cart.map((line) => ({
      pricingMode: line.item.pricing_mode,
      lineTotalPaise: line.item.pricing_mode === "on_request" ? 0 : lineTotal(line),
    })),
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
        total_paise: Number(payload.grand_total_paise ?? total),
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
      theme="storefront"
      onOpenChange={onOpenChange}
      title="Send request"
      description={`To ${merchant.display_name}. No account needed.`}
      footer={
        <div className="space-y-2">
          {!orderingOpen ? (
            <p className="text-center text-[13px] text-sf-on-surface-variant">
              This shop is not accepting new orders right now.
            </p>
          ) : null}
          <SfButton
            className="w-full"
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
            {summary.needsConfirmation
              ? "Send Request"
              : `Send Request · ${summary.primary}`}
          </SfButton>
          {summary.secondary ? (
            <p className="text-center text-[13px] text-sf-on-surface-variant">
              {summary.secondary}
            </p>
          ) : null}
        </div>
      }
    >
      <div className="space-y-4 pb-2">
        <div className="divide-y divide-sf-outline-variant/40 overflow-hidden rounded-sf-md bg-sf-surface-container-low">
          {cart.map((line) => (
            <div key={line.key} className="px-4 py-3">
              <div className="flex items-start gap-3">
                {line.item.media[0] ? (
                  <img
                    src={line.item.media[0].url}
                    alt=""
                    className="h-11 w-11 shrink-0 rounded-sf-sm object-cover"
                  />
                ) : (
                  <span className="grid h-11 w-11 shrink-0 place-items-center rounded-sf-sm bg-sf-surface-container-high text-[13px] font-semibold text-sf-on-surface-variant">
                    {line.item.name.slice(0, 1).toUpperCase()}
                  </span>
                )}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[14px] font-medium">
                    {line.item.name}
                    {line.variant ? ` · ${line.variant.label}` : ""}
                  </p>
                  {line.modifiers.length ? (
                    <p className="truncate text-[11px] text-sf-on-surface-variant">
                      {line.modifiers.map((option) => option.label).join(", ")}
                    </p>
                  ) : null}
                  {line.slotLabel ? (
                    <p className="text-[11px] text-sf-on-surface-variant">{line.slotLabel}</p>
                  ) : null}
                </div>
                <span className="shrink-0 text-[14px] font-semibold tabular-nums">
                  {line.item.pricing_mode === "on_request"
                    ? "Ask"
                    : line.item.pricing_mode === "starting_from"
                      ? `From ${formatPaise(lineTotal(line))}`
                      : formatPaise(lineTotal(line))}
                </span>
              </div>
              <div className="mt-2 flex items-center gap-2">
                <button
                  aria-label={`One less ${line.item.name}`}
                  disabled={line.qty <= 1}
                  onClick={() => updateQty(line.key, -1)}
                  className="grid h-10 w-10 place-items-center rounded-full bg-sf-secondary-container text-sf-on-secondary-container transition active:scale-95 disabled:opacity-40"
                >
                  <Minus className="h-3.5 w-3.5" />
                </button>
                <span className="w-7 text-center text-[13px] font-semibold tabular-nums">
                  {line.qty}
                </span>
                <button
                  aria-label={`One more ${line.item.name}`}
                  onClick={() => updateQty(line.key, 1)}
                  className="grid h-10 w-10 place-items-center rounded-full bg-sf-secondary-container text-sf-on-secondary-container transition active:scale-95"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
                <button
                  aria-label={`Remove ${line.item.name}`}
                  onClick={() => removeLine(line.key)}
                  className="ml-auto grid h-10 w-10 place-items-center rounded-full text-sf-error transition hover:bg-sf-error-container"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
        <p className="text-[13px] font-medium text-sf-on-surface-variant">
          Your details
        </p>
        <SfField
          label="Your name"
          autoFocus
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <SfField
          label="WhatsApp number"
          type="tel"
          inputMode="tel"
          placeholder="+91 98111 22334"
          value={phone}
          onChange={(event) => setPhone(event.target.value)}
        />
        <AddressFields
          value={address}
          onChange={setAddress}
          compact
          required
          inputClassName="h-12 rounded-sf-md bg-sf-surface-container-low focus:ring-sf-primary/20"
        />
        <SfTextArea
          label="Anything else?"
          hint="optional"
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
        {error ? (
          <p className="rounded-sf-sm bg-sf-error-container px-4 py-3 text-[13px] text-sf-on-error-container">
            {error}
          </p>
        ) : null}
        <p className="text-xs text-sf-on-surface-variant">
          The shop confirms every request. You pay only after confirmation.
        </p>
      </div>
    </PublicSheet>
  );
}

function ItemCard({
  item,
  onOpen,
  onQuickAdd,
  cartQty = 0,
  compact = false,
}: {
  item: StoreItem;
  onOpen: (item: StoreItem) => void;
  onQuickAdd?: (item: StoreItem, delta: number) => void;
  cartQty?: number;
  compact?: boolean;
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
    item.scheduling_mode === "none" &&
    item.pricing_mode !== "on_request";
  const compare = item.compare_at_price_paise;
  const optionBadge = soldOut
    ? null
    : hasOptions
      ? `${activeVariants.length} option${activeVariants.length === 1 ? "" : "s"}`
      : item.scheduling_mode === "exact_slot"
        ? item.duration_mins
          ? `${item.duration_mins} min`
          : "Book a slot"
        : null;
  const quick = canQuickAdd ? (
    <QuickAdd qty={cartQty} onChange={(delta) => onQuickAdd?.(item, delta)} />
  ) : null;

  if (compact) {
    return (
      <div className="relative flex h-full flex-col overflow-hidden rounded-sf-lg bg-sf-surface-container-low text-left transition hover:bg-sf-surface-container">
        <button
          onClick={() => onOpen(item)}
          className="flex h-full w-full flex-col text-left active:scale-[0.99]"
        >
          {item.media[0] ? (
            <img
              src={item.media[0].url}
              alt=""
              loading="lazy"
              className="aspect-square w-full object-cover"
            />
          ) : (
            <span className="grid aspect-square w-full place-items-center bg-sf-surface-container-high text-lg font-semibold text-sf-on-surface-variant">
              {item.name.slice(0, 1).toUpperCase()}
            </span>
          )}
          <span className={cn("min-w-0 flex-1 p-2.5", quick && "pr-11")}>
            <span className="block truncate text-[13px] font-semibold">{item.name}</span>
            {item.description ? (
              <span className="line-clamp-1 block text-[11px] text-sf-on-surface-variant">
                {item.description}
              </span>
            ) : null}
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
              <span className="mt-0.5 block text-[11px] text-sf-outline">
                {optionBadge}
              </span>
            ) : null}
          </span>
        </button>
        {quick ? <div className="absolute bottom-2 right-2">{quick}</div> : null}
      </div>
    );
  }

  return (
    <div className="flex h-full w-full items-center gap-3 rounded-sf-lg bg-sf-surface-container-low p-3 text-left transition hover:bg-sf-surface-container">
      <button
        onClick={() => onOpen(item)}
        className="flex min-w-0 flex-1 items-center gap-3 text-left active:scale-[0.99]"
      >
        {item.media[0] ? (
          <img
            src={item.media[0].url}
            alt=""
            loading="lazy"
            className="h-24 w-24 shrink-0 rounded-sf-md object-cover"
          />
        ) : (
          <span className="grid h-24 w-24 shrink-0 place-items-center rounded-sf-md bg-sf-surface-container-high text-lg font-semibold text-sf-on-surface-variant">
            {item.name.slice(0, 1).toUpperCase()}
          </span>
        )}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[16px] font-semibold leading-snug">
            {item.name}
          </span>
          {item.description ? (
            <span className="line-clamp-2 block text-[13px] leading-snug text-sf-on-surface-variant">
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
              <span className="rounded-full bg-sf-surface-container-high px-2 py-0.5 text-[11px] font-semibold text-sf-on-surface-variant">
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
          </span>
        </span>
      </button>
      {quick ?? (
        <button
          type="button"
          aria-label={soldOut ? `Ask about ${item.name}` : `Open ${item.name}`}
          onClick={() => onOpen(item)}
          className={cn(
            "grid h-11 w-11 shrink-0 place-items-center rounded-full transition hover:scale-105",
            soldOut
              ? "bg-sf-surface-container-highest text-sf-on-surface-variant"
              : "bg-sf-primary text-sf-on-primary",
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
        className="grid h-9 w-9 place-items-center rounded-full bg-sf-primary text-sf-on-primary shadow-sf-1 transition active:scale-95"
      >
        <Plus className="h-4 w-4" />
      </button>
    );
  }
  return (
    <div className="flex items-center gap-0.5 rounded-full bg-sf-primary p-0.5 text-sf-on-primary shadow-sf-1">
      <button
        type="button"
        aria-label="Remove one"
        onClick={() => onChange(-1)}
        className="grid h-8 w-8 place-items-center rounded-full transition active:scale-95"
      >
        <Minus className="h-3.5 w-3.5" />
      </button>
      <span className="min-w-5 text-center text-[13px] font-semibold tabular-nums">
        {qty}
      </span>
      <button
        type="button"
        aria-label="Add one"
        onClick={() => onChange(1)}
        className="grid h-8 w-8 place-items-center rounded-full transition active:scale-95"
      >
        <Plus className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

function StorefrontSkeleton() {
  return (
    <div className="min-h-dvh bg-sf-surface px-4 pt-[max(1rem,env(safe-area-inset-top))]">
      <div className="mx-auto max-w-2xl animate-pulse space-y-4">
        <div className="rounded-sf-xl bg-sf-surface-container-low p-5">
          <div className="flex items-center gap-4">
            <div className="h-16 w-16 rounded-sf-lg bg-sf-surface-container-high" />
            <div className="flex-1 space-y-2">
              <div className="h-4 w-2/3 rounded-full bg-sf-surface-container-high" />
              <div className="h-3 w-1/2 rounded-full bg-sf-surface-container-high" />
            </div>
          </div>
          <div className="mt-4 h-10 w-2/3 rounded-full bg-sf-surface-container-high" />
        </div>
        <div className="h-14 rounded-full bg-sf-surface-container-high" />
        {[0, 1, 2].map((index) => (
          <div key={index} className="flex gap-3 rounded-sf-lg bg-sf-surface-container-low p-3">
            <div className="h-20 w-20 rounded-sf-md bg-sf-surface-container-high" />
            <div className="flex-1 space-y-2 pt-1">
              <div className="h-4 w-3/4 rounded-full bg-sf-surface-container-high" />
              <div className="h-3 w-1/2 rounded-full bg-sf-surface-container-high" />
              <div className="h-3 w-1/3 rounded-full bg-sf-surface-container-high" />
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

