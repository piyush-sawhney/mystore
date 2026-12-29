import {
  ArrowRight,
  Check,
  Clock,
  Download,
  MapPin,
  Menu,
  MessageCircle,
  Minus,
  Phone,
  Plus,
  Search,
  Share2,
  ShoppingCart,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

const LAST_ORDER_KEY = "mystore:last-order";

const lastCartKey = (slug: string) => `mystore:last-cart:${slug}`;
interface LastCartLine {
  itemId: string;
  qty: number;
}

function readLastCart(slug: string): LastCartLine[] {
  try {
    const raw = localStorage.getItem(lastCartKey(slug));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (line): line is LastCartLine =>
        typeof line === "object" &&
        line !== null &&
        typeof (line as LastCartLine).itemId === "string" &&
        typeof (line as LastCartLine).qty === "number",
    );
  } catch {
    return [];
  }
}
import { useNavigate, useParams, useSearchParams } from "react-router-dom";

import { AddressFields } from "../../components/ui/AddressFields";
import { PublicSheet } from "../../components/ui/PublicSheet";
import { StatusLight } from "../../components/ui/StatusLight";
import { SlotCalendar } from "../../components/ui/SlotCalendar";
import { PlatformBrandingFooter } from "../../components/PlatformBrandingFooter";
import { emptyAddress, formatAddress, cityFromLocationLabel, type AddressValue } from "../../lib/address";
import { APP_BASE_URL, APP_NAME } from "../../lib/brand";
import { telLink, waLink } from "../../lib/customerLinks";
import { formatCartSummary, formatPaise } from "../../lib/money";
import { canonicalPhone, nationalPhone } from "../../lib/phone";
import { formatSlotRange, groupSlotsByDay, timeZoneLabel } from "../../lib/slots";
import { buildCustomerMessage } from "../../lib/templates";
import { getInstallInstructions, isStandalone, useInstallPrompt } from "../../lib/install";
import { useAsync } from "../../lib/useAsync";
import { useShare } from "../../lib/useShare";
import { cn, formatDate, initials } from "../../lib/utils";
import {
  DAY_KEYS,
  DAY_ROWS,
  ItemCard,
  SfButton,
  SfChip,
  SfField,
  SfPrice,
  SfTextArea,
  WINDOW_OPTIONS,
  displayPrice,
  hoursByDay,
  itemPriceLabel,
  type CartLine,
  type ModifierGroup,
  type StoreItem,
  type Variant,
} from "./shopUi";

interface OrderSentResult {
  tracking_url: string;
  order_number: string;
  whatsapp_share_url: string;
  total_paise: number;
}

interface StorefrontData {
  merchant: { id: string; slug: string; display_name: string; currency: string; timezone: string };
  storefront: {
    is_live: boolean;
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
    description?: string | null;
    address_display?: "full" | "locality" | "none";
    show_hours?: boolean;
    /** False when the shop does not store customer addresses. */
    customer_address?: boolean;
    /** False when the shop does no B2B billing (no customer GSTIN capture). */
    customer_gst?: boolean;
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

/** Shape of `GET /api/v1/public/s/{slug}/items/{item_slug}`. */
interface PublicItemData {
  merchant: StorefrontData["merchant"];
  storefront: StorefrontData["storefront"];
  item: StoreItem;
}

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
  const [menuOpen, setMenuOpen] = useState(false);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [requestOpen, setRequestOpen] = useState(false);
  const [confirmation, setConfirmation] = useState<OrderSentResult | null>(null);
  const [lastOrder, setLastOrder] = useState<string | null>(() => {
    try {
      return localStorage.getItem(LAST_ORDER_KEY);
    } catch {
      return null;
    }
  });
  const [lastCart, setLastCart] = useState<LastCartLine[]>(() => readLastCart(slug));
  const [orderAgainDismissed, setOrderAgainDismissed] = useState(false);
  const [orderAgainNote, setOrderAgainNote] = useState("");
  const { shared, share: shareTracking } = useShare();
  const { shared: shopShared, share: shareShopLink } = useShare();
  // Per-shop PWA install (manifest served at /{slug}/manifest.webmanifest).
  const { canInstall, install } = useInstallPrompt();
  const [installHelpOpen, setInstallHelpOpen] = useState(false);
  const alreadyInstalled = isStandalone();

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

  // Deep links (/shop/i/item) load the single item first so the item page
  // paints without waiting for the whole catalog. The catalog still loads in
  // the background for the related-items strip.
  const itemStore = useAsync<PublicItemData>(
    async () => {
      const response = await fetch(`/api/v1/public/s/${slug}/items/${itemSlug}`);
      if (!response.ok) throw new Error("Item not found");
      return (await response.json()) as PublicItemData;
    },
    [slug, itemSlug],
    { enabled: Boolean(slug && itemSlug) },
  );

  const fetchedItem =
    itemStore.data && itemStore.data.item.slug === itemSlug ? itemStore.data.item : null;
  const pageItem = itemSlug
    ? activeItem && activeItem.slug === itemSlug
      ? activeItem
      : fetchedItem
    : null;
  const shownItem = itemSlug ? pageItem : activeItem;
  const shopMerchant = itemSlug ? itemStore.data?.merchant ?? null : data?.merchant ?? null;
  const shopStorefront = itemSlug ? itemStore.data?.storefront ?? null : data?.storefront ?? null;
  const orderingOpen = Boolean(
    shopStorefront?.is_live &&
      !(shopStorefront.away_until && new Date(shopStorefront.away_until) > new Date()),
  );

  useEffect(() => {
    if (!shopStorefront) return;
    const root = document.documentElement;
    root.dataset.accent = shopStorefront.storefront_accent ?? "teal";
    return () => {
      delete root.dataset.accent;
    };
  }, [shopStorefront]);

  useEffect(() => {
    if (!shopMerchant || !shopStorefront) return;
    const meta = document.querySelector('meta[name="description"]');
    const previousTitle = document.title;
    const previousDescription = meta?.getAttribute("content") ?? null;
    if (shownItem) {
      document.title = `${shownItem.name} · ${itemPriceLabel(shownItem)} · ${shopMerchant.display_name} | Powered by ${APP_NAME}`;
      if (meta) {
        meta.setAttribute(
          "content",
          (shownItem.description?.trim() || `${shownItem.name} at ${shopMerchant.display_name}`).slice(
            0,
            200,
          ),
        );
      }
    } else {
      document.title = `${shopMerchant.display_name} | Powered by ${APP_NAME}`;
      if (meta) {
        meta.setAttribute(
          "content",
          (shopStorefront.tagline?.trim() ||
            `Shop ${shopMerchant.display_name} online — pay by UPI, get instant order updates.`).slice(
            0,
            200,
          ),
        );
      }
    }
    return () => {
      document.title = previousTitle;
      if (meta && previousDescription !== null) {
        meta.setAttribute("content", previousDescription);
      }
    };
  }, [shopMerchant, shopStorefront, shownItem]);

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
  // Shared picks win; otherwise the merchant's featured items are highlighted.
  const highlightedItems = highlighted.length
    ? highlighted
    : category === "all" && !search.trim()
      ? data?.featured ?? []
      : [];

  const categoryName = shownItem?.category_id
    ? allCategories.find((entry) => entry.id === shownItem.category_id)?.name ?? null
    : null;

  const relatedItems = useMemo(() => {
    const list = store.data?.items ?? [];
    if (!shownItem) return [];
    const others = list.filter((entry) => entry.id !== shownItem.id);
    const sameCategory = others.filter((entry) => entry.category_id === shownItem.category_id);
    if (sameCategory.length) return sameCategory.slice(0, 4);
    const featured = others.filter((entry) => entry.is_featured);
    return (featured.length ? featured : others).slice(0, 4);
  }, [store.data, shownItem]);

  const cartCount = cart.reduce((total, line) => total + line.qty, 0);
  const cartLineTotal = (line: CartLine) =>
    line.qty *
    ((line.variant?.price_paise ?? line.item.base_price_paise ?? 0) +
      line.modifiers.reduce((sum, option) => sum + option.price_delta_paise, 0));
  const cartSummary = formatCartSummary(
    cart.map((line) => ({
      pricingMode: line.item.pricing_mode,
      lineTotalPaise: line.item.pricing_mode === "ask_price" ? 0 : cartLineTotal(line),
    })),
  );

  const addToCart = (line: CartLine, options?: { keepOpen?: boolean }) => {
    setCart((current) => {
      const existing = current.find((entry) => entry.key === line.key);
      if (existing) {
        return current.map((entry) =>
          entry.key === line.key ? { ...entry, qty: entry.qty + line.qty } : entry,
        );
      }
      return [...current, line];
    });
    if (!options?.keepOpen) {
      setActiveItem(null);
      if (itemSlug) navigate(`/${slug}`, { replace: true });
    }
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

  /** Rebuild a past cart against live availability and prices. */
  const orderAgain = () => {
    const items = data?.items ?? [];
    const restored: CartLine[] = [];
    for (const line of lastCart) {
      const item = items.find((entry) => entry.id === line.itemId);
      if (
        !item ||
        item.availability_badge === "out_of_stock" ||
        item.variants.length > 0
      ) {
        continue;
      }
      restored.push({
        key: `${item.id}|simple`,
        item,
        variant: null,
        modifiers: [],
        qty: Math.max(1, Math.floor(line.qty)),
        note: "",
      });
    }
    if (restored.length) setCart(restored);
    const skipped = lastCart.length - restored.length;
    setOrderAgainNote(
      skipped > 0
        ? `${skipped} item${skipped === 1 ? "" : "s"} no longer available - skipped.`
        : "",
    );
    setOrderAgainDismissed(true);
  };

  const shareShop = (name: string) => {
    // Native sheet on phones, clipboard (with a legacy fallback) elsewhere.
    // Canonical shop URL — never the current address, which may carry
    // item/query params that shouldn't travel with a shop share.
    void shareShopLink({
      title: name,
      text: `Check out ${name}`,
      url: `${window.location.origin}/${slug}`,
    });
  };

  const handleOrderSent = (result: OrderSentResult) => {
    // Server returns a relative tracking path; absolutize for display,
    // sharing and WhatsApp messages (relative links break off-origin).
    const trackingUrl = new URL(result.tracking_url, window.location.origin).href;
    const absoluteResult = { ...result, tracking_url: trackingUrl };
    setCart([]);
    setRequestOpen(false);
    setActiveItem(null);
    if (itemSlug) navigate(`/${slug}`, { replace: true });
    setConfirmation(absoluteResult);
    setLastOrder(trackingUrl);
    try {
      localStorage.setItem(LAST_ORDER_KEY, trackingUrl);
      const snapshot = cart
        .filter((line) => line.variant === null && line.modifiers.length === 0)
        .map((line) => ({ itemId: line.item.id, qty: line.qty }));
      localStorage.setItem(lastCartKey(slug), JSON.stringify(snapshot));
      setLastCart(snapshot);
    } catch {
      /* private mode: the link is still shown on the confirmation */
    }
  };

  // Checkout and the confirmation sheet are shared by the shop and the
  // full-screen item page (the item endpoint carries merchant + storefront).
  const orderOverlays =
    shopMerchant && shopStorefront ? (
      <>
        <RequestSheet
          open={requestOpen}
          onOpenChange={setRequestOpen}
          slug={slug}
          cart={cart}
          onCartChange={setCart}
          merchant={shopMerchant}
          defaultCity={cityFromLocationLabel(shopStorefront.location_label)}
          needAddress={shopStorefront.customer_address !== false}
          orderingOpen={orderingOpen}
          onSent={handleOrderSent}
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
                  shopStorefront.whatsapp_number,
                  buildCustomerMessage("cust_order_sent", "en", {
                    shop_name: shopMerchant.display_name,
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
                  The shop will accept shortly. Save this link to check status:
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
      </>
    ) : null;

  if (itemSlug) {
    if (!pageItem) {
      if (itemStore.isLoading || store.isLoading) return <ItemPageSkeleton />;
      return <ItemNotFound onBack={() => navigate(`/${slug}`, { replace: true })} />;
    }
    if (!shopMerchant || !shopStorefront) return <ItemPageSkeleton />;
    return (
      <div
        data-accent={shopStorefront.storefront_accent ?? "teal"}
        className="spatial-canvas min-h-dvh bg-sf-surface font-sans text-sf-on-surface"
      >
        <ItemSheet
          key={pageItem.id}
          item={pageItem}
          slug={slug}
          timezone={shopMerchant.timezone}
          shopName={shopMerchant.display_name}
          shopWhatsapp={shopStorefront.whatsapp_number}
          orderingOpen={orderingOpen}
          asPage
          related={relatedItems}
          categoryName={categoryName}
          cartCount={cartCount}
          onOpenCart={() => {
            if (cartCount > 0) setRequestOpen(true);
          }}
          onRelated={(next) => {
            setActiveItem(next);
            navigate(`/${slug}/i/${next.slug}`);
          }}
          onClose={() => {
            setActiveItem(null);
            navigate(`/${slug}`, { replace: true });
          }}
          onAdd={addToCart}
          onCheckout={() => setRequestOpen(true)}
        />
        {orderOverlays}
      </div>
    );
  }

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
            className="spatial-sf-key spatial-sf-filled mt-5 inline-flex h-11 items-center rounded-full px-6 text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-sf-primary/40"
          >
            Create your own shop page
          </a>
        </div>
      </div>
    );
  }

  const { merchant, storefront } = data;
  const isGrid = (storefront.storefront_layout ?? "list") === "grid";
  const awayActive = Boolean(storefront.away_until && new Date(storefront.away_until) > new Date());
  const closed = !storefront.is_live || awayActive;
  const hoursMap = hoursByDay(storefront.weekly_hours);
  const hoursToday = hoursMap[DAY_KEYS[new Date().getDay()]] ?? null;
  const addressMode = storefront.address_display ?? "locality";

  return (
    <div
      data-accent={storefront.storefront_accent ?? "teal"}
      className="spatial-canvas min-h-dvh bg-sf-surface pb-28 font-sans text-sf-on-surface"
    >
      <header className="spatial-topbar sticky top-0 z-30 pt-[env(safe-area-inset-top)]">
        <div className="mx-auto flex h-14 w-full max-w-2xl items-center justify-between gap-2 px-4 md:max-w-4xl md:px-6 lg:max-w-5xl">
          <button
            type="button"
            aria-label="Shop info and menu"
            onClick={() => setMenuOpen(true)}
            className="spatial-icon-key grid h-11 w-11 place-items-center rounded-full text-sf-on-surface"
          >
            <Menu className="h-5 w-5" />
          </button>
          <span className="hidden min-w-0 flex-1 truncate text-center font-display text-base font-semibold text-sf-on-surface md:block">
            {merchant.display_name}
          </span>
          <button
            type="button"
            aria-label={cartCount > 0 ? `Cart, ${cartCount} items` : "Cart"}
            onClick={() => {
              if (cartCount > 0) setRequestOpen(true);
            }}
            className="spatial-icon-key relative grid h-11 w-11 place-items-center rounded-full text-sf-on-surface"
          >
            <ShoppingCart className="h-5 w-5" />
            {cartCount > 0 ? (
              <span className="spatial-sf-key spatial-sf-filled absolute right-0 top-0 grid h-5 min-w-5 place-items-center rounded-full px-1 text-[11px] font-semibold">
                {cartCount}
              </span>
            ) : null}
          </button>
        </div>
      </header>

      <div className="mx-auto w-full max-w-2xl px-4 pt-1 md:max-w-4xl md:px-6 lg:max-w-5xl">
        <div className="flex items-center gap-3">
          {storefront.logo_url ? (
            <img
              src={storefront.logo_url}
              alt=""
              className="h-12 w-12 shrink-0 rounded-full object-cover"
            />
          ) : null}
          <div className="min-w-0">
            <p className="text-[13px] leading-none text-sf-on-surface-variant">Welcome to</p>
            <h1 className="mt-1 truncate font-display text-[30px] font-semibold leading-none tracking-[-0.02em] text-sf-on-surface md:text-4xl">
              {merchant.display_name}
            </h1>
          </div>
        </div>
        <p className="mt-2 line-clamp-2 text-[14px] leading-snug text-sf-on-surface-variant">
          {storefront.tagline || storefront.contact_name || "Your neighbourhood shop"}
        </p>

        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-sf-on-surface-variant">
          <span
            className={cn(
              "inline-flex items-center gap-1.5 font-semibold",
              closed ? "text-sf-error" : "text-sf-primary",
            )}
          >
            <StatusLight
              tone={closed ? "danger" : "positive"}
              label={closed ? "Shop closed" : "Taking orders"}
              pulse={closed}
              className="h-3.5 w-3.5"
            />
            {closed ? "Closed" : "Taking orders"}
          </span>
          {storefront.show_hours !== false && hoursToday ? (
            <span className="inline-flex items-center gap-1">
              <Clock className="h-3.5 w-3.5 shrink-0" /> Today {hoursToday}
            </span>
          ) : null}
          {addressMode === "full" && storefront.full_address ? (
            <span className="inline-flex min-w-0 items-center gap-1">
              <MapPin className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{storefront.full_address}</span>
            </span>
          ) : addressMode === "locality" && storefront.location_label ? (
            <span className="inline-flex min-w-0 items-center gap-1">
              <MapPin className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{storefront.location_label}</span>
            </span>
          ) : null}
        </div>

        {storefront.banner_url ? (
          <img
            src={storefront.banner_url}
            alt=""
            className="mt-3 h-36 w-full rounded-sf-lg object-cover md:h-56"
          />
        ) : null}

        {storefront.description ? (
          <p className="mt-3 text-[14px] leading-relaxed text-sf-on-surface-variant">
            {storefront.description}
          </p>
        ) : null}

        {storefront.pinned_notice || storefront.shop_notice ? (
          <p className="mt-3 flex items-start gap-2 rounded-sf-md bg-sf-secondary-container/80 px-3.5 py-2.5 text-[13px] font-medium text-sf-on-secondary-container">
            <Sparkles className="mt-0.5 h-4 w-4 shrink-0" />
            {storefront.pinned_notice || storefront.shop_notice}
          </p>
        ) : null}

        {storefront.links?.length ? (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {storefront.links.map((link) => (
              <a
                key={`${link.label}-${link.url}`}
                href={link.url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex min-h-11 items-center rounded-full bg-sf-surface-container-low px-3 text-[13px] font-medium text-sf-primary transition hover:bg-sf-surface-container"
              >
                {link.label}
              </a>
            ))}
          </div>
        ) : null}

        <div className="spatial-sf-field mt-3 flex h-11 items-center gap-3 rounded-full px-4 transition focus-within:ring-2 focus-within:ring-sf-primary/25">
          <Search className="h-4 w-4 shrink-0 text-sf-on-surface-variant" />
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
              className="spatial-icon-key grid h-9 w-9 shrink-0 place-items-center rounded-full text-sf-on-surface-variant"
            >
              <X className="h-4 w-4" />
            </button>
          ) : null}
        </div>
      </div>

      <main className="mx-auto w-full max-w-2xl pb-4 md:max-w-4xl lg:max-w-5xl">
        {highlightedItems.length ? (
          <section className="pt-6">
            <h2 className="spatial-title px-4 font-display text-lg font-semibold md:px-6">
              {highlighted.length ? highlightLabel : "Highlighted"}
            </h2>
            <div className="no-scrollbar mt-3 flex snap-x gap-3 overflow-x-auto px-4 pb-1 md:grid md:grid-cols-4 md:overflow-visible md:px-6 lg:grid-cols-5">
              {highlightedItems.map((item) => (
                <button
                  key={item.id}
                  onClick={() => setActiveItem(item)}
                  className="w-36 shrink-0 snap-start text-left md:w-auto"
                >
                  <span className="relative block aspect-square w-full overflow-hidden rounded-sf-lg bg-sf-surface-container-low">
                    {item.media[0] ? (
                      <img
                        src={item.media[0].url}
                        alt=""
                        loading="lazy"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <span className="grid h-full w-full place-items-center bg-sf-surface-container-high text-2xl font-semibold text-sf-on-surface-variant">
                        {item.name.slice(0, 1).toUpperCase()}
                      </span>
                    )}
                    <span className="absolute bottom-2 right-2 grid h-8 w-8 place-items-center rounded-full bg-sf-primary text-sf-on-primary shadow-sf-1">
                      <Plus className="h-4 w-4" />
                    </span>
                  </span>
                  <span className="mt-1.5 block truncate text-[13px] font-semibold">
                    {item.name}
                  </span>
                  <SfPrice
                    paise={displayPrice(item)}
                    pricingMode={item.pricing_mode}
                    className="block text-[12px] text-sf-on-surface-variant"
                  />
                </button>
              ))}
            </div>
          </section>
        ) : null}

        <section className="pt-6">
          <h2 className="spatial-title px-4 font-display text-lg font-semibold md:px-6">
            Shop by category
          </h2>
          <div className="no-scrollbar mt-3 flex gap-2 overflow-x-auto px-4 pb-1 md:flex-wrap md:overflow-visible md:px-6">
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
        </section>

        {closed && !awayActive ? (
          <p className="mx-4 mt-4 flex items-start gap-2 rounded-sf-md bg-sf-secondary-container px-3.5 py-2.5 text-[13px] font-medium text-sf-on-secondary-container md:mx-6">
            <Clock className="mt-0.5 h-4 w-4 shrink-0" />
            This shop is closed right now, so new orders are paused. You can still browse.
          </p>
        ) : null}
        {storefront.away_until ? (
          <p className="mx-4 mt-4 flex items-start gap-2 rounded-sf-md bg-sf-secondary-container px-3.5 py-2.5 text-[13px] font-medium text-sf-on-secondary-container md:mx-6">
            <Clock className="mt-0.5 h-4 w-4 shrink-0" /> Away until{" "}
            {formatDate(storefront.away_until)}
            {storefront.away_note ? ` · ${storefront.away_note}` : ""}
          </p>
        ) : null}

        <section className="px-4 pt-6 md:px-6">
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="spatial-title font-display text-lg font-semibold">
              {search.trim() || category !== "all" ? "Results" : "All products"}
            </h2>
            <span className="text-[12px] text-sf-outline">
              {items.length} item{items.length === 1 ? "" : "s"}
            </span>
          </div>

          {items.length === 0 ? (
            search.trim() || category !== "all" ? (
              <div className="mt-3 rounded-sf-lg bg-sf-surface-container-low py-12 text-center">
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
              <div className="mt-3 rounded-sf-lg bg-sf-surface-container-low py-12 text-center">
                <span className="mx-auto grid h-16 w-16 place-items-center rounded-sf-lg bg-sf-surface-container-high text-sf-on-surface-variant">
                  <Sparkles className="h-7 w-7" />
                </span>
                <p className="mt-4 font-display text-lg font-semibold">
                  The shelves are being stocked
                </p>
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
                    className="mt-4 inline-flex h-11 items-center gap-1.5 rounded-full bg-whatsapp-600 px-4 text-[13px] font-semibold text-white"
                  >
                    <MessageCircle className="h-4 w-4" /> Ask on WhatsApp
                  </a>
                ) : null}
              </div>
            )
          ) : (
            <ul className={cn("mt-3 grid gap-3", isGrid ? "grid-cols-2 md:grid-cols-3 lg:grid-cols-4" : "grid-cols-1 md:grid-cols-2")}>
              {items.map((item) => (
                <li key={item.id} className="min-w-0">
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
        </section>

        {lastOrder ? (
          <a
            href={lastOrder}
            className="mx-4 mt-6 inline-flex min-h-11 items-center gap-1.5 rounded-full bg-sf-surface-container-low px-4 py-2 text-[13px] font-medium text-sf-primary md:mx-6"
          >
            Track your last order <ArrowRight className="h-3.5 w-3.5" />
          </a>
        ) : null}

        {lastCart.length > 0 && !orderAgainDismissed && data ? (
          <div className="mx-4 mt-4 rounded-xl border border-sf-outline-variant bg-sf-surface-container-low px-3 py-1.5 md:mx-6">
            <div className="flex items-center gap-1">
              <button
                onClick={orderAgain}
                className="flex min-h-11 flex-1 items-center gap-1.5 text-left text-[13px] font-medium text-sf-primary"
              >
                <ArrowRight className="h-3.5 w-3.5" /> Order again
                <span className="font-normal text-sf-on-surface-variant">
                  · {lastCart.length} item{lastCart.length === 1 ? "" : "s"}
                </span>
              </button>
              <button
                aria-label="Dismiss order again"
                onClick={() => setOrderAgainDismissed(true)}
                className="grid h-11 w-11 place-items-center text-lg text-sf-on-surface-variant"
              >
                ×
              </button>
            </div>
            {orderAgainNote ? (
              <p className="pb-1 text-[12px] text-sf-on-surface-variant">{orderAgainNote}</p>
            ) : null}
          </div>
        ) : null}

        <div className="px-4 pt-8 md:px-6">
          <PlatformBrandingFooter surface="storefront" merchantSlug={merchant.slug} />
        </div>
      </main>

      {cartCount > 0 ? (
        <div className="fixed inset-x-0 bottom-0 z-30 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <button
            onClick={() => setRequestOpen(true)}
            className="spatial-sf-key spatial-sf-filled mx-auto flex h-16 w-full max-w-2xl items-center justify-between gap-3 rounded-full pl-5 pr-2 shadow-sf-3 outline-none focus-visible:ring-2 focus-visible:ring-sf-primary/40 md:max-w-4xl lg:max-w-5xl"
          >
            <span className="min-w-0 text-left">
              <span className="block text-[12px] font-medium opacity-90">
                {cartCount} item{cartCount === 1 ? "" : "s"}
              </span>
              <span className="block truncate text-[15px] font-semibold tabular-nums">
                {cartSummary.primary}
              </span>
            </span>
            <span className="flex h-12 shrink-0 items-center gap-1.5 rounded-full bg-sf-on-primary/15 px-5 text-[15px] font-semibold">
              View Cart
            </span>
          </button>
        </div>
      ) : null}

      <PublicSheet
        open={menuOpen}
        onOpenChange={setMenuOpen}
        title="Shop info"
        theme="storefront"
      >
        <div className="space-y-4 pb-2">
          <div className="flex items-center gap-3">
            {storefront.logo_url ? (
              <img
                src={storefront.logo_url}
                alt=""
                className="h-14 w-14 shrink-0 rounded-full object-cover"
              />
            ) : (
              <span className="grid h-14 w-14 shrink-0 place-items-center rounded-full bg-sf-primary text-base font-semibold text-sf-on-primary">
                {initials(merchant.display_name)}
              </span>
            )}
            <div className="min-w-0">
              <p className="truncate font-display text-lg font-semibold">
                {merchant.display_name}
              </p>
              <p className="line-clamp-2 text-[13px] text-sf-on-surface-variant">
                {storefront.tagline || "Your neighbourhood shop"}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <a
              href={waLink(
                storefront.whatsapp_number,
                buildCustomerMessage("cust_shop_inquiry", "en", {
                  shop_name: merchant.display_name,
                }),
              )}
              target="_blank"
              rel="noreferrer"
              className="flex h-11 items-center gap-1.5 rounded-full bg-whatsapp-600 px-4 text-[13px] font-semibold text-white"
            >
              <MessageCircle className="h-4 w-4" /> WhatsApp
            </a>
            {storefront.whatsapp_number ? (
              <a
                href={telLink(storefront.whatsapp_number)}
                className="flex h-11 items-center gap-1.5 rounded-full bg-sf-surface-container-low px-4 text-[13px] font-medium text-sf-on-surface-variant"
              >
                <Phone className="h-4 w-4" /> Call
              </a>
            ) : null}
            {storefront.maps_url ? (
              <a
                href={storefront.maps_url}
                target="_blank"
                rel="noreferrer"
                className="flex h-11 items-center gap-1.5 rounded-full bg-sf-surface-container-low px-4 text-[13px] font-medium text-sf-on-surface-variant"
              >
                <MapPin className="h-4 w-4" /> Directions
              </a>
            ) : null}
            <button
              type="button"
              onClick={() => shareShop(merchant.display_name)}
              className="flex h-11 items-center gap-1.5 rounded-full bg-sf-surface-container-low px-4 text-[13px] font-medium text-sf-on-surface-variant"
            >
              <Share2 className="h-4 w-4" /> {shopShared ? "Link copied" : "Share"}
            </button>
            {!alreadyInstalled ? (
              <button
                type="button"
                onClick={() => {
                  if (canInstall) void install();
                  else setInstallHelpOpen((open) => !open);
                }}
                className="flex h-11 items-center gap-1.5 rounded-full bg-sf-surface-container-low px-4 text-[13px] font-medium text-sf-on-surface-variant"
              >
                <Download className="h-4 w-4" /> Add app
              </button>
            ) : null}
          </div>
          {installHelpOpen && !canInstall ? (
            <div className="rounded-2xl bg-sf-surface-container-low p-3 text-[13px] text-sf-on-surface-variant">
              <p className="font-semibold text-sf-on-surface">
                {getInstallInstructions().title}
              </p>
              <ol className="mt-1 list-decimal space-y-0.5 pl-5">
                {getInstallInstructions().steps.map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ol>
              {getInstallInstructions().note ? (
                <p className="mt-1">{getInstallInstructions().note}</p>
              ) : null}
            </div>
          ) : null}

          {storefront.links?.length ? (
            <div>
              <p className="text-[13px] font-semibold">Find us</p>
              <div className="mt-1.5 flex flex-wrap gap-2">
                {storefront.links.map((link) => (
                  <a
                    key={`${link.label}-${link.url}`}
                    href={link.url}
                    target="_blank"
                    rel="noreferrer"
                    className="rounded-full bg-sf-surface-container-low px-3 py-1.5 text-[13px] font-medium text-sf-on-surface-variant"
                  >
                    {link.label}
                  </a>
                ))}
              </div>
            </div>
          ) : null}

          {storefront.show_hours !== false && Object.keys(hoursMap).length ? (
            <div>
              <p className="text-[13px] font-semibold">Opening hours</p>
              <ul className="mt-1 space-y-0.5 text-[13px] text-sf-on-surface-variant">
                {DAY_ROWS.map(([key, label]) => (
                  <li key={key} className="flex justify-between gap-3">
                    <span>{label}</span>
                    <span className="tabular-nums">{hoursMap[key] ?? "Closed"}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {addressMode !== "none" ? (
            <div className="text-[13px] text-sf-on-surface-variant">
              <p className="font-semibold text-sf-on-surface">Where we are</p>
              {addressMode === "full" && storefront.full_address ? (
                <p className="mt-1">{storefront.full_address}</p>
              ) : storefront.location_label ? (
                <p className="mt-1">{storefront.location_label}</p>
              ) : null}
              {storefront.service_area ? <p>Serves {storefront.service_area}</p> : null}
            </div>
          ) : null}

          {storefront.order_notes.length ? (
            <div>
              <p className="text-[13px] font-semibold">Good to know</p>
              <ul className="mt-1 space-y-1 text-[13px] text-sf-on-surface-variant">
                {storefront.order_notes.map((note) => (
                  <li key={note} className="flex gap-2">
                    <span className="text-sf-tertiary">•</span>
                    {note}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      </PublicSheet>

      <ItemSheet
        key={activeItem?.id ?? "none"}
        item={activeItem}
        slug={slug}
        timezone={merchant.timezone}
        shopName={merchant.display_name}
        shopWhatsapp={storefront.whatsapp_number}
        orderingOpen={orderingOpen}
        related={relatedItems}
        categoryName={categoryName}
        cartCount={cartCount}
        onOpenCart={() => {
          if (cartCount > 0) setRequestOpen(true);
        }}
        onRelated={(next) => setActiveItem(next)}
        onClose={() => setActiveItem(null)}
        onAdd={addToCart}
        onCheckout={() => setRequestOpen(true)}
      />

      {orderOverlays}
    </div>
  );
}

function ItemSheet({
  item,
  slug,
  timezone,
  shopName,
  shopWhatsapp,
  orderingOpen,
  asPage = false,
  related = [],
  categoryName = null,
  cartCount = 0,
  onOpenCart,
  onRelated,
  onClose,
  onAdd,
  onCheckout,
}: {
  item: StoreItem | null;
  slug: string;
  timezone: string;
  shopName: string;
  shopWhatsapp: string | null;
  orderingOpen: boolean;
  /** Full-screen item page (deep link) instead of a bottom sheet. */
  asPage?: boolean;
  related?: StoreItem[];
  categoryName?: string | null;
  cartCount?: number;
  onOpenCart?: () => void;
  onRelated?: (item: StoreItem) => void;
  onClose: () => void;
  onAdd: (line: CartLine, options?: { keepOpen?: boolean }) => void;
  /** Add the line, then take the customer straight to the request form. */
  onCheckout?: () => void;
}) {
  const [variantId, setVariantId] = useState<string | null>(() => {
    const active = item?.variants.filter((entry) => entry.is_active) ?? [];
    return active.length === 1 ? active[0].id : null;
  });
  const [modifierIds, setModifierIds] = useState<string[]>([]);
  const [activeMedia, setActiveMedia] = useState(0);
  const activeMediaRef = useRef(0);
  const galleryRef = useRef<HTMLDivElement>(null);
  const galleryFrame = useRef<number | null>(null);
  const thumbRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [qty, setQty] = useState(item?.min_order_qty || 1);
  const [note, setNote] = useState("");
  const [slot, setSlot] = useState<{ startsAt: string; endsAt: string; label: string } | null>(null);
  const [slotDay, setSlotDay] = useState<string | null>(null);
  const [calendarMonth, setCalendarMonth] = useState(() => new Date());
  const [preferredDate, setPreferredDate] = useState("");
  const [preferredWindow, setPreferredWindow] = useState<string>("anytime");
  // The button stays tappable so a missing choice can be pointed at, not just greyed out.
  const [showErrors, setShowErrors] = useState(false);
  const [added, setAdded] = useState(false);
  const { shared: itemShared, share: shareItemLink } = useShare();

  useEffect(
    () => () => {
      if (galleryFrame.current !== null) cancelAnimationFrame(galleryFrame.current);
    },
    [],
  );

  // A changed configuration starts a fresh "added" confirmation.
  useEffect(() => {
    setAdded(false);
  }, [variantId, modifierIds, qty, note, preferredDate, preferredWindow, slot?.startsAt]);

  useEffect(() => {
    activeMediaRef.current = activeMedia;
  }, [activeMedia]);

  const syncGalleryMedia = () => {
    galleryFrame.current = null;
    const node = galleryRef.current;
    if (!node || !node.clientWidth) return;
    const next = Math.round(node.scrollLeft / node.clientWidth);
    if (next !== activeMediaRef.current) {
      activeMediaRef.current = next;
      setActiveMedia(next);
      thumbRefs.current[next]?.scrollIntoView({
        block: "nearest",
        inline: "center",
        behavior: "smooth",
      });
    }
  };

  const handleGalleryScroll = () => {
    if (galleryFrame.current === null) {
      galleryFrame.current = requestAnimationFrame(syncGalleryMedia);
    }
  };

  const slotData = useAsync<
    Array<{ starts_at: string; ends_at: string; session_ends_at?: string }>
  >(
    async () => {
      const query = new URLSearchParams({ qty: String(qty), days: "60" });
      if (variantId) query.set("variant_id", variantId);
      if (modifierIds.length) query.set("modifier_ids", [...modifierIds].sort().join(","));
      const response = await fetch(
        `/api/v1/public/s/${slug}/items/${item!.slug}/slots?${query.toString()}`,
      );
      if (!response.ok) return [];
      const payload = (await response.json()) as {
        slots: Array<{ starts_at: string; ends_at: string; session_ends_at?: string }>;
      };
      return payload.slots;
    },
    [slug, item?.id, variantId, modifierIds.join(","), qty],
    { enabled: Boolean(item && item.timing_mode === "exact_slot") },
  );
  const needsDate = ["date_window"].includes(item?.timing_mode ?? "");
  const today = new Date();
  const todayIso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  const slotDays = groupSlotsByDay(slotData.data ?? []);
  const activeSlotDay = slotDays.find((entry) => entry.day === slotDay) ?? slotDays[0] ?? null;

  // Changing the variant, modifiers or quantity can make the picked slot stale.
  useEffect(() => {
    if (!slot || slotData.isLoading) return;
    const days = groupSlotsByDay(slotData.data ?? []);
    const stillAvailable = days.some((day) =>
      day.slots.some((entry) => entry.starts_at === slot.startsAt),
    );
    if (!stillAvailable) setSlot(null);
  }, [slot, slotData.data, slotData.isLoading]);

  const windowData = useAsync<{
    windows: Array<{ window: string; label: string; remaining: number | null }>;
  }>(
    async () => {
      const response = await fetch(
        `/api/v1/public/s/${slug}/items/${item!.slug}/window-availability?date=${preferredDate}`,
      );
      if (!response.ok) return { windows: [] };
      return (await response.json()) as {
        windows: Array<{ window: string; label: string; remaining: number | null }>;
      };
    },
    [slug, item?.id, preferredDate],
    { enabled: Boolean(item && needsDate && preferredDate) },
  );

  if (!item) return null;

  const activeVariants = item.variants.filter((entry) => entry.is_active);
  const variant = item.variants.find((entry) => entry.id === variantId) ?? null;
  const selectedModifiers = item.modifier_groups.flatMap((group) =>
    group.options.filter((option) => modifierIds.includes(option.id)),
  );
  const base = variant?.price_paise ?? item.base_price_paise ?? 0;
  const unitPrice = base + selectedModifiers.reduce((sum, option) => sum + option.price_delta_paise, 0);
  const total = unitPrice * qty;
  const needsSlot = item.timing_mode === "exact_slot";
  const isPlan = Boolean(item.recurring_interval);
  const singleSeat = item.max_qty_per_order === 1;
  const soldOut = item.availability_badge === "out_of_stock";
  const minQty = item.min_order_qty || 1;
  const stepQty = item.qty_step || 1;
  const maxQty = item.max_order_qty ?? null;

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
    item.pricing_mode !== "ask_price" &&
    (item.base_price_paise != null ||
      item.variants.some((entry) => entry.is_active && entry.price_paise != null));
  const fromPrice = hasPrice && activeVariants.length > 0 && !variantId ? displayPrice(item) : null;
  const shownPrice = fromPrice ?? unitPrice;
  const compareAt = variant?.compare_at_price_paise ?? item.compare_at_price_paise;
  const compareBase = hasPrice && compareAt != null && compareAt > shownPrice ? compareAt : null;
  const savings = compareBase != null ? compareBase - shownPrice : 0;
  const savingsPct =
    compareBase != null && compareBase > 0 ? Math.round((savings / compareBase) * 100) : 0;
  const blockReason = !orderingOpen
    ? "This shop is closed right now"
    : soldOut
      ? "Out of stock"
      : activeVariants.length > 0 && variantId === null
        ? "Choose an option to continue"
        : firstInvalidGroup
          ? `Choose ${firstInvalidGroup.name} to continue`
          : needsSlot && slot === null
            ? "Pick a time to continue"
            : needsDate && !preferredDate
              ? "Pick a date to continue"
              : null;

  const canAdd =
    orderingOpen &&
    !soldOut &&
    item.modifier_groups.every(groupValid) &&
    (activeVariants.length === 0 || variantId !== null) &&
    (!needsSlot || slot !== null) &&
    (!needsDate || Boolean(preferredDate));

  const scrollToIssue = () => {
    setShowErrors(true);
    let targetId: string | null = null;
    if (activeVariants.length > 0 && variantId === null) targetId = "sf-item-variants";
    else if (firstInvalidGroup) targetId = `sf-item-modifier-${firstInvalidGroup.id}`;
    else if (needsSlot && !slot) targetId = "sf-item-slot";
    else if (needsDate && !preferredDate) targetId = "sf-item-date";
    if (targetId) {
      document.getElementById(targetId)?.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  };

  const addLine = (options?: { keepOpen?: boolean }) =>
    onAdd(
      {
        key: [
          item.id,
          variantId ?? "",
          [...modifierIds].sort().join(","),
          slot?.startsAt ?? "",
          needsDate || isPlan ? `${preferredDate}|${preferredWindow}` : "",
        ].join("|"),
        item,
        variant,
        modifiers: selectedModifiers,
        qty,
        note,
        startsAt: slot?.startsAt ?? null,
        endsAt: slot?.endsAt ?? null,
        slotLabel: slot?.label,
        preferredDate: needsDate || isPlan ? preferredDate || null : null,
        preferredWindow: needsDate ? preferredWindow : null,
      },
      options,
    );

  const selectVariant = (entry: Variant) => {
    setVariantId(entry.id);
    const index = entry.media_id
      ? item.media.findIndex((media) => media.id === entry.media_id)
      : -1;
    if (index >= 0) {
      activeMediaRef.current = index;
      setActiveMedia(index);
      requestAnimationFrame(() => {
        const node = galleryRef.current;
        if (node) node.scrollTo({ left: index * node.clientWidth, behavior: "smooth" });
      });
    }
  };

  const shareCurrentItem = () => {
    void shareItemLink({
      title: `${item.name} · ${itemPriceLabel(item)}`,
      text: `Check out ${item.name} at ${shopName}`,
      url: `${window.location.origin}/${slug}/i/${item.slug}`,
    });
  };

  const detailRows: Array<{ label: string; value: string }> = [];
  if (categoryName) detailRows.push({ label: "Category", value: categoryName });
  const durationMins = variant?.duration_mins ?? item.duration_mins;
  if (durationMins) detailRows.push({ label: "Duration", value: `${durationMins} min` });
  if (item.unit_label) detailRows.push({ label: "Unit", value: item.unit_label });
  if (item.schedule_label) detailRows.push({ label: "Schedule", value: item.schedule_label });
  if (item.lead_time_mins) {
    detailRows.push({ label: "Book at least", value: `${item.lead_time_mins} min ahead` });
  }
  if (item.max_advance_days) {
    detailRows.push({ label: "Book up to", value: `${item.max_advance_days} days ahead` });
  }
  if (maxQty != null && maxQty > 1) {
    detailRows.push({ label: "Order limit", value: `Max ${maxQty} per order` });
  }

  const headerActions = (
    <>
      <button
        type="button"
        aria-label={itemShared ? "Link copied" : "Share this item"}
        title="Share"
        onClick={shareCurrentItem}
        className="spatial-icon-key grid h-11 w-11 shrink-0 place-items-center rounded-full text-sf-on-surface-variant outline-none focus-visible:ring-2 focus-visible:ring-sf-primary/40"
      >
        {itemShared ? <Check className="h-5 w-5" /> : <Share2 className="h-5 w-5" />}
      </button>
      {asPage ? (
        <button
          type="button"
          aria-label={cartCount > 0 ? `Cart, ${cartCount} items` : "Cart"}
          title="Cart"
          onClick={() => {
            if (cartCount > 0) onOpenCart?.();
          }}
          className="spatial-icon-key relative grid h-11 w-11 shrink-0 place-items-center rounded-full text-sf-on-surface-variant outline-none focus-visible:ring-2 focus-visible:ring-sf-primary/40"
        >
          <ShoppingCart className="h-5 w-5" />
          {cartCount > 0 ? (
            <span className="spatial-sf-key spatial-sf-filled absolute right-0 top-0 grid h-5 min-w-5 place-items-center rounded-full px-1 text-[11px] font-semibold">
              {cartCount}
            </span>
          ) : null}
        </button>
      ) : null}
    </>
  );

  return (
    <PublicSheet
      open
      theme="storefront"
      mode={asPage ? "page" : "sheet"}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={item.name}
      description={shopName}
      actions={headerActions}
      footer={
        <div className="space-y-2">
          {added ? (
            <p
              role="status"
              className="flex items-center justify-center gap-1.5 text-[13px] font-medium text-sf-primary"
            >
              <Check className="h-4 w-4" /> Added to cart
            </p>
          ) : blockReason ? (
            <p
              aria-live="polite"
              className="text-center text-[13px] text-sf-on-surface-variant"
            >
              {blockReason}
            </p>
          ) : null}
          <div className="flex items-baseline justify-between text-[15px] font-semibold">
            <span>Total</span>
            <span className="tabular-nums">
              {hasPrice ? formatPaise(total) : "Ask for price"}
            </span>
          </div>
          <div className="flex gap-2">
            <SfButton
              variant="outlined"
              className="flex-1 px-4"
              disabled={!orderingOpen || soldOut}
              onClick={() => {
                if (!canAdd) {
                  scrollToIssue();
                  return;
                }
                addLine({ keepOpen: asPage });
                if (asPage) setAdded(true);
              }}
            >
              Add to cart
            </SfButton>
            <SfButton
              className="flex-1 px-4"
              disabled={!orderingOpen || soldOut}
              onClick={() => {
                if (!canAdd) {
                  scrollToIssue();
                  return;
                }
                addLine({ keepOpen: false });
                onCheckout?.();
              }}
            >
              {isPlan ? "Request to Join" : "Place order"}
            </SfButton>
          </div>
          <p className="text-center text-[11px] text-sf-outline">
            The shop confirms every request · you pay after confirmation
          </p>
        </div>
      }
    >
      <div className="space-y-5 pb-2">
        {item.media.length ? (
          <div>
            <div className={cn("relative mb-3", asPage ? "-mx-4 -mt-4" : "-mx-5")}>
              <div
                ref={galleryRef}
                onScroll={handleGalleryScroll}
                className="no-scrollbar overscroll-contain flex snap-x snap-mandatory overflow-x-auto rounded-b-sf-xl bg-sf-surface-container-low"
              >
                {item.media.map((media, index) => (
                  <div key={media.id} className="w-full shrink-0 snap-center">
                    <img
                      src={media.url}
                      alt={media.alt_text || item.name}
                      loading={index === 0 ? "eager" : "lazy"}
                      fetchPriority={index === 0 ? "high" : "auto"}
                      decoding="async"
                      className="aspect-[4/3] max-h-[38dvh] w-full object-cover"
                    />
                  </div>
                ))}
              </div>
              {item.media.length > 1 ? (
                <span className="pointer-events-none absolute bottom-3 right-3 rounded-full bg-black/60 px-2 py-1 text-[11px] font-semibold tabular-nums text-white">
                  {activeMedia + 1} / {item.media.length}
                </span>
              ) : null}
            </div>
            {item.media.length > 1 ? (
              <div className="no-scrollbar mb-2 flex gap-2 overflow-x-auto">
                {item.media.map((media, index) => (
                  <button
                    key={media.id}
                    ref={(node) => {
                      thumbRefs.current[index] = node;
                    }}
                    type="button"
                    aria-label={`Photo ${index + 1}`}
                    title={`Photo ${index + 1}`}
                    aria-pressed={index === activeMedia}
                    onClick={() => {
                      activeMediaRef.current = index;
                      setActiveMedia(index);
                      const node = galleryRef.current;
                      node?.scrollTo({ left: index * node.clientWidth, behavior: "smooth" });
                    }}
                    className={cn(
                      "h-14 w-14 shrink-0 overflow-hidden rounded-sf-sm border-2 transition outline-none focus-visible:ring-2 focus-visible:ring-sf-primary/40",
                      index === activeMedia
                        ? "border-sf-primary"
                        : "border-transparent opacity-70 hover:opacity-100",
                    )}
                  >
                    <img
                      src={media.url}
                      alt=""
                      loading="lazy"
                      className="h-full w-full object-cover"
                    />
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        ) : (
          /* No photo yet: a branded tile instead of a blank gap. */
          <div className={cn("mb-3 grid aspect-[4/3] max-h-[30dvh] place-items-center overflow-hidden rounded-b-sf-xl bg-gradient-to-br from-sf-primary-container via-sf-surface-container-low to-sf-tertiary-container", asPage ? "-mx-4 -mt-4 w-[calc(100%+2rem)]" : "-mx-5 w-[calc(100%+2.5rem)]")}>
            <span className="font-display text-6xl font-semibold text-sf-on-primary-container/50">
              {item.name.slice(0, 1).toUpperCase()}
            </span>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <span className="spatial-title font-display text-[30px] font-semibold leading-none tabular-nums">
            {fromPrice != null
              ? `From ${formatPaise(fromPrice)}`
              : hasPrice
                ? formatPaise(unitPrice)
                : "Ask for price"}
            {isPlan && hasPrice ? (
              <span className="ml-1 text-[14px] font-normal text-sf-on-surface-variant">
                / {item.recurring_interval}
              </span>
            ) : null}
          </span>
          {compareBase != null ? (
            <span className="text-[14px] text-sf-outline line-through">
              {formatPaise(compareBase)}
            </span>
          ) : null}
          {compareBase != null ? (
            <span className="rounded-full bg-sf-tertiary-container px-2 py-0.5 text-[11px] font-semibold text-sf-on-tertiary-container">
              Save {formatPaise(savings)}
              {savingsPct > 0 ? ` · ${savingsPct}% off` : ""}
            </span>
          ) : null}
          <span
            className={cn(
              "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold",
              item.availability_badge === "available"
                ? "bg-sf-primary-container text-sf-on-primary-container"
                : item.availability_badge === "low_stock"
                  ? "bg-sf-tertiary-container text-sf-on-tertiary-container"
                  : "bg-sf-error-container text-sf-on-error-container",
            )}
          >
            <span className="h-1.5 w-1.5 rounded-full bg-current" />
            {item.availability_badge === "available"
              ? "Available"
              : item.availability_badge === "low_stock"
                ? "Low stock"
                : "Out of stock"}
          </span>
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
        {item.fulfillment_type === "digital" ||
        (item.recurring_interval) ? (
          <div className="flex flex-wrap gap-1.5 text-[11px] text-sf-on-surface-variant">
            {item.fulfillment_type === "digital" ? (
              <span className="rounded-full bg-sf-primary-container px-2.5 py-1 font-medium text-sf-on-primary-container">
                Delivered after payment
              </span>
            ) : null}
            {item.recurring_interval ? (
              <span className="rounded-full bg-sf-surface-container-high px-2.5 py-1 font-medium">
                {item.recurring_interval.replace(/_/g, " ")} billing
              </span>
            ) : null}
          </div>
        ) : null}
        {detailRows.length ? (
          <div>
            <p className="mb-2 text-[13px] font-medium text-sf-on-surface-variant">Details</p>
            <dl className="grid grid-cols-1 gap-x-4 gap-y-1.5 rounded-sf-md bg-sf-surface-container-low px-4 py-3 text-[13px] sm:grid-cols-2">
              {detailRows.map((row) => (
                <div key={row.label} className="flex items-baseline justify-between gap-3">
                  <dt className="shrink-0 text-sf-on-surface-variant">{row.label}</dt>
                  <dd className="min-w-0 text-right font-medium">{row.value}</dd>
                </div>
              ))}
            </dl>
          </div>
        ) : null}
        {(soldOut || !orderingOpen) && shopWhatsapp ? (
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
            <MessageCircle className="h-4 w-4" />{" "}
            {soldOut ? "Ask if available" : "Ask the shop"}
          </a>
        ) : null}
        {activeVariants.length ? (
          <div id="sf-item-variants">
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
              {activeVariants.map((entry) => {
                const soldOutVariant = entry.availability_badge === "out_of_stock";
                return (
                  <button
                    key={entry.id}
                    type="button"
                    disabled={soldOutVariant}
                    aria-pressed={variantId === entry.id}
                    onClick={() => selectVariant(entry)}
                    className={cn(
                      "min-h-11 rounded-full border px-4 text-[13px] font-medium transition outline-none focus-visible:ring-2 focus-visible:ring-sf-primary/40 disabled:cursor-not-allowed disabled:opacity-40",
                      variantId === entry.id
                        ? "spatial-sf-filled border-transparent shadow-sf-1"
                        : "border-sf-outline-variant/70 text-sf-on-surface-variant hover:bg-sf-surface-container-high",
                    )}
                  >
                    {variantId === entry.id ? (
                      <Check className="mr-1 inline h-3 w-3" />
                    ) : null}
                    {entry.label}
                    {entry.duration_mins ? ` · ${entry.duration_mins} min` : ""}
                    {entry.price_paise != null ? ` · ${formatPaise(entry.price_paise)}` : ""}
                    {entry.availability_badge === "low_stock" ? " · Low stock" : ""}
                    {soldOutVariant ? " · Sold out" : ""}
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}

        {item.modifier_groups.map((group) => (
          <div key={group.id} id={`sf-item-modifier-${group.id}`}>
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
                {group.is_required
                  ? group.selection_type === "single"
                    ? "Choose 1"
                    : `Up to ${group.max_select ?? "many"}`
                  : group.selection_type === "single"
                    ? "Optional · Choose 1"
                    : `Optional${group.max_select ? ` · up to ${group.max_select}` : ""}`}
              </span>
            </p>
            <div className="space-y-1.5">
              {group.options.map((option) => {
                const checked = modifierIds.includes(option.id);
                const soldOut = Boolean(
                  option.track_inventory && option.stock_qty != null && option.stock_qty <= 0,
                );
                return (
                  <label
                    key={option.id}
                    className={cn(
                      "flex min-h-12 items-center gap-3 rounded-sf-md px-4 text-[15px] transition focus-within:ring-2 focus-within:ring-sf-primary/40",
                      soldOut
                        ? "bg-sf-surface-container-low opacity-50"
                        : checked
                          ? "bg-sf-primary-container ring-1 ring-sf-primary"
                          : "bg-sf-surface-container-low hover:bg-sf-surface-container",
                    )}
                  >
                    <input
                      type={group.selection_type === "single" ? "radio" : "checkbox"}
                      name={group.id}
                      checked={checked}
                      disabled={soldOut}
                      onChange={() => toggleModifier(group, option.id)}
                      className="peer sr-only"
                    />
                    <span
                      aria-hidden
                      className={cn(
                        "grid h-5 w-5 shrink-0 place-items-center border-2 transition peer-focus-visible:ring-2 peer-focus-visible:ring-sf-primary peer-focus-visible:ring-offset-2",
                        group.selection_type === "single" ? "rounded-full" : "rounded-md",
                        checked
                          ? "border-sf-primary bg-sf-primary text-sf-on-primary"
                          : "border-sf-outline",
                      )}
                    >
                      {checked ? <Check className="h-3 w-3" /> : null}
                    </span>
                    <span className="flex-1">{option.label}</span>
                    {soldOut ? (
                      <span className="text-[13px] font-medium text-sf-on-surface-variant">
                        Sold out
                      </span>
                    ) : option.price_delta_paise ? (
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
          <div id="sf-item-slot">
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
            {slotData.isLoading ? (
              <div className="space-y-3" aria-label="Loading available times">
                <div className="h-11 w-full animate-pulse rounded-sf-md bg-sf-surface-container-high" />
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {[0, 1, 2].map((index) => (
                    <div
                      key={index}
                      className="h-11 animate-pulse rounded-sf-sm bg-sf-surface-container-high"
                    />
                  ))}
                </div>
              </div>
            ) : slotDays.length ? (
              <div className="space-y-3">
                <SlotCalendar
                  days={slotDays}
                  activeDay={activeSlotDay?.day ?? null}
                  month={calendarMonth}
                  onMonthChange={setCalendarMonth}
                  onPick={(day) => {
                    setSlotDay(day);
                    const entry = slotDays.find((row) => row.day === day);
                    if (
                      slot &&
                      !entry?.slots.some((row) => row.starts_at === slot.startsAt)
                    ) {
                      setSlot(null);
                    }
                  }}
                  theme="storefront"
                />
                {timeZoneLabel(timezone) ? (
                  <p className="-mt-1 text-[11px] text-sf-outline">
                    Times in {timeZoneLabel(timezone)}
                  </p>
                ) : null}
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {(activeSlotDay?.slots ?? []).map((entry) => {
                    const range = formatSlotRange(
                      entry.starts_at,
                      entry.session_ends_at ?? entry.ends_at,
                      timezone,
                    );
                    const active = slot?.startsAt === entry.starts_at;
                    return (
                      <button
                        key={entry.starts_at}
                        type="button"
                        aria-pressed={active}
                        onClick={() =>
                          setSlot({
                            startsAt: entry.starts_at,
                            endsAt: entry.ends_at,
                            label: `${activeSlotDay?.label ?? ""} · ${range}`,
                          })
                        }
                        className={cn(
                          "min-h-11 rounded-sf-sm px-1 text-[13px] font-medium transition outline-none focus-visible:ring-2 focus-visible:ring-sf-primary/40",
                          active
                            ? "bg-sf-primary text-sf-on-primary shadow-sf-1"
                            : "bg-sf-surface-container-low text-sf-on-surface-variant hover:bg-sf-surface-container-high",
                        )}
                      >
                        {range}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <p className="text-[13px] text-sf-outline">
                  {slotData.error
                    ? "Couldn't load available times. Check your connection and try again."
                    : "No open slots in the next days. Contact the shop."}
                </p>
                {slotData.error ? (
                  <SfButton
                    variant="outlined"
                    className="w-full"
                    onClick={() => void slotData.refetch()}
                  >
                    Try again
                  </SfButton>
                ) : null}
              </div>
            )}
          </div>
        ) : null}

        {needsDate ? (
          <div id="sf-item-date">
            <p
              className={cn(
                "mb-2 text-[13px] font-medium",
                showErrors && !preferredDate
                  ? "text-sf-error"
                  : "text-sf-on-surface-variant",
              )}
            >
              Pick a date
            </p>
            {item.schedule_label ? (
              <p className="-mt-1 mb-2 text-[11px] text-sf-outline">{item.schedule_label}</p>
            ) : null}
            <input
              type="date"
              value={preferredDate}
              min={todayIso}
              onChange={(event) => setPreferredDate(event.target.value)}
              className="spatial-sf-field h-11 w-full rounded-sf-sm px-3 text-[15px] text-sf-on-surface"
            />
            <div className="mt-2 flex flex-wrap gap-2">
              {WINDOW_OPTIONS.map((option) => {
                const availability = windowData.data?.windows.find(
                  (entry) => entry.window === option.value,
                );
                const soldOut = availability?.remaining === 0;
                return (
                  <button
                    key={option.value}
                    type="button"
                    disabled={soldOut}
                    aria-pressed={preferredWindow === option.value}
                    onClick={() => setPreferredWindow(option.value)}
                    className={cn(
                      "spatial-sf-chip min-h-10 rounded-full px-3 text-[13px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-sf-primary/40 disabled:opacity-40",
                      preferredWindow === option.value
                        ? "spatial-sf-filled border-transparent shadow-sf-1"
                        : "border-sf-outline-variant/70 text-sf-on-surface-variant hover:bg-sf-surface-container-high",
                    )}
                  >
                    {option.label}
                    {availability?.remaining != null && availability.remaining > 0
                      ? ` · ${availability.remaining} left`
                      : ""}
                  </button>
                );
              })}
            </div>
            {preferredDate && windowData.isLoading ? (
              <p className="mt-2 text-[13px] text-sf-outline">Checking availability…</p>
            ) : null}
            {preferredDate &&
            !windowData.isLoading &&
            windowData.data &&
            windowData.data.windows.length > 0 &&
            windowData.data.windows.every((entry) => entry.remaining === 0) ? (
              <p className="mt-2 text-[13px] text-sf-outline">
                That day is full. Try another date or contact the shop.
              </p>
            ) : null}
          </div>
        ) : null}

        {isPlan ? (
          <div>
            <p className="mb-2 text-[13px] font-medium text-sf-on-surface-variant">
              Start from
            </p>
            <input
              type="date"
              value={preferredDate}
              min={todayIso}
              onChange={(event) => setPreferredDate(event.target.value)}
              className="spatial-sf-field h-11 w-full rounded-sf-sm px-3 text-[15px] text-sf-on-surface"
            />
            <p className="mt-1 text-[11px] text-sf-outline">
              Optional - the shop confirms your first bill date.
            </p>
          </div>
        ) : null}

        {singleSeat ? null : (
          <div className="rounded-sf-md bg-sf-surface-container-low px-3 py-2">
          <div className="flex items-center justify-between">
            <span className="text-[15px] font-medium">Quantity</span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                aria-label="Less"
                disabled={qty <= minQty}
                onClick={() => setQty((value) => Math.max(minQty, value - stepQty))}
                className="grid h-11 w-11 place-items-center rounded-full bg-sf-secondary-container text-sf-on-secondary-container outline-none transition focus-visible:ring-2 focus-visible:ring-sf-primary/40 active:scale-95 disabled:opacity-40"
              >
                <Minus className="h-4 w-4" />
              </button>
              <span className="w-10 text-center text-[16px] font-semibold tabular-nums">{qty}</span>
              <button
                type="button"
                aria-label="More"
                onClick={() => setQty((value) => value + stepQty)}
                disabled={maxQty != null && qty >= maxQty}
                className="grid h-11 w-11 place-items-center rounded-full bg-sf-secondary-container text-sf-on-secondary-container outline-none transition focus-visible:ring-2 focus-visible:ring-sf-primary/40 active:scale-95 disabled:opacity-40"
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
          {minQty > 1 || maxQty != null ? (
            <p className="mt-1 text-[11px] text-sf-outline">
              {minQty > 1 ? `Minimum ${minQty}${item.unit_label ? ` ${item.unit_label}` : ""}` : ""}
              {minQty > 1 && maxQty != null ? " · " : ""}
              {maxQty != null ? `Max ${maxQty} per order` : ""}
            </p>
          ) : null}
        </div>
        )}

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
                  className="w-32 shrink-0 overflow-hidden rounded-sf-md bg-sf-surface-container-low text-left outline-none focus-visible:ring-2 focus-visible:ring-sf-primary/40 md:w-36"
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
                    {entry.availability_badge === "out_of_stock" ? (
                      <span className="block truncate text-[11px] text-sf-error">
                        Out of stock
                      </span>
                    ) : entry.availability_badge === "low_stock" ? (
                      <span className="block truncate text-[11px] text-sf-on-tertiary-container">
                        Low stock
                      </span>
                    ) : null}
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
  needAddress,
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
  needAddress: boolean;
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
      lineTotalPaise: line.item.pricing_mode === "ask_price" ? 0 : lineTotal(line),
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
          buyer_phone: canonicalPhone(phone),
          buyer_address: needAddress ? formatAddress(address) || null : null,
          customer_note: note || null,
          lines: cart.map((line) => ({
            item_id: line.item.id,
            variant_id: line.variant?.id ?? null,
            qty: line.qty,
            selected_modifier_option_ids: line.modifiers.map((option) => option.id),
            customer_note: line.note || null,
            timing_mode: line.item.timing_mode,
            preferred_date: line.preferredDate ?? null,
            preferred_window: line.preferredWindow ?? null,
            preferred_label: line.preferredDate
              ? [
                  line.preferredDate,
                  WINDOW_OPTIONS.find((option) => option.value === line.preferredWindow)
                    ?.label,
                ]
                  .filter(Boolean)
                  .join(" · ")
              : null,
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
          JSON.stringify({
            name: name.trim(),
            phone: canonicalPhone(phone),
            ...(needAddress ? { address } : {}),
          }),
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
              This shop is closed right now, so new orders are paused.
            </p>
          ) : null}
          <SfButton
            className="w-full"
            loading={busy}
            disabled={
              !orderingOpen ||
              !name.trim() ||
              nationalPhone(phone).length < 10 ||
              (needAddress &&
                (!address.address_line1.trim() ||
                  !address.city.trim() ||
                  !address.pincode.trim()))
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
                  ) : line.preferredDate ? (
                    <p className="text-[11px] text-sf-on-surface-variant">
                      {line.preferredDate}
                      {line.preferredWindow && line.preferredWindow !== "anytime"
                        ? ` · ${WINDOW_OPTIONS.find((option) => option.value === line.preferredWindow)?.label ?? line.preferredWindow}`
                        : ""}
                    </p>
                  ) : null}
                </div>
                <span className="shrink-0 text-[14px] font-semibold tabular-nums">
                  {line.item.pricing_mode === "ask_price"
                    ? "Ask"
                    : line.item.pricing_mode === "starts_from"
                      ? `From ${formatPaise(lineTotal(line))}`
                      : formatPaise(lineTotal(line))}
                </span>
              </div>
              <div className="mt-2 flex items-center gap-2">
                <button
                  aria-label={`One less ${line.item.name}`}
                  disabled={line.qty <= 1}
                  onClick={() => updateQty(line.key, -1)}
                  className="spatial-sf-key grid h-11 w-11 place-items-center rounded-full bg-sf-secondary-container text-sf-on-secondary-container outline-none focus-visible:ring-2 focus-visible:ring-sf-primary/40 disabled:opacity-40"
                >
                  <Minus className="h-3.5 w-3.5" />
                </button>
                <span className="w-7 text-center text-[13px] font-semibold tabular-nums">
                  {line.qty}
                </span>
                <button
                  aria-label={`One more ${line.item.name}`}
                  onClick={() => updateQty(line.key, 1)}
                  className="spatial-sf-key grid h-11 w-11 place-items-center rounded-full bg-sf-secondary-container text-sf-on-secondary-container outline-none focus-visible:ring-2 focus-visible:ring-sf-primary/40"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
                <button
                  aria-label={`Remove ${line.item.name}`}
                  onClick={() => removeLine(line.key)}
                  className="spatial-icon-key ml-auto grid h-11 w-11 place-items-center rounded-full text-sf-error"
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
          label="Phone number"
          type="tel"
          inputMode="tel"
          autoComplete="tel-national"
          prefix="+91"
          placeholder="Enter mobile number"
          value={nationalPhone(phone)}
          onChange={(event) => {
            const national = nationalPhone(event.target.value);
            setPhone(national.length >= 10 ? canonicalPhone(national) : national);
          }}
        />
        {needAddress ? (
          <AddressFields
            value={address}
            onChange={setAddress}
            compact
            required
            inputClassName="h-12 rounded-sf-md bg-sf-surface-container-low focus:ring-sf-primary/20"
          />
        ) : null}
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



function ItemPageSkeleton() {
  return (
    <div className="min-h-dvh bg-sf-surface pb-8">
      <div className="sticky top-0 z-30 flex items-center gap-1 border-b border-sf-outline-variant/60 bg-sf-surface px-4 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))]">
        <div className="h-11 w-11 shrink-0 animate-pulse rounded-full bg-sf-surface-container-high" />
        <div className="ml-2 h-5 w-40 max-w-[60%] animate-pulse rounded-full bg-sf-surface-container-high" />
      </div>
      <div className="mx-auto w-full max-w-2xl animate-pulse space-y-4 px-4 py-4 md:max-w-3xl">
        <div className="aspect-[4/3] max-h-[38dvh] w-full rounded-b-sf-xl bg-sf-surface-container-high" />
        <div className="h-8 w-1/2 rounded-full bg-sf-surface-container-high" />
        <div className="h-4 w-full rounded-full bg-sf-surface-container-high" />
        <div className="h-4 w-3/4 rounded-full bg-sf-surface-container-high" />
        <div className="h-24 rounded-sf-md bg-sf-surface-container-low" />
        <div className="h-12 w-full rounded-full bg-sf-surface-container-high" />
      </div>
    </div>
  );
}

function ItemNotFound({ onBack }: { onBack: () => void }) {
  return (
    <div className="grid min-h-dvh place-items-center bg-sf-surface px-6 text-center text-sf-on-surface">
      <div className="max-w-sm rounded-sf-xl bg-sf-surface-container-low p-8 shadow-sf-1">
        <span className="mx-auto grid h-16 w-16 place-items-center rounded-sf-lg bg-sf-surface-container-high text-sf-on-surface-variant">
          <Search className="h-7 w-7" />
        </span>
        <p className="mt-4 font-display text-2xl font-semibold">Item not found</p>
        <p className="mt-2 text-[15px] text-sf-on-surface-variant">
          This item may be sold out, hidden or the link is old.
        </p>
        <button
          type="button"
          onClick={onBack}
          className="spatial-sf-key spatial-sf-filled mt-5 inline-flex h-11 items-center rounded-full px-6 text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-sf-primary/40"
        >
          Back to shop
        </button>
      </div>
    </div>
  );
}

function StorefrontSkeleton() {
  return (
    <div className="min-h-dvh bg-sf-surface px-4 pt-[max(1rem,env(safe-area-inset-top))]">
      <div className="mx-auto max-w-2xl animate-pulse space-y-4 md:max-w-4xl lg:max-w-5xl">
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

