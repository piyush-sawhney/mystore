import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  AlignLeft,
  ArrowLeft,
  ArrowRight,
  CalendarClock,
  Camera,
  Check,
  ChevronDown,
  Copy,
  ExternalLink,
  ImagePlus,
  IndianRupee,
  Layers,
  Loader2,
  MessageCircle,
  Package,
  Palette,
  Pencil,
  Percent,
  Plus,
  Repeat,
  RotateCcw,
  Search,
  Share2,
  Star,
  Store,
  Tag,
  Trash2,
  Truck,
  Wallet,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";

import { api, errorMessage, uploadHeaders } from "../../api/client";
import { useAuth } from "../../auth/AuthProvider";
import { AdaptiveSheet } from "../../components/ui/AdaptiveSheet";
import { Button } from "../../components/ui/Button";
import { PageHeader } from "../../components/ui/PageHeader";
import { MoneyInput, Segmented, Select, TextArea, TextInput } from "../../components/ui/Field";
import { LoadMore } from "../../components/ui/LoadMore";
import { MoneyAmount } from "../../components/ui/MoneyAmount";
import { StatusBadge } from "../../components/ui/StatusBadge";
import { StatusSwitch, SwitchRow } from "../../components/ui/Switches";
import { UndoToast, type UndoToastState } from "../../components/ui/UndoToast";
import {
  VariantEditor,
  emptyVariantDraft,
  parseVariantAxes,
  variantCombinations,
  variantKey,
  type VariantDraft,
} from "../../components/ui/VariantEditor";
import { copy } from "../../lib/copy";
import { waShareLink } from "../../lib/customerLinks";
import { buildCustomerMessage } from "../../lib/templates";
import {
  PRESIGN_MAX_BYTES,
  compressImage,
  compressOgThumb,
} from "../../lib/imageCompress";
import { useCopy } from "../../lib/useCopy";
import { useShare } from "../../lib/useShare";
import { useStepSwipe } from "../../lib/useStepSwipe";
import {
  formatItemPriceLabel,
  formatPaise,
  formatRupeeInput,
  paiseToRupees,
  rupeesToPaise,
} from "../../lib/money";
import { cn } from "../../lib/utils";
import { setParam, useWorkspaceParams } from "../../lib/workspaceParams";
import {
  useGstEnabled,
  useItems,
  useMessageTemplateOverrides,
  useModifierGroups,
  useShopBranding,
  useShopCapabilities,
  useWorkspace,
  type ItemRow,
  type ModifierGroupListRow,
} from "./hooks";
import { AddonEditor, AddonsPanel } from "./AddonsPanel";
import { ShopView } from "./ShopView";
import { ACCENT_PRESETS, type AccentPreset } from "../storefront/shopUi";

const MAX_FEATURED_ITEMS = 3;

type ItemsFilter =
  | { kind: "all" }
  | { kind: "low" }
  | { kind: "archived" }
  | { kind: "category"; id: string };

function isLowStock(item: ItemRow) {
  return Boolean(
    item.track_inventory && (item.is_out_of_stock || (item.stock_qty ?? 0) <= 5),
  );
}

export function ItemsPage() {
  const { merchantId } = useWorkspace();
  const { membership } = useAuth();
  const templateOverrides = useMessageTemplateOverrides(merchantId);
  const { tagline } = useShopBranding(merchantId);
  const { params, update } = useWorkspaceParams();
  const addOpen = params.get("new") === "1";
  const setAddOpen = (open: boolean) =>
    update((next) => setParam(next, "new", open ? "1" : null));
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<ItemsFilter>({ kind: "all" });
  const [editItem, setEditItem] = useState<ItemRow | null>(null);
  const [shareOpen, setShareOpen] = useState(false);
  const [styleOpen, setStyleOpen] = useState(false);
  const look = useWorkspaceSettings(merchantId);
  const {
    products: productsEnabled,
    services: servicesEnabled,
    slots: slotsEnabled,
    plans: plansEnabled,
  } = useShopCapabilities(merchantId);
  const [picked, setPicked] = useState<string[]>([]);
  const [pickTag, setPickTag] = useState("");
  const [view, setView] = useState<"shop" | "manage" | "addons">("shop");
  // Search hits the server only for the manage list, so the shop view always
  // shows the full catalog.
  const { data, isLoading, hasNext, loadingMore, loadMore } = useItems(
    merchantId,
    true,
    view === "manage" ? search : "",
  );
  const [addCategoryId, setAddCategoryId] = useState<string | null>(null);
  const [busyItemId, setBusyItemId] = useState<string | null>(null);
  const [undo, setUndo] = useState<UndoToastState | null>(null);
  const [shareItem, setShareItem] = useState<ItemRow | null>(null);
  const { copied, copy: copyLink } = useCopy();
  const queryClient = useQueryClient();
  const openAdd = (categoryId?: string) => {
    setAddCategoryId(categoryId ?? null);
    setAddOpen(true);
  };
  const shopUrl = membership ? `${window.location.origin}/${membership.slug}` : "";

  const pickedItems = picked
    .map((id) => data?.items.find((item) => item.id === id))
    .filter((item): item is ItemRow => Boolean(item));
  const highlightUrl = useMemo(() => {
    if (!membership || pickedItems.length === 0) return "";
    const params = new URLSearchParams({
      hi: pickedItems.map((item) => item.slug).join(","),
    });
    if (pickTag) params.set("tag", pickTag);
    params.set("v", Date.now().toString(36).slice(-4));
    return `${window.location.origin}/${membership.slug}?${params.toString()}`;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [picked, pickTag, membership?.slug, data]);
  const shareMessage = highlightUrl
    ? buildCustomerMessage(
        "storefront_picks_share",
        "en",
        {
          shop_name: membership?.display_name ?? "my shop",
          shop_tagline: tagline ?? "",
          tag_label:
            { special: "Today's Special", new: "Just Added", picked: "Picked for You", offer: "Featured" }[
              pickTag
            ] ?? "Picked for you",
          items_summary: pickedItems
            .map((item) => {
              const price = formatItemPriceLabel(
                item.pricing_mode,
                item.base_price_paise ?? item.min_variant_price_paise ?? null,
              );
              return `• ${item.name} — *${price}*`;
            })
            .join("\n"),
          picks_url: highlightUrl,
        },
        templateOverrides,
      )
    : "";

  const categories = useQuery({
    queryKey: ["categories", merchantId],
    queryFn: async () => {
      const { data: rows, error } = await api.GET(
        "/api/v1/m/{merchant_id}/catalog/categories",
        { params: { path: { merchant_id: merchantId } } },
      );
      if (error) throw error;
      return rows as unknown as Array<{ id: string; name: string }>;
    },
  });

  const archiveItem = async (item: ItemRow) => {
    setBusyItemId(item.id);
    try {
      const { error } = await api.DELETE(
        "/api/v1/m/{merchant_id}/catalog/items/{item_id}",
        { params: { path: { merchant_id: merchantId, item_id: item.id } } },
      );
      if (error) throw error;
      await queryClient.invalidateQueries({ queryKey: ["items", merchantId] });
      setUndo({
        message: `Archived ${item.name}`,
        onUndo: () => void restoreItem(item),
      });
    } catch (err) {
      setUndo({ message: errorMessage(err) });
    } finally {
      setBusyItemId(null);
    }
  };

  const restoreItem = async (item: ItemRow) => {
    setBusyItemId(item.id);
    try {
      const { error } = await api.POST(
        "/api/v1/m/{merchant_id}/catalog/items/{item_id}/restore",
        { params: { path: { merchant_id: merchantId, item_id: item.id } } },
      );
      if (error) throw error;
      await queryClient.invalidateQueries({ queryKey: ["items", merchantId] });
    } catch (err) {
      setUndo({ message: errorMessage(err) });
    } finally {
      setBusyItemId(null);
    }
  };

  const needle = search.trim().toLowerCase();
  const allItems = data?.items ?? [];
  const featuredFull =
    allItems.filter((item) => item.is_featured && item.visibility !== "archived").length >=
    MAX_FEATURED_ITEMS;
  const activeItems = allItems.filter((item) => item.visibility !== "archived");
  const archivedCount = allItems.length - activeItems.length;
  const visibleItems = allItems.filter((item) => {
    if (filter.kind === "archived") {
      if (item.visibility !== "archived") return false;
    } else {
      if (item.visibility === "archived") return false;
      if (filter.kind === "low" && !isLowStock(item)) return false;
      if (filter.kind === "category" && item.category_id !== filter.id) return false;
    }
    return !needle || item.name.toLowerCase().includes(needle);
  });
  const filterIs = (candidate: ItemsFilter) =>
    filter.kind === candidate.kind &&
    (candidate.kind !== "category" ||
      (filter.kind === "category" && filter.id === candidate.id));
  const chipClass = (active: boolean, tone: "brand" | "attention" | "neutral" = "brand") =>
    active
      ? tone === "attention"
        ? "min-h-9 shrink-0 rounded-full bg-attention-50 px-3.5 text-[13px] font-medium text-attention-700 ring-1 ring-attention-200"
        : tone === "neutral"
          ? "min-h-9 shrink-0 rounded-full bg-surface-subtle px-3.5 text-[13px] font-medium text-ink-primary ring-1 ring-border-strong"
          : "spatial-chip min-h-11 shrink-0 rounded-full bg-brand-50 px-3.5 text-[13px] font-medium text-brand-700 ring-1 ring-brand-200"
      : "spatial-chip min-h-11 shrink-0 rounded-full border border-border-subtle bg-surface px-3.5 text-[13px] text-ink-secondary";

  return (
    <div
      data-accent={look.data?.storefront?.storefront_accent ?? "teal"}
      className="space-y-3"
    >
      <PageHeader
        title="Items"
        actions={
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              leading={<Palette className="h-4 w-4" />}
              onClick={() => setStyleOpen(true)}
            >
              Look
            </Button>
            <Button leading={<Plus className="h-4 w-4" />} onClick={() => openAdd()}>
              Add Item
            </Button>
          </div>
        }
      />

      <Segmented
        options={[
          { value: "shop", label: "Shop view" },
          { value: "manage", label: "Manage list" },
          { value: "addons", label: "Extras" },
        ]}
        value={view}
        onChange={setView}
      />

      {view === "shop" ? (
        <>
          <ShopView
            shopName={look.data?.merchant?.display_name ?? membership?.display_name ?? "My Shop"}
            items={allItems}
            categories={categories.data ?? []}
            look={look.data?.storefront ?? null}
            onAdd={openAdd}
            onEdit={setEditItem}
            onArchive={(item) => void archiveItem(item)}
            onRestore={(item) => void restoreItem(item)}
            onShare={setShareItem}
            busyItemId={busyItemId}
            loading={isLoading}
            canEditShop={look.data?.permissions?.includes("storefront.write") ?? false}
          />
          <LoadMore
            shown={allItems.length}
            total={data?.total ?? 0}
            hasNext={Boolean(hasNext)}
            loading={loadingMore}
            onLoadMore={loadMore}
          />
        </>
      ) : null}

      {view === "addons" ? <AddonsPanel /> : null}

      <div className={view === "manage" ? "space-y-3" : "hidden"}>
        {/* Pinned business page preview / share card */}
        <div className="rounded-2xl border border-brand-200 bg-brand-50 p-4">
          <p className="text-[13px] font-medium text-brand-700">My Business Page</p>
          <p className="mt-0.5 truncate text-[15px] font-semibold">{membership?.display_name}</p>
          <p className="truncate text-[13px] text-ink-secondary">{shopUrl}</p>
          <div className="mt-2 flex gap-2">
            <a
              href={shopUrl}
              target="_blank"
              rel="noreferrer"
              className="flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl bg-surface text-[13px] font-medium text-brand-700"
            >
              <ExternalLink className="h-4 w-4" /> Open
            </a>
            <a
              href={`https://wa.me/?text=${encodeURIComponent(`Order from ${membership?.display_name}: ${shopUrl}`)}`}
              target="_blank"
              rel="noreferrer"
              className="flex h-10 flex-1 items-center justify-center gap-1.5 rounded-xl bg-whatsapp-600 text-[13px] font-medium text-white"
            >
              <Share2 className="h-4 w-4" /> Share
            </a>
          </div>
          <button
            onClick={() => setShareOpen(true)}
            className="mt-2 flex h-10 w-full items-center justify-center gap-1.5 rounded-xl bg-surface text-[13px] font-medium text-brand-700"
          >
            <MessageCircle className="h-4 w-4" /> Share picks
          </button>
        </div>

        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
          <input
            type="search"
            aria-label="Search items"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search items"
            className="h-11 w-full appearance-none spatial-field rounded-xl border border-border-strong bg-surface pl-9 pr-3 text-[15px] outline-none"
          />
        </div>

        <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 pb-1">
          <button
            onClick={() => setFilter({ kind: "all" })}
            className={chipClass(filterIs({ kind: "all" }))}
          >
            All
          </button>
          <button
            onClick={() => setFilter({ kind: "low" })}
            className={chipClass(filterIs({ kind: "low" }), "attention")}
          >
            Low stock
          </button>
          <button
            onClick={() => setFilter({ kind: "archived" })}
            className={chipClass(filterIs({ kind: "archived" }), "neutral")}
          >
            Archived{archivedCount > 0 ? ` (${archivedCount})` : ""}
          </button>
          {(categories.data ?? []).map((entry) => (
            <button
              key={entry.id}
              onClick={() => setFilter({ kind: "category", id: entry.id })}
              className={chipClass(filterIs({ kind: "category", id: entry.id }))}
            >
              {entry.name}
            </button>
          ))}
        </div>

        {isLoading ? <p className="text-sm text-ink-muted">Loading…</p> : null}

        {!isLoading && allItems.length === 0 && !hasNext ? (
          <div className="spatial-card rounded-2xl p-6 text-center shadow-e3">
            <Package className="mx-auto mb-2 h-6 w-6 text-ink-muted" />
            <p className="text-base font-semibold">{copy.empty.items.title}</p>
            <p className="mt-1 text-[15px] text-ink-secondary">{copy.empty.items.body}</p>
            <Button className="mt-4" onClick={() => openAdd()}>
              {copy.empty.items.cta}
            </Button>
          </div>
        ) : null}

        {!isLoading && allItems.length > 0 && visibleItems.length === 0 && !hasNext ? (
          <div className="spatial-card rounded-2xl p-6 text-center shadow-e3">
            <p className="text-base font-semibold">
              {filter.kind === "archived"
                ? "No archived items"
                : filter.kind === "low"
                  ? "No low-stock items"
                  : copy.empty.search.title}
            </p>
            <p className="mt-1 text-[15px] text-ink-secondary">
              {filter.kind === "archived"
                ? "Items you archive stay here, with their stock, until you restore or delete them."
                : filter.kind === "low"
                  ? "Every stocked item is above its low-stock threshold."
                  : copy.empty.search.body}
            </p>
            <Button
              variant="secondary"
              className="mt-4"
              onClick={() => {
                setSearch("");
                setFilter({ kind: "all" });
              }}
            >
              {filter.kind === "all" ? copy.empty.search.cta : "Show all items"}
            </Button>
          </div>
        ) : null}

        <ul className="space-y-2">
          {visibleItems.map((item) => (
            <ItemCard
              key={item.id}
              item={item}
              onOpen={setEditItem}
              shopSlug={membership?.slug ?? ""}
              shopName={membership?.display_name ?? "my shop"}
              featuredFull={featuredFull}
            />
          ))}
        </ul>

        <LoadMore
          shown={allItems.length}
          total={data?.total ?? 0}
          hasNext={Boolean(hasNext)}
          loading={loadingMore}
          onLoadMore={loadMore}
        />

        {!isLoading && allItems.length > 0 && filter.kind !== "archived" ? (
          <button
            onClick={() => openAdd()}
            className="flex w-full items-center justify-center gap-2 rounded-2xl spatial-inset border border-dashed border-border-strong bg-surface/60 px-3 py-4 text-[15px] font-medium text-ink-secondary transition-colors hover:bg-surface-subtle"
          >
            <Plus className="h-5 w-5" /> Add item
          </button>
        ) : null}
      </div>

      <ItemSheet
        open={addOpen || editItem !== null}
        itemId={editItem?.id ?? null}
        productsEnabled={productsEnabled}
        servicesEnabled={servicesEnabled}
        slotsEnabled={slotsEnabled}
        plansEnabled={plansEnabled}
        defaultCategoryId={addCategoryId}
        featuredFull={featuredFull}
        onOpenChange={(open) => {
          if (open) return;
          setAddOpen(false);
          setEditItem(null);
          setAddCategoryId(null);
        }}
        categories={categories.data ?? []}
      />

      <AdaptiveSheet
        open={shareOpen}
        onOpenChange={(open) => {
          setShareOpen(open);
          if (!open) {
            setPicked([]);
            setPickTag("");
          }
        }}
        title="Share picks"
        description="Pick up to 3 items. Customers land on your shop with them highlighted."
        footer={
          <a
            href={highlightUrl ? waShareLink(shareMessage) : undefined}
            target="_blank"
            rel="noreferrer"
            aria-disabled={pickedItems.length === 0}
            className={cn(
              "flex h-12 w-full items-center justify-center gap-2 rounded-xl font-medium text-white",
              pickedItems.length ? "bg-whatsapp-600" : "pointer-events-none bg-whatsapp-600/50",
            )}
          >
            <MessageCircle className="h-4 w-4" /> Share on WhatsApp
          </a>
        }
      >
        <div className="space-y-3 pb-2">
          <div>
            <p className="mb-1 text-[13px] font-medium text-ink-secondary">Label</p>
            <div className="flex flex-wrap gap-1.5">
              {[
                { value: "", label: "None" },
                { value: "special", label: "Today's Special" },
                { value: "new", label: "Just Added" },
                { value: "picked", label: "Picked for You" },
                { value: "offer", label: "Featured" },
              ].map((entry) => (
                <button
                  key={entry.value}
                  onClick={() => setPickTag(entry.value)}
                  className={cn(
                    "min-h-9 rounded-full px-3 text-[13px] font-medium",
                    pickTag === entry.value
                      ? "bg-brand-50 text-brand-700 ring-1 ring-brand-200"
                      : "border border-border-subtle bg-surface text-ink-secondary",
                  )}
                >
                  {entry.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <p className="mb-1 text-[13px] font-medium text-ink-secondary">
              Items ({picked.length}/3)
            </p>
            <ul className="max-h-72 space-y-1.5 overflow-y-auto">
              {(data?.items ?? []).map((item) => {
                const active = picked.includes(item.id);
                return (
                  <li key={item.id}>
                    <button
                      disabled={!active && picked.length >= 3}
                      onClick={() =>
                        setPicked((current) =>
                          active
                            ? current.filter((id) => id !== item.id)
                            : [...current, item.id],
                        )
                      }
                      className={cn(
                        "flex w-full items-center gap-2 rounded-xl border p-2 text-left disabled:opacity-40",
                        active ? "border-brand-600 bg-brand-50" : "border-border-subtle",
                      )}
                    >
                      <span
                        className={cn(
                          "grid h-5 w-5 shrink-0 place-items-center rounded-full border",
                          active
                            ? "border-brand-600 bg-brand-600 text-ink-inverse"
                            : "border-border-strong",
                        )}
                      >
                        {active ? <Check className="h-3 w-3" /> : null}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-[15px]">{item.name}</span>
                      {item.base_price_paise != null ? (
                        <MoneyAmount paise={item.base_price_paise} size="sm" tone="muted" />
                      ) : null}
                    </button>
                  </li>
                );
              })}
            </ul>
            <LoadMore
              shown={data?.items.length ?? 0}
              total={data?.total ?? 0}
              hasNext={Boolean(hasNext)}
              loading={loadingMore}
              onLoadMore={loadMore}
            />
          </div>

          {highlightUrl ? (
            <p className="break-all spatial-inset rounded-xl p-2 text-xs text-ink-secondary">
              {highlightUrl}
            </p>
          ) : null}
        </div>
      </AdaptiveSheet>

      <PageStyleSheet
        open={styleOpen}
        onOpenChange={setStyleOpen}
        slug={membership?.slug ?? ""}
      />

      <AdaptiveSheet
        open={shareItem !== null}
        onOpenChange={(open) => {
          if (!open) setShareItem(null);
        }}
        title="Share item"
        description={shareItem ? `Send ${shareItem.name} to a customer.` : undefined}
      >
        {shareItem ? (
          <ShareItemBody
            item={shareItem}
            shopName={membership?.display_name ?? "my shop"}
            slug={membership?.slug ?? ""}
            copied={copied}
            onCopy={(url) => void copyLink(url)}
          />
        ) : null}
      </AdaptiveSheet>

      <UndoToast state={undo} onDismiss={() => setUndo(null)} />
    </div>
  );
}

function ShareItemBody({
  item,
  shopName,
  slug,
  copied,
  onCopy,
}: {
  item: ItemRow;
  shopName: string;
  slug: string;
  copied: boolean;
  onCopy: (url: string) => void;
}) {
  const { share: nativeShare } = useShare();
  const itemUrl = slug ? `${window.location.origin}/${slug}/i/${item.slug}` : "";
  return (
    <div className="space-y-3 pb-2">
      {item.visibility !== "public" ? (
        <p className="spatial-banner rounded-xl bg-attention-50 border-attention-200 px-3 py-2 text-[13px] text-attention-700">
          This item is {item.visibility === "archived" ? "archived" : "hidden"}. The link
          only works for customers once it is public.
        </p>
      ) : null}
      <p className="break-all spatial-inset rounded-xl p-3 text-[15px] text-ink-secondary">
        {itemUrl}
      </p>
      <a
        href={waShareLink(`Check out ${item.name} at ${shopName}: ${itemUrl}`)}
        target="_blank"
        rel="noreferrer"
        className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-whatsapp-600 font-medium text-white"
      >
        <MessageCircle className="h-4 w-4" /> Share on WhatsApp
      </a>
      {"share" in navigator ? (
        <Button
          variant="secondary"
          className="w-full"
          leading={<Share2 className="h-4 w-4" />}
          onClick={() =>
            void nativeShare({
              title: item.name,
              text: `Check out ${item.name} at ${shopName}`,
              url: itemUrl,
            })
          }
        >
          Share…
        </Button>
      ) : null}
      <Button
        variant="secondary"
        className="w-full"
        leading={copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
        onClick={() => onCopy(itemUrl)}
      >
        {copied ? "Copied!" : "Copy link"}
      </Button>
    </div>
  );
}

function ItemCard({
  item,
  onOpen,
  shopSlug,
  shopName,
  featuredFull,
}: {
  item: ItemRow;
  onOpen: (item: ItemRow) => void;
  shopSlug: string;
  shopName: string;
  featuredFull: boolean;
}) {
  const { merchantId } = useWorkspace();
  const queryClient = useQueryClient();
  const [pinning, setPinning] = useState(false);
  const [stockBusy, setStockBusy] = useState(false);
  const [priceEditing, setPriceEditing] = useState(false);
  const [priceDraft, setPriceDraft] = useState("");
  const [priceBusy, setPriceBusy] = useState(false);
  const itemUrl = shopSlug ? `${window.location.origin}/${shopSlug}/i/${item.slug}` : "";
  const variantStockOut = Boolean(item.variant_count) && (item.variant_in_stock ?? 0) <= 0;
  const stockOut =
    item.is_out_of_stock ||
    variantStockOut ||
    (item.track_inventory && (item.stock_qty ?? 0) <= 0);
  const oversold =
    !item.variant_count && item.track_inventory && (item.stock_qty ?? 0) < 0;

  const toggleStock = async () => {
    setStockBusy(true);
    try {
      const { error } = await api.PATCH(
        "/api/v1/m/{merchant_id}/catalog/items/{item_id}",
        {
          params: { path: { merchant_id: merchantId, item_id: item.id } },
          body: { is_out_of_stock: !item.is_out_of_stock },
        },
      );
      if (error) throw error;
      await queryClient.invalidateQueries({ queryKey: ["items", merchantId] });
    } catch {
      /* the badge simply stays where it was */
    } finally {
      setStockBusy(false);
    }
  };

  const toggleFeatured = async () => {
    setPinning(true);
    try {
      const { error } = await api.PATCH(
        "/api/v1/m/{merchant_id}/catalog/items/{item_id}",
        {
          params: { path: { merchant_id: merchantId, item_id: item.id } },
          body: { is_featured: !item.is_featured },
        },
      );
      if (error) throw error;
      await queryClient.invalidateQueries({ queryKey: ["items", merchantId] });
    } catch {
      /* the star simply stays where it was */
    } finally {
      setPinning(false);
    }
  };

  const startPriceEdit = () => {
    setPriceDraft(
      item.base_price_paise != null
        ? formatRupeeInput(paiseToRupees(item.base_price_paise))
        : "",
    );
    setPriceEditing(true);
  };

  const savePrice = async () => {
    const amount = priceDraft.trim();
    if (!amount) {
      setPriceEditing(false);
      return;
    }
    setPriceBusy(true);
    try {
      const { error } = await api.PATCH(
        "/api/v1/m/{merchant_id}/catalog/items/{item_id}",
        {
          params: { path: { merchant_id: merchantId, item_id: item.id } },
          body: { base_price_paise: rupeesToPaise(amount) },
        },
      );
      if (error) throw error;
      setPriceEditing(false);
      await queryClient.invalidateQueries({ queryKey: ["items", merchantId] });
    } catch {
      /* keep the editor open so the amount can be corrected */
    } finally {
      setPriceBusy(false);
    }
  };

  return (
    <li
      className={cn(
        "spatial-card rounded-2xl p-3 shadow-e3 transition-colors hover:border-border-strong",
        item.visibility === "archived" && "opacity-70",
      )}
    >
      <div className="flex items-center gap-1">
      <button
        onClick={() => onOpen(item)}
        className="flex min-w-0 flex-1 items-center gap-3 text-left"
      >
        {item.primary_media_url ? (
          <img
            src={item.primary_media_url}
            alt=""
            loading="lazy"
            decoding="async"
            className="h-12 w-12 shrink-0 rounded-xl object-cover"
          />
        ) : (
          <span className="grid h-12 w-12 shrink-0 place-items-center spatial-inset rounded-xl text-sm font-semibold text-ink-muted">
            {item.name.slice(0, 1).toUpperCase()}
          </span>
        )}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[15px] font-medium">{item.name}</span>
          <span className="mt-0.5 flex items-center gap-1.5">
            <span className="text-[13px] text-ink-secondary">
              {formatItemPriceLabel(
                item.pricing_mode,
                item.base_price_paise ?? item.min_variant_price_paise,
              )}
            </span>
            {item.visibility !== "public" ? (
              <StatusBadge status={item.visibility} tone="neutral" />
            ) : null}
          </span>
        </span>
      </button>
      {item.track_inventory ? (
        <button
          type="button"
          aria-pressed={!item.is_out_of_stock}
          aria-label={
            item.is_out_of_stock
              ? `Mark ${item.name} as in stock`
              : `Mark ${item.name} as out of stock`
          }
          disabled={stockBusy}
          onClick={() => void toggleStock()}
          title={oversold ? "Oversold - stock is below zero" : undefined}
          className={cn(
            "flex h-9 shrink-0 items-center gap-1 rounded-full px-2.5 text-[11px] font-semibold transition-colors disabled:opacity-50",
            stockOut ? "bg-danger-50 text-danger-700" : "bg-positive-50 text-positive-700",
          )}
        >
          <span
            className={cn(
              "h-1.5 w-1.5 rounded-full",
              stockOut ? "bg-danger-700" : "bg-positive-700",
            )}
          />
          {item.variant_count
            ? variantStockOut
              ? "Out"
              : `${item.variant_in_stock ?? 0}/${item.variant_count}`
            : oversold
              ? item.stock_qty
              : stockOut
                ? "Out"
                : (item.stock_qty ?? "In")}
        </button>
      ) : null}
      </div>
      <div className="mt-2 flex items-center gap-1.5 border-t border-border-subtle pt-2">
        {item.pricing_mode !== "ask_price" ? (
          <button
            type="button"
            aria-pressed={priceEditing}
            onClick={() => (priceEditing ? setPriceEditing(false) : startPriceEdit())}
            className="inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-[12px] font-medium text-ink-secondary transition-colors hover:bg-surface-subtle"
          >
            <Pencil className="h-3.5 w-3.5" /> Price
          </button>
        ) : null}
        {itemUrl && item.visibility === "public" ? (
          <a
            href={waShareLink(
              `Check out ${item.name} at ${shopName}: ${itemUrl}`,
            )}
            target="_blank"
            rel="noreferrer"
            className="inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-[12px] font-medium text-whatsapp-600 transition-colors hover:bg-whatsapp-50"
          >
            <MessageCircle className="h-3.5 w-3.5" /> Share
          </a>
        ) : null}
        {item.visibility !== "archived" ? (
          <button
            type="button"
            aria-pressed={item.is_featured}
            disabled={pinning || (featuredFull && !item.is_featured)}
            title={
              featuredFull && !item.is_featured
                ? "3 highlights max - unpin one first"
                : item.is_featured
                  ? "Unpin from Today's Special"
                  : "Pin to Today's Special"
            }
            onClick={() => void toggleFeatured()}
            className={cn(
              "inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-[12px] font-medium transition-colors hover:bg-surface-subtle disabled:opacity-40",
              item.is_featured ? "text-attention-700" : "text-ink-secondary",
            )}
          >
            <Star className={cn("h-3.5 w-3.5", item.is_featured && "fill-attention-200")} />
            {item.is_featured ? "Pinned" : "Pin"}
          </button>
        ) : null}
      </div>
      {priceEditing ? (
        <div className="mt-2 flex items-end gap-2 border-t border-border-subtle pt-2">
          <div className="min-w-0 flex-1">
            <MoneyInput
              label="Price"
              autoFocus
              formatIndian
              value={priceDraft}
              onChange={(event) => setPriceDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") void savePrice();
                if (event.key === "Escape") setPriceEditing(false);
              }}
            />
          </div>
          <Button variant="secondary" loading={priceBusy} onClick={() => void savePrice()}>
            Save
          </Button>
        </div>
      ) : null}
    </li>
  );
}

interface ItemDetail {
  id: string;
  name: string;
  description?: string | null;
  category_id?: string | null;
  visibility: string;
  base_price_paise?: number | null;
  pricing_mode?: string;
  is_featured?: boolean;
  compare_at_price_paise?: number | null;
  cost_price_paise?: number | null;
  track_inventory?: boolean;
  stock_qty?: number | null;
  low_stock_threshold?: number | null;
  is_out_of_stock?: boolean;
  show_when_out_of_stock?: boolean;
  tax_rate_bps?: number | null;
  hsn_sac_code?: string | null;
  is_tax_inclusive?: boolean;
  duration_mins?: number | null;
  buffer_mins?: number | null;
  max_qty_per_order?: number | null;
  quantity_mode?: string | null;
  timing_mode?: string | null;
  recurring_interval?: string | null;
  lead_time_mins?: number | null;
  max_advance_days?: number | null;
  daily_capacity_limit?: number | null;
  resource_id?: string | null;
  variant_options?: Array<{ name: string; values: string[] }>;
  media?: Array<{
    id: string;
    media_key: string;
    og_thumb_key?: string | null;
    url: string;
    sort_order?: number;
  }>;
  variants?: Array<{
    option1: string;
    option2?: string | null;
    option3?: string | null;
    label?: string | null;
    price_paise?: number | null;
    stock_qty?: number | null;
    cost_price_paise?: number | null;
  }>;
  modifier_groups?: Array<{ id: string; name: string }>;
}

const emptyItemForm = {
  name: "",
  price: "",
  pricing_mode: "fixed",
  is_featured: false,
  compare: "",
  category_id: "",
  visibility: "public",
  description: "",
  track_inventory: false,
  stock_qty: "",
  low_stock: "",
  out_of_stock: false,
  show_when_out_of_stock: true,
  cost_price: "",
  tax_rate: "",
  hsn: "",
  tax_inclusive: true,
  duration_mins: "",
  buffer: "",
  max_per_order: "",
  quantity_mode: "seats",
  timing_mode: "none",
  item_kind: "simple",
  needs_date: false,
  recurring_interval: "",
  lead_time: "",
  max_advance: "",
  daily_capacity: "",
  resource_id: "",
};

type FlowKind = "product" | "service";
type FlowBooking = "slot" | "plan" | "simple";

/** Autosaved create-flow draft (localStorage): survives closing the sheet. */
interface ItemCreateDraft {
  form: typeof emptyItemForm;
  flowKind: FlowKind | null;
  flowBooking: FlowBooking | null;
  flowStep: string;
  media: Array<{ key: string; thumbKey?: string; url: string }>;
  variants?: VariantDraft;
  modifierGroupIds?: string[];
  savedAt: number;
}

const itemDraftKey = (merchantId: string) => `mystore:item-draft:${merchantId}`;
const ITEM_DRAFT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

function readItemDraft(merchantId: string): ItemCreateDraft | null {
  try {
    const raw = localStorage.getItem(itemDraftKey(merchantId));
    if (!raw) return null;
    const draft = JSON.parse(raw) as ItemCreateDraft;
    if (!draft || typeof draft.savedAt !== "number") return null;
    if (Date.now() - draft.savedAt > ITEM_DRAFT_MAX_AGE_MS) return null;
    if (!draft.form || typeof draft.form !== "object") return null;
    return draft;
  } catch {
    return null;
  }
}

/** Create-flow branch auto-answers from the onboarding offers choice. */
function initialFlowKind(products: boolean, services: boolean): FlowKind | null {
  if (products && !services) return "product";
  if (services && !products) return "service";
  return null;
}

/**
 * Booking shape for a service. When any bookable shape is enabled the
 * merchant always chooses (including plain "Just enquire"); only when
 * neither slots nor plans exist is a service plain by construction.
 */
function initialFlowBooking(slots: boolean, plans: boolean): FlowBooking | null {
  if (slots || plans) return null;
  return "simple";
}

function flowItemKind(kind: FlowKind | null, booking: FlowBooking | null): string {
  if (kind === "service" && booking === "slot") return "slot";
  if (kind === "service" && booking === "plan") return "plan";
  return "simple";
}

/**
 * One sheet for both modes: `itemId` null creates, otherwise the full detail is
 * loaded and every field (GST, photos, variants, stock...) can be edited.
 * Create mode is a short Q&A flow; edit mode keeps the full form.
 */
function ItemSheet({
  open,
  itemId,
  productsEnabled,
  servicesEnabled,
  slotsEnabled,
  plansEnabled,
  defaultCategoryId,
  featuredFull,
  onOpenChange,
  categories,
}: {
  open: boolean;
  itemId: string | null;
  productsEnabled: boolean;
  servicesEnabled: boolean;
  slotsEnabled: boolean;
  plansEnabled: boolean;
  defaultCategoryId?: string | null;
  featuredFull: boolean;
  onOpenChange: (open: boolean) => void;
  categories: Array<{ id: string; name: string }>;
}) {
  const { merchantId } = useWorkspace();
  const { membership } = useAuth();
  const gstEnabled = useGstEnabled(merchantId);
  const { data: modifierGroups } = useModifierGroups(merchantId, open);
  const { data: schedulePools } = useQuery({
    queryKey: ["resources", merchantId],
    enabled: open && slotsEnabled,
    queryFn: async () => {
      const { data, error: apiError } = await api.GET("/api/v1/m/{merchant_id}/resources", {
        params: { path: { merchant_id: merchantId } },
      });
      if (apiError) throw apiError;
      return data as unknown as Array<{ id: string; name: string }>;
    },
  });
  const queryClient = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const editing = itemId !== null;

  const detailQuery = useQuery({
    queryKey: ["item", merchantId, itemId],
    enabled: open && Boolean(itemId),
    queryFn: async () => {
      const { data, error } = await api.GET(
        "/api/v1/m/{merchant_id}/catalog/items/{item_id}",
        { params: { path: { merchant_id: merchantId, item_id: itemId! } } },
      );
      if (error) throw error;
      return data as unknown as ItemDetail;
    },
  });
  const detail = detailQuery.data;
  const isArchived = detail?.visibility === "archived";

  const [form, setForm] = useState(emptyItemForm);
  const [media, setMedia] = useState<Array<{ key: string; thumbKey?: string; url: string }>>([]);
  const [mediaDirty, setMediaDirty] = useState(false);
  const [variants, setVariants] = useState<VariantDraft>(emptyVariantDraft);
  const [variantsDirty, setVariantsDirty] = useState(false);
  const [modifierGroupIds, setModifierGroupIds] = useState<string[]>([]);
  const [modifiersDirty, setModifiersDirty] = useState(false);
  const [addonEditing, setAddonEditing] = useState<ModifierGroupListRow | "new" | null>(null);
  const [attachOpen, setAttachOpen] = useState(false);
  const [attachSearch, setAttachSearch] = useState("");
  const [categoryFormOpen, setCategoryFormOpen] = useState(false);
  const [categoryName, setCategoryName] = useState("");
  const [creatingCategory, setCreatingCategory] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [pendingDelete, setPendingDelete] = useState(false);
  const [trackCost, setTrackCost] = useState(false);
  const [variantCosts, setVariantCosts] = useState<Record<string, string>>({});
  const [addonCosts, setAddonCosts] = useState<Record<string, string>>({});
  // Create-flow (Q&A) state; edit mode ignores all of it.
  const [flowKind, setFlowKind] = useState<FlowKind | null>(null);
  const [flowBooking, setFlowBooking] = useState<FlowBooking | null>(null);
  const [flowStep, setFlowStep] = useState<string>("name");
  const [flowCompareOpen, setFlowCompareOpen] = useState(false);
  // Edit-mode change tracking: snapshot of the loaded item, per-section dirty
  // detection, and a flash highlight when jumping from the chip rail.
  const [editSnapshot, setEditSnapshot] = useState<{
    form: typeof emptyItemForm;
    trackCost: boolean;
    variantCosts: Record<string, string>;
  } | null>(null);
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({ basics: true });
  const [draftRestored, setDraftRestored] = useState(false);
  const [confirmDiscardDraft, setConfirmDiscardDraft] = useState(false);
  const draftKey = itemDraftKey(merchantId);

  const MAX_PHOTOS = 4;

  useEffect(() => {
    if (!open) return;
    setError("");
    setPendingDelete(false);
    if (!editing) {
      const kind = initialFlowKind(productsEnabled, servicesEnabled);
      const booking = kind === "service" ? initialFlowBooking(slotsEnabled, plansEnabled) : null;
      // Autosave: resume an unfinished create-flow draft from this device.
      const draft = readItemDraft(merchantId);
      setDraftRestored(Boolean(draft));
      setConfirmDiscardDraft(false);
      setForm(
        draft
          ? {
              ...emptyItemForm,
              ...draft.form,
              category_id: defaultCategoryId ?? draft.form.category_id ?? "",
            }
          : {
              ...emptyItemForm,
              category_id: defaultCategoryId ?? "",
              item_kind: flowItemKind(kind, booking),
            },
      );
      setFlowKind(draft?.flowKind ?? kind);
      setFlowBooking(draft?.flowBooking ?? booking);
      setFlowCompareOpen(false);
      setFlowStep(
        draft?.flowStep ||
          (kind === null
            ? "type"
            : kind === "product"
              ? "delivery-date"
              : booking === null
                ? "booking"
                : booking === "slot"
                  ? "duration"
                  : booking === "plan"
                    ? "interval"
                    : "name"),
      );
      setMedia(
        (draft?.media ?? []).filter(
          (photo) => photo.key && photo.url && !photo.url.startsWith("blob:"),
        ),
      );
      setMediaDirty(false);
      setVariants(draft?.variants ?? emptyVariantDraft);
      setVariantsDirty(false);
      setModifierGroupIds(draft?.modifierGroupIds ?? []);
      setModifiersDirty(false);
      setCategoryFormOpen(false);
      setCategoryName("");
      setTrackCost(false);
      setVariantCosts({});
      setAddonCosts({});
      return;
    }
    if (!detail) return;
    const nextForm = {
      name: detail.name,
      price:
        detail.base_price_paise != null
          ? formatRupeeInput(paiseToRupees(detail.base_price_paise))
          : "",
      pricing_mode: detail.pricing_mode ?? "fixed",
      is_featured: Boolean(detail.is_featured),
      compare:
        detail.compare_at_price_paise != null
          ? formatRupeeInput(paiseToRupees(detail.compare_at_price_paise))
          : "",
      category_id: detail.category_id ?? "",
      visibility: detail.visibility,
      description: detail.description ?? "",
      track_inventory: Boolean(detail.track_inventory),
      stock_qty: detail.stock_qty != null ? String(detail.stock_qty) : "",
      low_stock:
        detail.low_stock_threshold != null ? String(detail.low_stock_threshold) : "",
      out_of_stock: Boolean(detail.is_out_of_stock),
      show_when_out_of_stock: detail.show_when_out_of_stock !== false,
      cost_price:
        detail.cost_price_paise != null
          ? formatRupeeInput(paiseToRupees(detail.cost_price_paise))
          : "",
      tax_rate: detail.tax_rate_bps ? String(detail.tax_rate_bps / 100) : "",
      hsn: detail.hsn_sac_code ?? "",
      tax_inclusive: detail.is_tax_inclusive !== false,
      duration_mins: detail.duration_mins != null ? String(detail.duration_mins) : "",
      buffer: detail.buffer_mins != null ? String(detail.buffer_mins) : "",
      max_per_order:
        detail.max_qty_per_order != null ? String(detail.max_qty_per_order) : "",
      quantity_mode: detail.quantity_mode ?? "seats",
      timing_mode:
        detail.timing_mode ?? (detail.duration_mins != null ? "exact_slot" : "none"),
      item_kind: detail.recurring_interval
        ? "plan"
        : detail.timing_mode === "exact_slot"
          ? "slot"
          : "simple",
      needs_date: detail.timing_mode === "date_window",
      recurring_interval: detail.recurring_interval ?? "",
      lead_time: detail.lead_time_mins != null ? String(detail.lead_time_mins) : "",
      max_advance: detail.max_advance_days != null ? String(detail.max_advance_days) : "",
      daily_capacity:
        detail.daily_capacity_limit != null ? String(detail.daily_capacity_limit) : "",
      resource_id: detail.resource_id ?? "",
    };
    setForm(nextForm);
    setMedia(
      (detail.media ?? []).map((photo) => ({
        key: photo.media_key,
        thumbKey: photo.og_thumb_key ?? undefined,
        url: photo.url,
      })),
    );
    setMediaDirty(false);
    const rows: Record<string, { label: string; price: string; stock: string }> = {};
    for (const variant of detail.variants ?? []) {
      // Labels that are just the raw option values are the old auto format;
      // treat them as empty so the axis-aware label takes over on save.
      const raw = [variant.option1, variant.option2 ?? null, variant.option3 ?? null]
        .filter(Boolean)
        .join(" / ");
      rows[variantKey([variant.option1, variant.option2 ?? null, variant.option3 ?? null])] = {
        label: variant.label && variant.label !== raw ? variant.label : "",
        price:
          variant.price_paise != null
            ? formatRupeeInput(paiseToRupees(variant.price_paise))
            : "",
        stock: variant.stock_qty != null ? String(variant.stock_qty) : "",
      };
    }
    setVariants({
      axes: (detail.variant_options ?? []).map((axis) => ({
        name: axis.name,
        values: axis.values,
      })),
      rows,
    });
    setVariantsDirty(false);
    setModifierGroupIds((detail.modifier_groups ?? []).map((group) => group.id));
    setModifiersDirty(false);
    const seededVariantCosts: Record<string, string> = {};
    for (const variant of detail.variants ?? []) {
      if (variant.cost_price_paise == null) continue;
      seededVariantCosts[
        variantKey([variant.option1, variant.option2 ?? null, variant.option3 ?? null])
      ] = formatRupeeInput(paiseToRupees(variant.cost_price_paise));
    }
    setVariantCosts(seededVariantCosts);
    const initialTrackCost =
      detail.cost_price_paise != null ||
      Object.keys(seededVariantCosts).length > 0;
    setTrackCost(initialTrackCost);
    setEditSnapshot({ form: nextForm, trackCost: initialTrackCost, variantCosts: seededVariantCosts });
    setOpenSections({ basics: true });
    // Re-seed when the sheet opens or the fetched detail arrives, never on a
    // background refetch of the same item.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, itemId, detail?.id]);

  // Autosave the create flow (debounced) so closing or reloading the sheet
  // mid-entry resumes where the merchant left off. Cleared on save, on
  // discard, and whenever the form returns to pristine (see discardDraft).
  useEffect(() => {
    if (!open || editing) return;
    const timer = window.setTimeout(() => {
      try {
        const pristine =
          !form.name.trim() &&
          !form.price &&
          !form.description.trim() &&
          media.length === 0;
        if (pristine) {
          localStorage.removeItem(draftKey);
          return;
        }
        const draft: ItemCreateDraft = {
          form,
          flowKind,
          flowBooking,
          flowStep,
          media: media.filter((photo) => !photo.url.startsWith("blob:")),
          variants,
          modifierGroupIds,
          savedAt: Date.now(),
        };
        localStorage.setItem(draftKey, JSON.stringify(draft));
      } catch {
        /* storage full/unavailable: autosave is best-effort */
      }
    }, 400);
    return () => window.clearTimeout(timer);
  }, [open, editing, form, flowKind, flowBooking, flowStep, media, variants, modifierGroupIds, draftKey]);

  /** Start over: drop the autosaved draft and reset the create flow. */
  const discardDraft = () => {
    try {
      localStorage.removeItem(draftKey);
    } catch {
      /* best-effort */
    }
    setConfirmDiscardDraft(false);
    setDraftRestored(false);
    setError("");
    const kind = initialFlowKind(productsEnabled, servicesEnabled);
    const booking =
      kind === "service" ? initialFlowBooking(slotsEnabled, plansEnabled) : null;
    setForm({
      ...emptyItemForm,
      category_id: defaultCategoryId ?? "",
      item_kind: flowItemKind(kind, booking),
    });
    setFlowKind(kind);
    setFlowBooking(booking);
    setFlowStep(
      kind === null
        ? "type"
        : kind === "product"
          ? "delivery-date"
          : booking === null
            ? "booking"
            : "name",
    );
    setMedia([]);
    setMediaDirty(false);
    setVariants(emptyVariantDraft);
    setVariantsDirty(false);
    setModifierGroupIds([]);
    setModifiersDirty(false);
  };

  useEffect(() => {
    if (!open || !modifierGroups) return;
    setAddonCosts((current) => {
      const next = { ...current };
      for (const group of modifierGroups) {
        for (const option of group.options) {
          if (option.id in next) continue;
          next[option.id] =
            option.cost_price_paise != null ? paiseToRupees(option.cost_price_paise) : "";
        }
      }
      return next;
    });
  }, [open, modifierGroups]);

  const update = (key: keyof typeof form, value: string | boolean) =>
    setForm((current) => ({ ...current, [key]: value }));

  const combinations = variantCombinations(parseVariantAxes(variants.axes));
  const variantCount = combinations.length;
  const pricePaise = form.price ? rupeesToPaise(form.price) : 0;
  const variantPrices = combinations
    .map((options) => variants.rows[variantKey(options)]?.price)
    .filter((value): value is string => Boolean(value))
    .map((value) => rupeesToPaise(value));
  const previewPricePaise = variantPrices.length
    ? Math.min(...variantPrices)
    : pricePaise;
  const comparePaise = form.compare ? rupeesToPaise(form.compare) : 0;
  const showCompare =
    form.pricing_mode !== "ask_price" &&
    previewPricePaise > 0 &&
    comparePaise > previewPricePaise;
  const gstRateBps = form.tax_rate ? Math.round(Number(form.tax_rate) * 100) : 0;
  const gstPreview =
    pricePaise > 0 && gstRateBps > 0
      ? form.tax_inclusive
        ? Math.round((pricePaise * gstRateBps) / (10000 + gstRateBps))
        : Math.round((pricePaise * gstRateBps) / 10000)
      : 0;
  const costPaise = form.cost_price ? rupeesToPaise(form.cost_price) : 0;
  const marginPaise = pricePaise - costPaise;

  const pickPhotos = async (files: File[]) => {
    setUploading(true);
    setError("");
    try {
      for (const file of files.slice(0, MAX_PHOTOS - media.length)) {
        const { blob } = await compressImage(file);
        const ogThumb = await compressOgThumb(file);
        if (blob.size > PRESIGN_MAX_BYTES || ogThumb.size > PRESIGN_MAX_BYTES) {
          throw new Error("This photo is too large. Please choose another photo.");
        }
        const [{ data: presign, error: presignError }, { data: thumbPresign }] =
          await Promise.all([
            api.POST("/api/v1/m/{merchant_id}/catalog/presign", {
              params: { path: { merchant_id: merchantId } },
              body: {
                content_type: blob.type === "image/jpeg" ? "image/jpeg" : "image/webp",
                content_length: blob.size,
              },
            }),
            api.POST("/api/v1/m/{merchant_id}/catalog/presign", {
              params: { path: { merchant_id: merchantId } },
              body: { content_type: "image/jpeg", content_length: ogThumb.size },
            }),
          ]);
        if (presignError || !presign) throw presignError ?? new Error("Upload unavailable");
        const target = presign as unknown as {
          upload_url: string;
          media_key: string;
          public_url: string;
          headers: Record<string, string>;
        };
        const put = await fetch(target.upload_url, {
          method: "PUT",
          headers: uploadHeaders(target.upload_url, target.headers),
          body: blob,
        });
        if (!put.ok) throw new Error("Photo upload failed. Try again.");

        // The 600x600 JPEG is best-effort: a failed thumb never blocks the photo.
        let thumbKey: string | undefined;
        if (thumbPresign) {
          const thumbTarget = thumbPresign as unknown as {
            upload_url: string;
            media_key: string;
            headers: Record<string, string>;
          };
          const thumbPut = await fetch(thumbTarget.upload_url, {
            method: "PUT",
            headers: uploadHeaders(thumbTarget.upload_url, thumbTarget.headers),
            body: ogThumb,
          });
          if (thumbPut.ok) thumbKey = thumbTarget.media_key;
        }

        setMedia((current) =>
          [...current, { key: target.media_key, thumbKey, url: target.public_url }].slice(
            0,
            MAX_PHOTOS,
          ),
        );
        setMediaDirty(true);
      }
    } catch (err) {
      const text = errorMessage(err);
      setError(
        text.includes("content_length") || text.includes("204800")
          ? "This photo is too large. Please choose another photo."
          : text,
      );
    } finally {
      setUploading(false);
    }
  };

  const handlePhotoSelection = (input: HTMLInputElement) => {
    const files = Array.from(input.files ?? []);
    if (files.length) void pickPhotos(files);
    input.value = "";
  };

  const createCategory = async () => {
    const name = categoryName.trim();
    if (!name) return;
    setCreatingCategory(true);
    setError("");
    try {
      const { data, error: apiError } = await api.POST(
        "/api/v1/m/{merchant_id}/catalog/categories",
        { params: { path: { merchant_id: merchantId } }, body: { name, sort_order: 0, is_active: true } },
      );
      if (apiError || !data) throw apiError ?? new Error("Could not create category");
      update("category_id", (data as unknown as { id: string }).id);
      setCategoryName("");
      setCategoryFormOpen(false);
      await queryClient.invalidateQueries({ queryKey: ["categories", merchantId] });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setCreatingCategory(false);
    }
  };

  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      const axes = parseVariantAxes(variants.axes);
      const combinations = variantCombinations(axes);
      const payload: Record<string, unknown> = {
        name: form.name.trim(),
        pricing_mode: form.pricing_mode,
        base_price_paise:
          form.pricing_mode === "ask_price"
            ? null
            : form.price
              ? rupeesToPaise(form.price)
              : null,
        compare_at_price_paise: form.compare ? rupeesToPaise(form.compare) : null,
        category_id: form.category_id || null,
        visibility: form.visibility,
        is_featured: form.is_featured,
        description: form.description.trim() || null,
        track_inventory: form.track_inventory,
        stock_qty:
          form.track_inventory && combinations.length === 0 && form.stock_qty
            ? Number(form.stock_qty)
            : undefined,
        low_stock_threshold: form.low_stock ? Number(form.low_stock) : null,
        is_out_of_stock: form.out_of_stock,
        show_when_out_of_stock: form.show_when_out_of_stock,
        timing_mode:
          form.item_kind === "slot"
            ? "exact_slot"
            : form.item_kind === "simple"
              ? form.needs_date
                ? "date_window"
                : "none"
              : form.timing_mode === "exact_slot"
                ? "exact_slot"
                : "none",
        billing_cadence: form.item_kind === "plan" ? "recurring" : "one_time",
        recurring_interval:
          form.item_kind === "plan" ? form.recurring_interval || "monthly" : null,
        duration_mins:
          (form.item_kind === "slot" || form.timing_mode === "exact_slot") &&
          form.duration_mins
            ? Number(form.duration_mins)
            : null,
        buffer_mins: form.item_kind === "slot" ? Number(form.buffer || 0) : undefined,
        max_qty_per_order:
          form.item_kind === "slot"
            ? form.max_per_order
              ? Number(form.max_per_order)
              : null
            : undefined,
        quantity_mode:
          form.item_kind === "slot"
            ? (form.quantity_mode as "seats" | "consecutive_duration")
            : undefined,
      };
      if (slotsEnabled) {
        payload.lead_time_mins = form.lead_time ? Number(form.lead_time) : null;
        payload.max_advance_days = form.max_advance ? Number(form.max_advance) : null;
        payload.daily_capacity_limit = form.daily_capacity
          ? Number(form.daily_capacity)
          : null;
        if (form.resource_id) payload.resource_id = form.resource_id;
      }
      if (gstEnabled) {
        payload.tax_rate_bps = form.tax_rate ? Math.round(Number(form.tax_rate) * 100) : null;
        payload.hsn_sac_code = form.hsn.trim() || null;
        payload.is_tax_inclusive = form.tax_inclusive;
      }
      if (membership?.role !== "staff") {
        payload.cost_price_paise = form.cost_price ? rupeesToPaise(form.cost_price) : null;
      }
      if (!editing) {
        Object.assign(payload, {
          sort_order: 0,
          fulfillment_type: flowKind === "service" ? "service" : "physical",
          min_order_qty: 1,
          qty_step: 1,
          buffer_mins: 0,
          max_bookings_per_slot: 1,
        });
      }
      // Nested collections: omitted = untouched, [] = clear, list = replace.
      if (!editing || mediaDirty) {
        payload.media = media.map((photo, index) => ({
          media_key: photo.key,
          og_thumb_key: photo.thumbKey ?? null,
          sort_order: index,
        }));
      }
      if (!editing || modifiersDirty) {
        payload.modifier_group_ids = modifierGroupIds;
      }
      if (!editing || variantsDirty) {
        payload.variant_options = axes;
        payload.variants = combinations.map((options, index) => ({
          option1: options[0],
          option2: options[1] ?? null,
          option3: options[2] ?? null,
          label: variants.rows[variantKey(options)]?.label?.trim() || null,
          price_paise: variants.rows[variantKey(options)]?.price
            ? rupeesToPaise(variants.rows[variantKey(options)].price)
            : null,
          stock_qty:
            form.track_inventory && variants.rows[variantKey(options)]?.stock
              ? Number(variants.rows[variantKey(options)].stock)
              : null,
          cost_price_paise: variantCosts[variantKey(options)]
            ? rupeesToPaise(variantCosts[variantKey(options)])
            : null,
          is_out_of_stock: false,
          is_active: true,
          sort_order: index,
        }));
      }

      const { error: apiError } = editing
        ? await api.PATCH("/api/v1/m/{merchant_id}/catalog/items/{item_id}", {
            params: { path: { merchant_id: merchantId, item_id: itemId! } },
            body: payload as never,
          })
        : await api.POST("/api/v1/m/{merchant_id}/catalog/items", {
            params: { path: { merchant_id: merchantId } },
            body: payload as never,
          });
      if (apiError) throw apiError;
      for (const group of modifierGroups ?? []) {
        if (!modifierGroupIds.includes(group.id)) continue;
        const changed = group.options.some((option) => {
          const value = addonCosts[option.id];
          if (value === undefined) return false;
          const next = value ? rupeesToPaise(value) : null;
          return next !== (option.cost_price_paise ?? null);
        });
        if (!changed) continue;
        const { error: costError } = await api.PATCH(
          "/api/v1/m/{merchant_id}/catalog/modifier-groups/{group_id}",
          {
            params: { path: { merchant_id: merchantId, group_id: group.id } },
            body: {
              options: group.options.map((option, index) => ({
                label: option.label,
                price_delta_paise: option.price_delta_paise ?? 0,
                is_active: option.is_active ?? true,
                sort_order: index,
                tax_rate_bps: option.tax_rate_bps ?? null,
                hsn_sac_code: option.hsn_sac_code ?? null,
                track_inventory: option.track_inventory ?? false,
                stock_qty: option.stock_qty ?? null,
                low_stock_threshold: option.low_stock_threshold ?? null,
                cost_price_paise: addonCosts[option.id]
                  ? rupeesToPaise(addonCosts[option.id])
                  : null,
              })),
            },
          },
        );
        if (costError) throw costError;
      }
      await queryClient.invalidateQueries();
      if (!editing) {
        try {
          localStorage.removeItem(draftKey);
        } catch {
          /* best-effort */
        }
        setDraftRestored(false);
      }
      // Stay open so the merchant can keep tweaking and watching the shop;
      // only the close button leaves the sidebar.
      if (editing) {
        setEditSnapshot({ form: { ...form }, trackCost, variantCosts: { ...variantCosts } });
        setMediaDirty(false);
        setVariantsDirty(false);
        setModifiersDirty(false);
      }
      else onOpenChange(false);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const restore = async () => {
    if (!itemId) return;
    setBusy(true);
    setError("");
    try {
      const { error: apiError } = await api.POST(
        "/api/v1/m/{merchant_id}/catalog/items/{item_id}/restore",
        { params: { path: { merchant_id: merchantId, item_id: itemId } } },
      );
      if (apiError) throw apiError;
      onOpenChange(false);
      await queryClient.invalidateQueries();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const destroy = async () => {
    if (!itemId) return;
    setBusy(true);
    setError("");
    try {
      const { error: apiError } = await api.DELETE(
        "/api/v1/m/{merchant_id}/catalog/items/{item_id}/permanent",
        { params: { path: { merchant_id: merchantId, item_id: itemId } } },
      );
      if (apiError) throw apiError;
      onOpenChange(false);
      await queryClient.invalidateQueries();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const attachedGroups = (modifierGroups ?? []).filter((group) =>
    modifierGroupIds.includes(group.id),
  );
  const availableGroups = (modifierGroups ?? []).filter(
    (group) =>
      !modifierGroupIds.includes(group.id) &&
      (!attachSearch.trim() ||
        group.name.toLowerCase().includes(attachSearch.trim().toLowerCase())),
  );

  const addonCostsDirty = (modifierGroups ?? []).some((group) =>
    group.options.some((option) => {
      const value = addonCosts[option.id];
      if (value === undefined) return false;
      const next = value ? rupeesToPaise(value) : null;
      return next !== (option.cost_price_paise ?? null);
    }),
  );
  const snap = editSnapshot;
  const sectionDirty = {
    photos: mediaDirty,
    shop:
      !!snap &&
      (form.visibility !== snap.form.visibility || form.is_featured !== snap.form.is_featured),
    basics:
      !!snap && (form.name !== snap.form.name || form.description !== snap.form.description),
    price:
      !!snap &&
      (form.pricing_mode !== snap.form.pricing_mode ||
        form.price !== snap.form.price ||
        form.compare !== snap.form.compare),
    gst:
      !!snap &&
      (form.tax_rate !== snap.form.tax_rate ||
        form.hsn !== snap.form.hsn ||
        form.tax_inclusive !== snap.form.tax_inclusive),
    stock:
      !!snap &&
      (form.track_inventory !== snap.form.track_inventory ||
        form.stock_qty !== snap.form.stock_qty ||
        form.low_stock !== snap.form.low_stock ||
        form.out_of_stock !== snap.form.out_of_stock ||
        form.show_when_out_of_stock !== snap.form.show_when_out_of_stock),
    category: !!snap && form.category_id !== snap.form.category_id,
    type:
      !!snap &&
      (form.item_kind !== snap.form.item_kind ||
        form.needs_date !== snap.form.needs_date ||
        form.recurring_interval !== snap.form.recurring_interval ||
        form.daily_capacity !== snap.form.daily_capacity ||
        form.lead_time !== snap.form.lead_time ||
        form.max_advance !== snap.form.max_advance ||
        form.duration_mins !== snap.form.duration_mins ||
        form.buffer !== snap.form.buffer ||
        form.max_per_order !== snap.form.max_per_order ||
        form.quantity_mode !== snap.form.quantity_mode ||
        form.resource_id !== snap.form.resource_id),
    variants: variantsDirty,
    addons: modifiersDirty || addonCostsDirty,
    cost:
      !!snap &&
      (form.cost_price !== snap.form.cost_price ||
        trackCost !== snap.trackCost ||
        JSON.stringify(variantCosts) !== JSON.stringify(snap.variantCosts)),
  };
  const dirtySectionCount = Object.values(sectionDirty).filter(Boolean).length;
  const dirtyNames = (
    Object.entries(sectionDirty) as Array<[keyof typeof sectionDirty, boolean]>
  )
    .filter(([, dirty]) => dirty)
    .map(
      ([key]) =>
        ({
          photos: "Photos",
          shop: "Shop page",
          basics: "Basics",
          price: "Price",
          gst: "GST",
          stock: "Stock",
          category: "Category",
          type: "Type",
          variants: "Choices",
          addons: "Extras",
          cost: "Cost",
        })[key],
    );

  const editSectionClass = (_id: string) =>
    "spatial-card scroll-mt-14 min-w-0 space-y-2.5 rounded-2xl px-3 py-3 transition-shadow sm:px-4";

  const editSectionHead = (
    id: string,
    title: string,
    dirty: boolean,
    summary?: string,
    collapsible = true,
  ) => {
    const SectionIcon = (
      {
        shop: Store,
        basics: AlignLeft,
        stock: Package,
        price: IndianRupee,
        gst: Percent,
        category: Tag,
        variants: Layers,
        type: Layers,
        booking: CalendarClock,
        cost: Wallet,
        addons: Plus,
        danger: AlertTriangle,
      } as const
    )[id as "shop" | "basics" | "stock" | "price" | "gst" | "category" | "variants" | "type" | "booking" | "addons" | "cost" | "danger"];
    const inner = (
      <>
        {SectionIcon ? (
          <span className="grid h-8 w-8 shrink-0 place-items-center spatial-inset rounded-xl text-ink-secondary">
            <SectionIcon className="h-4 w-4" />
          </span>
        ) : null}
        <span className="min-w-0 flex-1 truncate text-[15px] font-semibold text-ink-primary">
          {title}
        </span>
        {dirty ? (
          <span className="h-2 w-2 shrink-0 rounded-full bg-attention-600" title="Unsaved changes" />
        ) : null}
        <span className="ml-auto flex min-w-0 shrink-0 items-center gap-1.5 sm:gap-2">
          {summary ? (
            <span className="spatial-badge max-w-24 truncate rounded-full bg-surface-subtle px-2 py-1 text-[11px] text-ink-secondary sm:max-w-44 sm:px-2.5 sm:text-[12px]">
              {summary}
            </span>
          ) : null}
          {collapsible ? (
            <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-surface-subtle">
              <ChevronDown
                className={cn(
                  "h-4 w-4 text-ink-muted transition-transform",
                  openSections[id] && "rotate-180",
                )}
              />
            </span>
          ) : null}
        </span>
      </>
    );
    return collapsible ? (
      <summary className="flex min-w-0 cursor-pointer list-none items-center gap-2">{inner}</summary>
    ) : (
      <div className="flex min-w-0 items-center gap-2">{inner}</div>
    );
  };

  const photoPicker = (
    <>
          <div>
            <div className="mb-1 flex items-baseline justify-between gap-2">
              <p className="text-[13px] font-medium text-ink-secondary">Photos</p>
              <p className="text-[11px] text-ink-muted">
                {media.length}/{MAX_PHOTOS}
                {media.length > 1 ? " · scroll to see all" : ""}
              </p>
            </div>
            <div className="no-scrollbar -mx-1 flex snap-x items-center gap-2 overflow-x-auto px-1 pb-1">
              {media.map((photo) => (
                <div key={photo.key} className="relative h-20 w-20 shrink-0 snap-start">
                  <img
                    src={photo.url}
                    alt=""
                    className="h-full w-full rounded-xl object-cover"
                  />
                  <button
                    type="button"
                    aria-label="Remove photo"
                    title="Remove photo"
                    onClick={() => {
                      setMedia((current) => current.filter((entry) => entry.key !== photo.key));
                      setMediaDirty(true);
                    }}
                    className="absolute -right-1 -top-1 grid h-5 w-5 place-items-center rounded-full bg-ink-primary text-ink-inverse"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ))}
              {media.length < MAX_PHOTOS ? (
                <>
                  <button
                    type="button"
                    aria-label="Take a photo"
                    title="Take a photo"
                    disabled={uploading}
                    onClick={() => cameraRef.current?.click()}
                    className="grid h-20 w-20 shrink-0 snap-start place-items-center rounded-xl spatial-inset border border-dashed border-border-strong bg-surface-subtle/50 text-ink-secondary disabled:opacity-50"
                  >
                    <span className="flex flex-col items-center gap-1">
                      {uploading ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Camera className="h-5 w-5" />
                      )}
                      <span className="text-[10px] leading-none">Camera</span>
                    </span>
                  </button>
                  <button
                    type="button"
                    aria-label="Choose photos"
                    title="Choose photos"
                    disabled={uploading}
                    onClick={() => fileRef.current?.click()}
                    className="grid h-20 w-20 shrink-0 snap-start place-items-center rounded-xl spatial-inset border border-dashed border-border-strong bg-surface-subtle/50 text-ink-secondary disabled:opacity-50"
                  >
                    <span className="flex flex-col items-center gap-1">
                      {uploading ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <ImagePlus className="h-5 w-5" />
                      )}
                      <span className="text-[10px] leading-none">Photos</span>
                    </span>
                  </button>
                </>
              ) : null}
              {media.length === 0 ? (
                <p className="pl-1 text-[13px] text-ink-muted">Add a photo (optional)</p>
              ) : null}
            </div>
          </div>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            multiple
            hidden
            onChange={(event) => handlePhotoSelection(event.target)}
          />
          <input
            ref={cameraRef}
            type="file"
            accept="image/*"
            capture="environment"
            hidden
            onChange={(event) => handlePhotoSelection(event.target)}
          />
    </>
  );

  // ---------------------------------------------------------------------------
  // Create mode: short Q&A flow. One question at a time; every answer stacks
  // into the summary above. Mandatory = type + name + price (duration for
  // slots). Once those are answered, Save is always available — the rest is
  // "add more details" at the merchant's pace. Edit mode below is untouched.
  // ---------------------------------------------------------------------------
  const bothOffers = productsEnabled && servicesEnabled;
  const flowStepIds: string[] = [];
  if (bothOffers) flowStepIds.push("type");
  if (flowKind === "service" && (slotsEnabled || plansEnabled)) flowStepIds.push("booking");
  if (flowKind === "product") flowStepIds.push("delivery-date");
  if (flowKind === "service" && flowBooking === "slot") flowStepIds.push("duration");
  if (
    (flowKind === "service" && flowBooking === "plan") ||
    (flowKind === "product" && form.item_kind === "plan")
  )
    flowStepIds.push("interval");
  flowStepIds.push("name", "price", "description", "photos", "category");
  if (flowKind === "product") flowStepIds.push("stock");
  flowStepIds.push("closing");
  const currentFlowStep = flowStepIds.includes(flowStep) ? flowStep : flowStepIds[0];
  const flowIndex = flowStepIds.indexOf(currentFlowStep);
  const priceAnswered = form.pricing_mode === "ask_price" || pricePaise > 0;
  const nameAnswered = form.name.trim().length > 0;
  const durationAnswered = form.item_kind !== "slot" || Number(form.duration_mins) > 0;
  const bookingAnswered =
    flowKind !== "service" || (!slotsEnabled && !plansEnabled) || flowBooking !== null;
  const mandatoryComplete =
    flowKind !== null && nameAnswered && priceAnswered && durationAnswered && bookingAnswered;

  const stepCanContinue = (id: string): boolean => {
    switch (id) {
      case "type":
        return flowKind !== null;
      case "booking":
        return flowBooking !== null;
      case "duration":
        return Number(form.duration_mins) > 0;
      case "name":
        return nameAnswered;
      case "price":
        return priceAnswered;
      default:
        return true;
    }
  };

  const nextFlow = () =>
    setFlowStep(flowStepIds[Math.min(flowIndex + 1, flowStepIds.length - 1)]);
  const backFlow = () => setFlowStep(flowStepIds[Math.max(flowIndex - 1, 0)]);

  const chooseKind = (kind: FlowKind) => {
    setFlowKind(kind);
    if (kind === "product") {
      setFlowBooking(null);
      update("item_kind", "simple");
      setFlowStep("delivery-date");
      return;
    }
    const booking = initialFlowBooking(slotsEnabled, plansEnabled);
    setFlowBooking(booking);
    update("item_kind", flowItemKind("service", booking));
    setFlowStep(booking === null ? "booking" : booking === "slot" ? "duration" : booking === "plan" ? "interval" : "name");
  };

  const chooseBooking = (booking: FlowBooking) => {
    setFlowBooking(booking);
    update("item_kind", flowItemKind("service", booking));
    setFlowStep(booking === "slot" ? "duration" : booking === "plan" ? "interval" : "name");
  };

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
        "flex w-full items-start gap-3 rounded-2xl border p-4 text-left transition active:scale-[0.99]",
        selected
          ? "border-brand-600 bg-brand-50/60"
          : "border-border-subtle bg-surface hover:bg-surface-subtle",
      )}
    >
      <span
        className={cn(
          "grid h-11 w-11 shrink-0 place-items-center rounded-2xl",
          selected ? "bg-brand-600 text-ink-inverse" : "bg-surface-subtle text-ink-secondary",
        )}
      >
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-base font-semibold text-ink-primary">{title}</span>
        <span className="block text-sm text-ink-secondary">{hint}</span>
      </span>
      {selected ? <Check className="mt-1 h-4 w-4 shrink-0 text-brand-700" /> : null}
    </button>
  );

  const FLOW_INPUT =
    "h-14 rounded-2xl border-transparent bg-surface-subtle px-4 text-lg focus:border-brand-600 focus:bg-surface";

  const flowQuestion = (
    title: string,
    helper: string | undefined,
    children: ReactNode,
    required?: boolean,
  ) => (
    <div className="spatial-card space-y-4 rounded-2xl p-5">
      <div>
        <h3 className="spatial-title text-xl font-semibold text-ink-primary">
          {title}
          {required ? (
            <span className="ml-0.5 font-semibold text-danger-700" title="Required">
              *
              <span className="sr-only">(required)</span>
            </span>
          ) : null}
        </h3>
        {helper ? <p className="mt-1 text-sm text-ink-secondary">{helper}</p> : null}
      </div>
      {children}
    </div>
  );

  const renderFlowStep = () => {
    switch (currentFlowStep) {
      case "type":
        return flowQuestion("What are you selling?", "Choose one.", (
          <div className="space-y-2">
            {flowChoice(flowKind === "product", () => chooseKind("product"), <Package className="h-5 w-5" />, "Product", "A thing you sell")}
            {flowChoice(flowKind === "service", () => chooseKind("service"), <CalendarClock className="h-5 w-5" />, "Service", "Work you do for the customer")}
          </div>
        ));
      case "booking":
        return flowQuestion("How do customers order?", undefined, (
          <div className="space-y-2">
            {slotsEnabled
              ? flowChoice(flowBooking === "slot", () => chooseBooking("slot"), <CalendarClock className="h-5 w-5" />, "Pick a time", "Customers choose a time slot")
              : null}
            {plansEnabled
              ? flowChoice(flowBooking === "plan", () => chooseBooking("plan"), <Repeat className="h-5 w-5" />, "Weekly / monthly plan", "Billed again each week or month")
              : null}
            {flowChoice(flowBooking === "simple", () => chooseBooking("simple"), <MessageCircle className="h-5 w-5" />, "Ask first", "No fixed time or plan")}
          </div>
        ));
      case "delivery-date":
        return flowQuestion(
          "Should customers pick a date?",
          "Use this for delivery or pickup.",
          <div className="space-y-2">
            {flowChoice(form.item_kind !== "plan" && form.needs_date, () => { update("item_kind", "simple"); update("needs_date", true); nextFlow(); }, <Truck className="h-5 w-5" />, "Yes, pick a day", "For delivery or pickup")}
            {flowChoice(form.item_kind !== "plan" && !form.needs_date, () => { update("item_kind", "simple"); update("needs_date", false); nextFlow(); }, <Package className="h-5 w-5" />, "No date needed", "Order anytime")}
            {plansEnabled
              ? flowChoice(form.item_kind === "plan", () => { update("item_kind", "plan"); update("needs_date", false); nextFlow(); }, <Repeat className="h-5 w-5" />, "Subscription", "Repeats every week or month")
              : null}
          </div>,
        );
      case "duration":
        return flowQuestion("How long is one appointment?", "How much time one booking takes.", (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-1.5">
              {[15, 30, 45, 60, 90].map((mins) => (
                <button
                  key={mins}
                  type="button"
                  aria-pressed={form.duration_mins === String(mins)}
                  onClick={() => update("duration_mins", String(mins))}
                  className={cn(
                    "h-9 rounded-full px-3 text-[13px] font-medium",
                    form.duration_mins === String(mins)
                      ? "bg-brand-600 text-ink-inverse"
                      : "bg-surface-subtle text-ink-secondary",
                  )}
                >
                  {mins} min
                </button>
              ))}
            </div>
            <TextInput
              aria-label="Duration in minutes"
              required
              placeholder="30"
              inputMode="numeric"
              className={FLOW_INPUT}
              value={form.duration_mins}
              onChange={(event) => update("duration_mins", event.target.value)}
            />
          </div>
        ), true);
      case "interval": {
        const intervals = [
          { value: "weekly", label: "Weekly" },
          { value: "monthly", label: "Monthly" },
          { value: "quarterly", label: "Every 3 months" },
          { value: "yearly", label: "Yearly" },
          { value: "daily", label: "Daily" },
        ];
        const selected = form.recurring_interval || "monthly";
        return flowQuestion("How often do you bill?", undefined, (
          <div className="flex flex-wrap gap-1.5">
            {intervals.map((entry) => (
              <button
                key={entry.value}
                type="button"
                aria-pressed={selected === entry.value}
                onClick={() => { update("recurring_interval", entry.value); nextFlow(); }}
                className={cn(
                  "h-9 rounded-full px-3 text-[13px] font-medium",
                  selected === entry.value
                    ? "bg-brand-600 text-ink-inverse"
                    : "bg-surface-subtle text-ink-secondary",
                )}
              >
                {entry.label}
              </button>
            ))}
          </div>
        ));
      }
      case "name":
        return flowQuestion("What's it called?", "This is shown on your shop page.", (
          <TextInput
            aria-label="Item name"
            required
            autoFocus
            className={FLOW_INPUT}
            placeholder={flowKind === "service" ? "Haircut, Tuition…" : "Masala chai, Notebook…"}
            value={form.name}
            onChange={(event) => update("name", event.target.value)}
            onKeyDown={(event) => { if (event.key === "Enter" && nameAnswered) { event.preventDefault(); nextFlow(); } }}
          />
        ), true);
      case "price":
        return flowQuestion("Set the price", "Choose Ask for price if it depends on the job.", (
          <div className="space-y-3">
            <div role="group" aria-label="Pricing mode" className="spatial-tray grid grid-cols-3 gap-1 rounded-xl p-1">
              {[
                { value: "fixed", label: "Fixed" },
                { value: "starts_from", label: "Starts from" },
                { value: "ask_price", label: "Ask for price" },
              ].map((entry) => (
                <button
                  key={entry.value}
                  type="button"
                  aria-pressed={form.pricing_mode === entry.value}
                  onClick={() => update("pricing_mode", entry.value)}
                  className={cn(
                    "min-h-10 min-w-0 rounded-lg px-1 text-[11px] font-medium leading-tight transition-colors sm:text-[13px]",
                    form.pricing_mode === entry.value
                      ? "bg-surface text-brand-700 shadow-e3 ring-1 ring-border-subtle"
                      : "text-ink-secondary",
                  )}
                >
                  {entry.label}
                </button>
              ))}
            </div>
            {form.pricing_mode !== "ask_price" ? (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <MoneyInput
                  aria-label={form.pricing_mode === "starts_from" ? "Starting price" : "Price"}
                  required={form.pricing_mode !== "ask_price"}
                  formatIndian
                  className="h-14 rounded-2xl text-xl"
                  value={form.price}
                  onChange={(event) => update("price", event.target.value)}
                  onKeyDown={(event) => { if (event.key === "Enter" && priceAnswered) { event.preventDefault(); nextFlow(); } }}
                />
                {flowCompareOpen ? (
                  <MoneyInput
                    aria-label="Old price (compare at)"
                    placeholder="Old price"
                    formatIndian
                    className="h-14 rounded-2xl"
                    value={form.compare}
                    onChange={(event) => update("compare", event.target.value)}
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() => setFlowCompareOpen(true)}
                    className="self-end pb-2 text-[13px] font-medium text-brand-700 underline"
                  >
                    + Add old price
                  </button>
                )}
              </div>
            ) : (
              <p className="spatial-inset rounded-xl px-3 py-2 text-[13px] text-ink-secondary">
                You can give the price when the customer asks.
              </p>
            )}
            <p className="text-[12px] text-ink-muted">
              Customers will see:{" "}
              <span className="font-medium text-ink-secondary">
                {formatItemPriceLabel(form.pricing_mode, previewPricePaise || null)}
              </span>
              {showCompare ? (
                <>
                  <span className="ml-1.5 line-through">was {formatPaise(comparePaise)}</span>
                  <span className="ml-1.5 rounded-full bg-positive-50 px-1.5 py-0.5 text-[11px] font-semibold text-positive-700">
                    {Math.round((1 - previewPricePaise / comparePaise) * 100)}% off
                  </span>
                </>
              ) : null}
            </p>
          </div>
        ), form.pricing_mode !== "ask_price");
      case "description":
        return flowQuestion("Add a description?", "Optional. Tell customers what is included.", (
          <TextArea
            aria-label="Description"
            placeholder="Size, ingredients, what is included…"
            className="min-h-28 rounded-2xl border-transparent bg-surface-subtle px-4 py-3 text-base focus:border-brand-600 focus:bg-surface"
            rows={3}
            value={form.description}
            onChange={(event) => update("description", event.target.value)}
          />
        ));
      case "photos":
        return flowQuestion("Add photos?", "Optional. You can add them later.", photoPicker);
      case "category": {
        const selectedCategory = categories.find((entry) => entry.id === form.category_id);
        return flowQuestion("Choose a category", "Optional. Group similar items together.", (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                aria-pressed={!form.category_id}
                onClick={() => { update("category_id", ""); nextFlow(); }}
                className={cn(
                  "h-9 rounded-full px-3 text-[13px] font-medium",
                  !form.category_id ? "bg-brand-600 text-ink-inverse" : "bg-surface-subtle text-ink-secondary",
                )}
              >
                No category
              </button>
              {categories.map((category) => (
                <button
                  key={category.id}
                  type="button"
                  aria-pressed={form.category_id === category.id}
                  onClick={() => { update("category_id", category.id); nextFlow(); }}
                  className={cn(
                    "h-9 rounded-full px-3 text-[13px] font-medium",
                    form.category_id === category.id ? "bg-brand-600 text-ink-inverse" : "bg-surface-subtle text-ink-secondary",
                  )}
                >
                  {category.name}
                </button>
              ))}
              {!form.category_id ? (
                <button
                  type="button"
                  onClick={() => setCategoryFormOpen((current) => !current)}
                  className="h-9 rounded-full px-3 text-[13px] font-medium text-brand-700 ring-1 ring-brand-200"
                >
                  + New category
                </button>
              ) : null}
            </div>
            {categoryFormOpen ? (
              <div className="flex items-end gap-2">
                <div className="min-w-0 flex-1">
                  <TextInput
                    aria-label="New category name"
                    autoFocus
                    className="h-12 rounded-2xl border-transparent bg-surface-subtle px-4 focus:border-brand-600 focus:bg-surface"
                    placeholder="Category name"
                    value={categoryName}
                    onChange={(event) => setCategoryName(event.target.value)}
                    onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void createCategory(); } }}
                  />
                </div>
                <button
                  type="button"
                  aria-label="Cancel new category"
                  onClick={() => { setCategoryFormOpen(false); setCategoryName(""); }}
                  className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-surface-subtle text-ink-secondary transition hover:bg-surface-hover"
                >
                  <X className="h-5 w-5" />
                </button>
                <button
                  type="button"
                  aria-label="Add category"
                  disabled={creatingCategory || !categoryName.trim()}
                  onClick={async () => { await createCategory(); nextFlow(); }}
                  className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-brand-600 text-ink-inverse transition disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {creatingCategory ? (
                    <Loader2 className="h-5 w-5 animate-spin" />
                  ) : (
                    <Check className="h-5 w-5" />
                  )}
                </button>
              </div>
            ) : selectedCategory ? (
              <p className="text-[12px] text-ink-muted">In {selectedCategory.name}. Tap another to change.</p>
            ) : null}
          </div>
        ));
      }
      case "stock":
        return flowQuestion("Track stock?", "Turn this on only if you count what is left.", (
          <div className="space-y-2">
            <SwitchRow
              label="Track stock"
              hint={form.track_inventory ? "Goes down when an order is confirmed, and back if it is cancelled." : "Count what is left and get low-stock alerts."}
              checked={form.track_inventory}
              onChange={(next) => update("track_inventory", next)}
            />
            {form.track_inventory ? (
              <TextInput
                aria-label="Stock quantity"
                placeholder="How many do you have?"
                inputMode="numeric"
                className={FLOW_INPUT}
                value={form.stock_qty}
                onChange={(event) => update("stock_qty", event.target.value)}
              />
            ) : null}
          </div>
        ));
      default: // closing
        return (
          <div className="space-y-3 spatial-card rounded-2xl p-4 text-center">
            <span className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-positive-50 text-positive-700">
              <Check className="h-6 w-6" />
            </span>
            <h3 className="text-base font-semibold text-ink-primary">Ready to save</h3>
            <p className="text-[13px] text-ink-secondary">
              You can add sizes, extras, GST and buying cost later.
            </p>
          </div>
        );
    }
  };

  const flowAnswers: Array<{ step: string; label: string; value: string; editable: boolean }> = [];
  if (flowKind) {
    flowAnswers.push({ step: "type", label: "Type", value: flowKind === "product" ? "Product" : "Service", editable: bothOffers });
  }
  if (flowKind === "service" && flowBooking) {
    flowAnswers.push({
      step: "booking",
      label: "Booking",
      value: flowBooking === "slot" ? "Pick a time" : flowBooking === "plan" ? "Weekly / monthly plan" : "Ask first",
      editable: slotsEnabled || plansEnabled,
    });
  }
  if (form.item_kind === "slot" && Number(form.duration_mins) > 0) {
    flowAnswers.push({ step: "duration", label: "Appointment", value: `${form.duration_mins} min`, editable: true });
  }
  if (form.item_kind === "plan") {
    const label = { weekly: "Weekly", monthly: "Monthly", quarterly: "Every 3 months", yearly: "Yearly", daily: "Daily" }[form.recurring_interval || "monthly"] ?? "Monthly";
    flowAnswers.push({ step: "interval", label: "Subscription", value: label, editable: true });
  }
  if (form.needs_date) {
    flowAnswers.push({ step: "delivery-date", label: "Date", value: "Customer picks a day", editable: true });
  }
  if (nameAnswered) flowAnswers.push({ step: "name", label: "Name", value: form.name.trim(), editable: true });
  if (priceAnswered) {
    flowAnswers.push({
      step: "price",
      label: "Price",
      value: form.pricing_mode === "ask_price" ? "Ask for price" : formatItemPriceLabel(form.pricing_mode, pricePaise || null),
      editable: true,
    });
  }
  if (form.description.trim()) {
    const text = form.description.trim();
    flowAnswers.push({ step: "description", label: "Description", value: text.length > 42 ? `${text.slice(0, 42)}…` : text, editable: true });
  }
  if (media.length > 0) {
    flowAnswers.push({ step: "photos", label: "Photos", value: `${media.length} photo${media.length > 1 ? "s" : ""}`, editable: true });
  }
  if (form.category_id) {
    const category = categories.find((entry) => entry.id === form.category_id);
    if (category) flowAnswers.push({ step: "category", label: "Category", value: category.name, editable: true });
  }
  if (form.track_inventory) {
    flowAnswers.push({ step: "stock", label: "Stock", value: form.stock_qty ? `${form.stock_qty} in stock` : "Tracking", editable: true });
  }

  const flowSummary = (
    <div className="space-y-2.5" aria-live="polite">
      <div className="flex items-center gap-2.5">
        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-subtle">
          <div
            className="h-full rounded-full bg-brand-600 transition-[width] duration-300"
            style={{ width: `${Math.round(((flowIndex + 1) / flowStepIds.length) * 100)}%` }}
          />
        </div>
        <span className="shrink-0 text-[11px] font-medium tabular-nums text-ink-muted">
          {flowIndex + 1}/{flowStepIds.length}
        </span>
      </div>
      {flowAnswers.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {flowAnswers.map((answer) => {
            const chip =
              "inline-flex max-w-full items-center gap-1.5 rounded-full bg-surface-subtle py-1.5 pl-3 pr-2.5 text-[13px]";
            const inner = (
              <>
                <span className="shrink-0 text-ink-muted">{answer.label}</span>
                <span className="max-w-44 truncate font-medium text-ink-primary">{answer.value}</span>
                {answer.editable ? <Pencil className="h-3 w-3 shrink-0 text-ink-muted" /> : null}
              </>
            );
            return answer.editable ? (
              <button
                key={answer.step}
                type="button"
                aria-label={`Edit ${answer.label}: ${answer.value}`}
                onClick={() => setFlowStep(answer.step)}
                className={`${chip} transition hover:bg-brand-50`}
              >
                {inner}
              </button>
            ) : (
              <span key={answer.step} className={chip}>
                {inner}
              </span>
            );
          })}
        </div>
      ) : null}
    </div>
  );

  const flowSwipe = useStepSwipe({
    canNext: !busy && currentFlowStep !== "closing" && stepCanContinue(currentFlowStep),
    canPrev: flowIndex > 0,
    onNext: nextFlow,
    onPrev: backFlow,
  });

  const flowFooter = (
    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
      <div>
        {flowIndex > 0 ? (
          <button
            type="button"
            aria-label="Back"
            disabled={busy}
            onClick={backFlow}
            className="inline-flex h-12 shrink-0 items-center justify-center gap-1.5 rounded-full bg-surface-subtle px-4 text-sm font-medium text-ink-secondary transition active:scale-[0.98] hover:bg-surface-hover disabled:opacity-50"
          >
            <ArrowLeft className="h-4 w-4" />
            Back
          </button>
        ) : null}
      </div>
      <div className="flex items-center gap-2">
        {currentFlowStep !== "closing" ? (
          <button
            type="button"
            aria-label="Next"
            disabled={busy || !stepCanContinue(currentFlowStep)}
            onClick={nextFlow}
            className={`inline-flex h-12 shrink-0 items-center justify-center gap-1.5 rounded-full px-5 text-sm font-semibold transition active:scale-[0.98] disabled:cursor-not-allowed ${
              mandatoryComplete
                ? "bg-surface-subtle text-ink-secondary hover:bg-surface-hover disabled:opacity-70"
                : "bg-brand-600 text-ink-inverse hover:bg-brand-700 disabled:bg-surface-subtle disabled:text-ink-muted"
            }`}
          >
            Next
            <ArrowRight className="h-4 w-4" />
          </button>
        ) : null}
        {mandatoryComplete || currentFlowStep === "closing" ? (
          <button
            type="button"
            disabled={busy || uploading || !mandatoryComplete}
            onClick={() => void submit()}
            className="h-12 shrink-0 rounded-full bg-brand-600 px-5 text-sm font-semibold text-ink-inverse transition active:scale-[0.98] hover:bg-brand-700 disabled:opacity-60"
          >
            {busy ? "Saving…" : "Save"}
          </button>
        ) : null}
      </div>
    </div>
  );

  const flowBody = (
    <div className="space-y-3">
      {flowSummary}
      {draftRestored ? (
        <div className="spatial-banner flex items-center gap-3 rounded-xl bg-brand-50 border-brand-200 px-3 py-2 text-[13px] text-brand-700">
          <p className="min-w-0 flex-1">
            Draft restored — pick up where you left off. It clears when you save.
          </p>
          <button
            type="button"
            className="shrink-0 font-semibold text-danger-700 underline underline-offset-2"
            onClick={() => {
              if (confirmDiscardDraft) discardDraft();
              else setConfirmDiscardDraft(true);
            }}
          >
            {confirmDiscardDraft ? "Tap again to discard" : "Discard draft"}
          </button>
        </div>
      ) : null}
      <div
        ref={flowSwipe.ref}
        {...flowSwipe.handlers}
        className="flow-swipe"
        style={{ touchAction: "pan-y pinch-zoom" }}
      >
        {renderFlowStep()}
      </div>
      {flowFooter}
      {error ? (
        <p role="alert" className="spatial-banner rounded-xl bg-danger-50 border-danger-200 px-3 py-2 text-[13px] text-danger-700">{error}</p>
      ) : null}
    </div>
  );

  return (
    <AdaptiveSheet
      open={open}
      onOpenChange={onOpenChange}
      title={editing ? (detail?.name ?? "Edit item") : "Add item"}
      description={
        editing
          ? "Changes appear on your shop page right away."
          : "Name and price are enough. You can add more later."
      }
    >
      {!editing ? (
        flowBody
      ) : editing && detailQuery.isLoading ? (
        <p className="py-6 text-center text-sm text-ink-muted">Loading item…</p>
      ) : editing && detailQuery.isError ? (
        <p className="spatial-banner rounded-xl bg-danger-50 border-danger-200 px-3 py-2 text-[13px] text-danger-700">
          {errorMessage(detailQuery.error)}
        </p>
      ) : (
        <div className="space-y-2.5">
          {isArchived ? (
            <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-danger-200 bg-danger-50/60 p-4">
              <div className="min-w-0 flex-1">
                <p className="text-[15px] font-semibold text-danger-700">This item is archived</p>
                <p className="text-[13px] text-danger-700">
                  Hidden everywhere. Restore it to sell again.
                </p>
              </div>
              <Button
                type="button"
                variant="secondary"
                className="shrink-0 rounded-full"
                leading={<RotateCcw className="h-4 w-4" />}
                disabled={busy}
                onClick={() => void restore()}
              >
                Restore
              </Button>
            </div>
          ) : null}
          {dirtySectionCount > 0 ? (
            <div className="spatial-glass sticky top-2 z-10 flex items-center gap-2 rounded-2xl p-1.5 pl-3 shadow-e3 sm:rounded-full">
              <span className="h-2 w-2 shrink-0 rounded-full bg-attention-600" />
              <span className="min-w-0 flex-1 truncate text-[13px] text-ink-secondary">
                <span className="font-medium text-ink-primary">
                  {dirtySectionCount} unsaved change{dirtySectionCount > 1 ? "s" : ""}
                </span>{" "}
                · {dirtyNames.join(", ")}
              </span>
              <button
                type="button"
                disabled={busy || uploading}
                onClick={() => void submit()}
                className="h-10 shrink-0 rounded-full bg-brand-600 px-3 text-[13px] font-semibold text-ink-inverse transition hover:bg-brand-700 disabled:opacity-60"
              >
                {busy ? "Saving…" : "Save"}
              </button>
            </div>
          ) : null}
          <section id="edit-sec-photos" className={editSectionClass("photos")}>
            {photoPicker}
          </section>
          <details id="edit-sec-shop" open={!!openSections.shop} onToggle={(event) => { const open = event.currentTarget.open; setOpenSections((prev) => ({ ...prev, shop: open })); }} className={editSectionClass("shop")}>
            {editSectionHead("shop", 
              "Shop page",
              sectionDirty.shop,
              form.visibility === "public" ? "Public" : form.visibility === "internal" ? "Internal" : "Archived",
            )}
          <div
            role="group"
            aria-label="Visibility and highlights"
            className="space-y-3"
          >
            <div className="grid grid-cols-3 gap-1 rounded-xl bg-surface-subtle p-1">
              {[
                { value: "public", label: "Public", hint: "Shown on your shop page" },
                { value: "internal", label: "Internal", hint: "Only in your workspace" },
                {
                  value: "archived",
                  label: "Archived",
                  hint: "Hidden everywhere - restore it anytime",
                },
              ].map((entry) => (
                <button
                  key={entry.value}
                  type="button"
                  title={entry.hint}
                  aria-pressed={form.visibility === entry.value}
                  onClick={() => {
                    update("visibility", entry.value);
                    if (entry.value !== "public") update("is_featured", false);
                  }}
                  className={cn(
                    "min-h-10 min-w-0 rounded-lg px-1 text-[11px] font-medium leading-tight transition-colors",
                    form.visibility !== entry.value
                      ? "text-ink-secondary hover:text-ink-primary"
                      : entry.value === "public"
                        ? "bg-brand-50 text-brand-700 shadow-e3 ring-1 ring-brand-200"
                        : entry.value === "internal"
                          ? "bg-attention-50 text-attention-700 shadow-e3 ring-1 ring-attention-200"
                          : "bg-danger-50 text-danger-700 shadow-e3 ring-1 ring-danger-200",
                  )}
                >
                  {entry.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={form.is_featured}
              aria-label="Today's Special"
              disabled={form.visibility !== "public" || (featuredFull && !form.is_featured)}
              title={
                form.visibility !== "public"
                  ? "Only public items can be highlighted"
                  : featuredFull && !form.is_featured
                    ? "3 highlights max - unpin one first"
                    : "Today's Special - pin to the top of your shop page"
              }
              onClick={() => update("is_featured", !form.is_featured)}
              className={cn(
                "inline-flex min-h-10 items-center gap-1 rounded-full px-2.5 text-[11px] font-medium transition-colors disabled:opacity-40",
                form.is_featured
                  ? "bg-attention-50 text-attention-700 ring-1 ring-attention-200"
                  : "bg-surface-subtle text-ink-secondary",
              )}
            >
              <Star className={cn("h-3 w-3", form.is_featured && "fill-attention-200")} />
              Special
            </button>
            <StatusSwitch
              label="Availability"
              value={form.out_of_stock ? "sold_out" : "available"}
              onChange={(next) => update("out_of_stock", next === "sold_out")}
              options={[
                { value: "available", label: "Available", tone: "positive" },
                { value: "sold_out", label: "Sold out", tone: "danger" },
              ]}
            />
            {variants.axes.length > 0 ? (
              <span className="text-[11px] text-ink-muted">
                Availability follows each option's stock
              </span>
            ) : form.track_inventory &&
              form.stock_qty !== "" &&
              Number(form.stock_qty) <= 0 &&
              !form.out_of_stock ? (
              <span className="text-[11px] font-medium text-danger-700">
                stock is 0 - already shows as sold out
              </span>
            ) : null}
            <span className="text-[11px] text-ink-muted">When sold out:</span>
            <StatusSwitch
              label="When sold out"
              value={form.show_when_out_of_stock ? "show" : "hide"}
              onChange={(next) => update("show_when_out_of_stock", next === "show")}
              options={[
                { value: "show", label: "Still show", tone: "attention" },
                { value: "hide", label: "Hide", tone: "brand" },
              ]}
            />
            {featuredFull && !form.is_featured && form.visibility === "public" ? (
              <span className="text-[11px] font-medium text-attention-700">
                3/3 highlights - unpin one first
              </span>
            ) : null}
          </div>
          </details>
          <details id="edit-sec-basics" open={!!openSections.basics} onToggle={(event) => { const open = event.currentTarget.open; setOpenSections((prev) => ({ ...prev, basics: open })); }} className={editSectionClass("basics")}>
            {editSectionHead("basics", "Basics", sectionDirty.basics)}
          <TextInput
            label="Item name"
            required
            autoFocus={!editing}
            value={form.name}
            onChange={(event) => update("name", event.target.value)}
          />
          <TextArea
            label="Description"
            hint="optional · shown to customers"
            rows={2}
            value={form.description}
            onChange={(event) => update("description", event.target.value)}
          />
          </details>
          <details id="edit-sec-stock" open={!!openSections.stock} onToggle={(event) => { const open = event.currentTarget.open; setOpenSections((prev) => ({ ...prev, stock: open })); }} className={editSectionClass("stock")}>
            {editSectionHead("stock", "Stock", sectionDirty.stock, form.track_inventory ? (form.stock_qty ? `${form.stock_qty} in stock` : "Tracking") : "Not tracked")}
          <div>
            <SwitchRow
              label="Keep stock"
              hint={
                form.track_inventory
                  ? "Stock goes down when you confirm an order and comes back if it is cancelled."
                  : "Count what is left and get low-stock alerts."
              }
              checked={form.track_inventory}
              onChange={(next) => update("track_inventory", next)}
            />
            {form.track_inventory ? (
              <div className="mt-1 space-y-2 spatial-inset rounded-xl p-2.5">
                {variants.axes.length > 0 ? (
                  <p className="text-[12px] text-ink-secondary">
                    Stock is tracked per option in Options or Variants below.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <TextInput
                      label="Stock quantity"
                      inputMode="numeric"
                      value={form.stock_qty}
                      onChange={(event) => update("stock_qty", event.target.value)}
                    />
                    <TextInput
                      label="Low stock alert at"
                      hint="optional"
                      inputMode="numeric"
                      value={form.low_stock}
                      onChange={(event) => update("low_stock", event.target.value)}
                    />
                  </div>
                )}
                {Number(form.stock_qty) < 0 ? (
                  <p className="spatial-banner rounded-xl bg-danger-50 border-danger-200 px-3 py-2 text-[12px] text-danger-700">
                    Oversold - you have {form.stock_qty} in stock. Accepted orders can take
                    stock below zero; restock or adjust it when you can.
                  </p>
                ) : null}
              </div>
            ) : null}
          </div>
          </details>
          <details id="edit-sec-price" open={!!openSections.price} onToggle={(event) => { const open = event.currentTarget.open; setOpenSections((prev) => ({ ...prev, price: open })); }} className={editSectionClass("price")}>
            {editSectionHead("price", "Price", sectionDirty.price, formatItemPriceLabel(form.pricing_mode, previewPricePaise || null))}
          <div
            role="group"
            aria-label="Pricing mode"
            className="spatial-tray grid grid-cols-3 gap-1 rounded-xl p-1"
          >
            {[
              { value: "fixed", label: "Fixed" },
              { value: "starts_from", label: "Starts from" },
              { value: "ask_price", label: "Ask for price" },
            ].map((entry) => (
              <button
                key={entry.value}
                type="button"
                aria-pressed={form.pricing_mode === entry.value}
                onClick={() => update("pricing_mode", entry.value)}
                className={cn(
                  "min-h-10 min-w-0 rounded-lg px-1 text-[11px] font-medium leading-tight transition-colors sm:text-[13px]",
                  form.pricing_mode === entry.value
                    ? "bg-surface text-brand-700 shadow-e3 ring-1 ring-border-subtle"
                    : "text-ink-secondary",
                )}
              >
                {entry.label}
              </button>
            ))}
          </div>
          {form.pricing_mode !== "ask_price" ? (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <MoneyInput
                label={form.pricing_mode === "starts_from" ? "Starting price" : "Price"}
                required
                formatIndian
                hint={form.pricing_mode === "starts_from" ? "estimate" : undefined}
                value={form.price}
                onChange={(event) => update("price", event.target.value)}
              />
              <MoneyInput
                label="Compare at"
                hint="optional"
                formatIndian
                value={form.compare}
                onChange={(event) => update("compare", event.target.value)}
              />
            </div>
          ) : (
            <p className="spatial-inset rounded-xl px-3 py-2 text-[13px] text-ink-secondary">
              You quote the price when the request comes in.
            </p>
          )}
          <p className="text-[12px] text-ink-muted">
            Customers will see:{" "}
            <span className="font-medium text-ink-secondary">
              {formatItemPriceLabel(form.pricing_mode, previewPricePaise || null)}
            </span>
            {showCompare ? (
              <>
                <span className="ml-1.5 line-through">was {formatPaise(comparePaise)}</span>
                <span className="ml-1.5 rounded-full bg-positive-50 px-1.5 py-0.5 text-[11px] font-semibold text-positive-700">
                  {Math.round((1 - previewPricePaise / comparePaise) * 100)}% off
                </span>
              </>
            ) : null}
            {variantCount > 0 ? " · option prices override this" : ""}
          </p>
          </details>
          {gstEnabled ? (
              <details id="edit-sec-gst" open={!!openSections.gst} onToggle={(event) => { const open = event.currentTarget.open; setOpenSections((prev) => ({ ...prev, gst: open })); }} className={editSectionClass("gst")}>
                {editSectionHead("gst", "GST", sectionDirty.gst, form.tax_rate ? `${form.tax_rate}%` : "Not set")}
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <TextInput
                  label="GST rate (%)"
                  hint="optional"
                  inputMode="decimal"
                  value={form.tax_rate}
                  onChange={(event) => update("tax_rate", event.target.value)}
                />
                <TextInput
                  label="HSN / SAC"
                  hint="optional"
                  value={form.hsn}
                  onChange={(event) => update("hsn", event.target.value)}
                />
              </div>
              <div className="flex items-center justify-between gap-3">
                <p className="text-[12px] text-ink-muted">
                  {gstPreview > 0
                    ? `On ${formatPaise(pricePaise)}: ${form.tax_inclusive ? "includes" : "plus"} ${formatPaise(gstPreview)} GST at ${form.tax_rate}%.`
                    : "Prices stay as entered until you set a GST rate."}
                </p>
                <label className="flex shrink-0 items-center gap-2 text-[13px] text-ink-secondary">
                  Includes GST
                  <input
                    type="checkbox"
                    className="h-5 w-5 accent-[var(--color-brand-600)]"
                    checked={form.tax_inclusive}
                    onChange={(event) => update("tax_inclusive", event.target.checked)}
                  />
                </label>
              </div>
              </details>
          ) : null}
          <details id="edit-sec-category" open={!!openSections.category} onToggle={(event) => { const open = event.currentTarget.open; setOpenSections((prev) => ({ ...prev, category: open })); }} className={editSectionClass("category")}>
            {editSectionHead("category", "Category", sectionDirty.category, categories.find((entry) => entry.id === form.category_id)?.name ?? "None")}
          <Select
            label="Category"
            hint="optional"
            value={form.category_id}
            onChange={(event) => {
              if (event.target.value === "__new") {
                setCategoryFormOpen(true);
                return;
              }
              update("category_id", event.target.value);
            }}
          >
            <option value="">No category</option>
            {categories.map((category) => (
              <option key={category.id} value={category.id}>
                {category.name}
              </option>
            ))}
            <option value="__new">+ New category</option>
          </Select>
          {categoryFormOpen ? (
            <div className="flex items-end gap-2">
              <div className="min-w-0 flex-1">
                <TextInput
                  label="New category"
                  autoFocus
                  placeholder="Snacks"
                  value={categoryName}
                  onChange={(event) => setCategoryName(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      void createCategory();
                    }
                  }}
                />
              </div>
              <button
                type="button"
                aria-label="Cancel new category"
                onClick={() => {
                  setCategoryFormOpen(false);
                  setCategoryName("");
                }}
                className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-surface-subtle text-ink-secondary transition hover:bg-surface-hover"
              >
                <X className="h-5 w-5" />
              </button>
              <button
                type="button"
                aria-label="Add category"
                disabled={creatingCategory || !categoryName.trim()}
                onClick={() => void createCategory()}
                className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-brand-600 text-ink-inverse transition disabled:cursor-not-allowed disabled:opacity-50"
              >
                {creatingCategory ? (
                  <Loader2 className="h-5 w-5 animate-spin" />
                ) : (
                  <Check className="h-5 w-5" />
                )}
              </button>
            </div>
          ) : null}
          </details>
          <details
            id="edit-sec-type"
            open={!!openSections.type}
            onToggle={(event) => { const open = event.currentTarget.open; setOpenSections((prev) => ({ ...prev, type: open })); }}
            className={editSectionClass("type")}
          >
            {editSectionHead(
              "type",
              "Item type",
              sectionDirty.type,
              form.item_kind === "slot"
                ? "Time slot"
                : form.item_kind === "plan"
                  ? "Subscription"
                  : productsEnabled
                    ? "Product / service"
                    : "Service",
            )}
            <div
              role="group"
              aria-label="What are you selling?"
              className="spatial-tray flex flex-wrap gap-1 rounded-xl p-1"
            >
              {[
                {
                  value: "simple",
                  label: productsEnabled ? "Product / service" : "Service",
                  enabled: true,
                },
                { value: "slot", label: "Time slot", enabled: slotsEnabled },
                { value: "plan", label: "Monthly / weekly", enabled: plansEnabled },
              ]
                // Keep the current kind visible even if the shop turned it off,
                // so an existing item can still be edited or converted.
                .filter((entry) => entry.enabled || form.item_kind === entry.value)
                .map((entry) => (
                  <button
                    key={entry.value}
                    type="button"
                    aria-pressed={form.item_kind === entry.value}
                    onClick={() => update("item_kind", entry.value)}
                    className={cn(
                      "min-h-10 min-w-0 flex-1 basis-24 rounded-lg px-1 text-[12px] font-medium leading-tight transition-colors",
                      form.item_kind === entry.value
                        ? "bg-surface text-brand-700 shadow-e3 ring-1 ring-border-subtle"
                        : "text-ink-secondary",
                    )}
                  >
                    {entry.label}
                  </button>
                ))}
            </div>
            <p className="flex items-start gap-1.5 text-[12px] leading-snug text-ink-secondary">
              <span className="mt-0.5 shrink-0 rounded-full bg-brand-50 px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-brand-700">
                Customers
              </span>
              {form.item_kind === "simple"
                ? form.needs_date
                  ? "pick a delivery date and a time window."
                  : "pick a variant or option if there are any, then add it to the cart."
                : form.item_kind === "slot"
                  ? slotsEnabled
                    ? "pick a time from your opening hours."
                    : "cannot book yet - turn on bookings in Settings."
                  : plansEnabled
                    ? "join once; the first confirmed order starts the plan."
                    : "plans are off - turn them on in Settings."}
            </p>
            {!slotsEnabled && !plansEnabled ? (
              <p className="text-[12px] text-ink-muted">
                Need appointments or plans?{" "}
                <Link to="/app/settings?section=what-you-offer" className="text-brand-600 underline">
                  Turn them on in Settings
                </Link>
                .
              </p>
            ) : null}

            {form.item_kind === "simple" ? (
              <>
                <label className="flex min-h-11 items-center justify-between gap-3 text-[15px]">
                  Needs delivery/pickup date?
                  <input
                    type="checkbox"
                    className="h-5 w-5 accent-[var(--color-brand-600)]"
                    checked={form.needs_date}
                    onChange={(event) => update("needs_date", event.target.checked)}
                  />
                </label>
                {form.needs_date ? (
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <TextInput
                      label="Max per day"
                      hint="optional"
                      inputMode="numeric"
                      value={form.daily_capacity}
                      onChange={(event) => update("daily_capacity", event.target.value)}
                    />
                    <TextInput
                      label="Book ahead (min)"
                      hint="optional"
                      inputMode="numeric"
                      value={form.lead_time}
                      onChange={(event) => update("lead_time", event.target.value)}
                    />
                  </div>
                ) : null}
              </>
            ) : null}

            {form.item_kind === "plan" ? (
              <Select
                label="Bill every"
                value={form.recurring_interval || "monthly"}
                onChange={(event) => update("recurring_interval", event.target.value)}
              >
                <option value="weekly">Weekly</option>
                <option value="monthly">Monthly</option>
                <option value="quarterly">Quarterly</option>
                <option value="yearly">Yearly</option>
                <option value="daily">Daily</option>
              </Select>
            ) : null}
          </details>
          {form.item_kind === "slot" ? (
            <details
              id="edit-sec-booking"
              open={!!openSections.booking}
              onToggle={(event) => { const open = event.currentTarget.open; setOpenSections((prev) => ({ ...prev, booking: open })); }}
              className={editSectionClass("booking")}
            >
              {editSectionHead("booking", "Booking & time slots", sectionDirty.type, form.duration_mins ? `${form.duration_mins} min` : "Needs duration")}
              {slotsEnabled ? (
                <>
                  <TextInput
                    label="Duration (minutes)"
                    hint="length of one appointment"
                    inputMode="numeric"
                    value={form.duration_mins}
                    onChange={(event) => update("duration_mins", event.target.value)}
                  />
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <TextInput
                      label="Buffer after (min)"
                      hint="optional"
                      inputMode="numeric"
                      value={form.buffer}
                      onChange={(event) => update("buffer", event.target.value)}
                    />
                    <TextInput
                      label="Max per order"
                      hint="blank = no cap"
                      inputMode="numeric"
                      value={form.max_per_order}
                      onChange={(event) => update("max_per_order", event.target.value)}
                    />
                  </div>
                  <Select
                    label="Quantity means"
                    value={form.quantity_mode}
                    onChange={(event) => update("quantity_mode", event.target.value)}
                  >
                    <option value="seats">
                      Spots at the same time (class, shared table)
                    </option>
                    <option value="consecutive_duration">
                      Back-to-back time (1-on-1, rental)
                    </option>
                  </Select>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <TextInput
                      label="Book ahead (min)"
                      hint="optional"
                      inputMode="numeric"
                      value={form.lead_time}
                      onChange={(event) => update("lead_time", event.target.value)}
                    />
                    <TextInput
                      label="Max days ahead"
                      hint="optional"
                      inputMode="numeric"
                      value={form.max_advance}
                      onChange={(event) => update("max_advance", event.target.value)}
                    />
                  </div>
                  {(schedulePools?.length ?? 0) > 1 ? (
                    <Select
                      label="Appointment book"
                      value={form.resource_id}
                      onChange={(event) => update("resource_id", event.target.value)}
                    >
                      <option value="">Default appointment book</option>
                      {(schedulePools ?? []).map((pool) => (
                        <option key={pool.id} value={pool.id}>
                          {pool.name}
                        </option>
                      ))}
                    </Select>
                  ) : null}
                </>
              ) : (
                <p className="text-[13px] text-ink-secondary">
                  Bookings are off. Turn them on in{" "}
                  <Link to="/app/settings?section=what-you-offer" className="text-brand-600 underline">
                    Settings
                  </Link>{" "}
                  to sell appointments and time slots.
                </p>
              )}
            </details>
          ) : null}
          <details
            id="edit-sec-variants"
            open={!!openSections.variants}
            onToggle={(event) => { const open = event.currentTarget.open; setOpenSections((prev) => ({ ...prev, variants: open })); }}
            className={editSectionClass("variants")}
          >
            {editSectionHead(
              "variants",
              "Choices",
              sectionDirty.variants,
              variants.axes.length > 0 ? `${variantCount} prices` : "None",
            )}
            {variants.axes.length === 0 ? (
              <div className="flex items-center gap-3 rounded-2xl spatial-inset border border-dashed border-border-strong bg-surface-subtle/50 px-3 py-3">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-ink-primary">Sizes, colours or plans?</p>
                  <p className="text-[13px] text-ink-secondary">
                    Each choice can have its own price{form.track_inventory ? " and stock" : ""}.
                  </p>
                </div>
                <Button
                  type="button"
                  className="shrink-0 rounded-full"
                  leading={<Plus className="h-4 w-4" />}
                  onClick={() => {
                    setVariants({ ...emptyVariantDraft, axes: [{ name: "", values: [""] }] });
                    setVariantsDirty(true);
                    setOpenSections((prev) => ({ ...prev, variants: true }));
                  }}
                >
                  Add choices
                </Button>
              </div>
            ) : (
              <VariantEditor
                value={variants}
                onChange={(next) => {
                  setVariants(next);
                  setVariantsDirty(true);
                }}
                trackStock={form.track_inventory}
              />
            )}
          </details>
          <details
            id="edit-sec-addons"
            open={!!openSections.addons || addonEditing !== null || attachOpen}
            onToggle={(event) => { const open = event.currentTarget.open; setOpenSections((prev) => ({ ...prev, addons: open })); }}
            className={editSectionClass("addons")}
          >
            {editSectionHead("addons", "Extras (reusable)", sectionDirty.addons, modifierGroupIds.length ? `${modifierGroupIds.length} attached` : "None")}
            {attachedGroups.length ? (
              <div className="space-y-1.5">
                {attachedGroups.map((group) => (
                  <div
                    key={group.id}
                    className="flex items-center gap-1 rounded-xl border border-brand-200 bg-brand-50/60 px-2 py-1.5"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[14px]">
                        {group.name}
                        {group.is_required ? (
                          <span className="ml-0.5 font-semibold text-danger-700" title="Required">
                            *<span className="sr-only">(required)</span>
                          </span>
                        ) : null}
                      </p>
                      <p className="truncate text-[11px] text-ink-muted">
                        {group.options.map((option) => option.label).join(", ") ||
                          "No items"}
                      </p>
                    </div>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Edit ${group.name}`}
                      title="Edit add-on"
                      className="h-9 w-9 min-h-9 min-w-9 shrink-0"
                      onClick={() => setAddonEditing(group)}
                    >
                      <Pencil className="h-4 w-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Remove ${group.name} from this item`}
                      title="Remove from this item"
                      className="h-9 w-9 min-h-9 min-w-9 shrink-0"
                      onClick={() => {
                        setModifiersDirty(true);
                        setModifierGroupIds((current) =>
                          current.filter((id) => id !== group.id),
                        );
                      }}
                    >
                      <X className="h-4 w-4" />
                    </Button>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-[13px] text-ink-secondary">
                Extras customers can add - an upgrade, an accessory, more time.
              </p>
            )}

            {addonEditing ? (
              <div className="spatial-card rounded-xl p-2.5">
                <div className="flex items-center justify-between gap-2 pb-1.5">
                  <p className="min-w-0 truncate text-[13px] font-medium text-ink-secondary">
                    {addonEditing === "new" ? "New add-on" : `Editing ${addonEditing.name}`}
                  </p>
                  <button
                    type="button"
                    aria-label="Close add-on editor"
                    title="Close"
                    onClick={() => setAddonEditing(null)}
                    className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-ink-secondary transition hover:bg-surface-subtle"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <AddonEditor
                  initial={addonEditing === "new" ? null : addonEditing}
                  gstEnabled={gstEnabled}
                  onCreated={(id) => {
                    setModifierGroupIds((current) => [...current, id]);
                    setModifiersDirty(true);
                  }}
                  onDone={() => setAddonEditing(null)}
                  onCancel={() => setAddonEditing(null)}
                />
              </div>
            ) : attachOpen ? (
              <div className="spatial-card space-y-1.5 rounded-xl p-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[13px] font-medium text-ink-secondary">
                    Attach add-ons
                  </p>
                  <button
                    type="button"
                    aria-label="Close add-on picker"
                    title="Close"
                    onClick={() => {
                      setAttachOpen(false);
                      setAttachSearch("");
                    }}
                    className="spatial-icon-key grid h-8 w-8 place-items-center rounded-full text-ink-secondary"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <TextInput
                  label="Find an add-on"
                  placeholder="Search by name"
                  value={attachSearch}
                  onChange={(event) => setAttachSearch(event.target.value)}
                />
                {availableGroups.length ? (
                  availableGroups.map((group) => (
                    <button
                      key={group.id}
                      type="button"
                      onClick={() => {
                        setModifiersDirty(true);
                        setModifierGroupIds((current) => [...current, group.id]);
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-1 py-1.5 text-left transition hover:bg-surface-subtle"
                    >
                      <Plus className="h-4 w-4 shrink-0 text-ink-muted" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[14px]">{group.name}</span>
                        <span className="block truncate text-[11px] text-ink-muted">
                          {group.options.map((option) => option.label).join(", ") ||
                            "No items"}
                        </span>
                      </span>
                    </button>
                  ))
                ) : (
                  <p className="px-1 text-[12px] text-ink-muted">
                    {(modifierGroups ?? []).length
                      ? "Every add-on is attached."
                      : "No add-ons yet."}
                  </p>
                )}
                <Button
                  variant="secondary"
                  className="w-full"
                  onClick={() => {
                    setAttachOpen(false);
                    setAttachSearch("");
                  }}
                >
                  Done
                </Button>
              </div>
            ) : (
              <div className="flex gap-2">
                {availableGroups.length ? (
                  <Button
                    variant="secondary"
                    className="flex-1"
                    onClick={() => setAttachOpen(true)}
                  >
                    Attach add-ons
                  </Button>
                ) : null}
                <Button
                  variant="secondary"
                  className="flex-1"
                  onClick={() => setAddonEditing("new")}
                >
                  New add-on
                </Button>
              </div>
            )}
          </details>




          {membership?.role !== "staff" ? (
            <details
              id="edit-sec-cost"
              open={!!openSections.cost}
              onToggle={(event) => { const open = event.currentTarget.open; setOpenSections((prev) => ({ ...prev, cost: open })); }}
              className={editSectionClass("cost")}
            >
              {editSectionHead("cost", "Buying cost", sectionDirty.cost, trackCost ? "On" : "Off")}
              <SwitchRow
                label="Track buying cost"
                hint="What each item, option and add-on costs you - powers profit."
                checked={trackCost}
                onChange={setTrackCost}
              />
              {trackCost ? (
                <>
                  <MoneyInput
                    label={copy.buyingCost}
                    formatIndian
                    value={form.cost_price}
                    onChange={(event) => update("cost_price", event.target.value)}
                  />
                  <p className="text-[13px] text-ink-secondary">
                    Only owners see this. It powers the profit estimate.
                  </p>
                  {combinations.length ? (
                    <div className="space-y-1.5">
                      <p className="text-[13px] font-medium text-ink-secondary">
                        Option costs
                      </p>
                      {combinations.map((options) => {
                        const key = variantKey(options);
                        const optionPrice = variants.rows[key]?.price
                          ? rupeesToPaise(variants.rows[key].price)
                          : null;
                        const optionCost = variantCosts[key]
                          ? rupeesToPaise(variantCosts[key])
                          : null;
                        const optionMargin =
                          optionPrice != null && optionCost != null
                            ? optionPrice - optionCost
                            : null;
                        return (
                          <div key={key} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                            <span className="min-w-0 flex-1 basis-full truncate text-[13px] text-ink-secondary sm:basis-auto">
                              {key || "Default"}
                            </span>
                            {optionMargin != null ? (
                              <span
                                className={cn(
                                  "shrink-0 text-[11px] tabular-nums sm:w-20 sm:text-right",
                                  optionMargin >= 0
                                    ? "text-positive-700"
                                    : "text-danger-700",
                                )}
                              >
                                {formatPaise(optionMargin)}
                              </span>
                            ) : null}
                            <div className="min-w-0 flex-1 sm:w-32 sm:flex-none">
                              <MoneyInput
                                aria-label={`Cost for ${key || "default"}`}
                                placeholder="0"
                                formatIndian
                                value={variantCosts[key] ?? ""}
                                onChange={(event) =>
                                  setVariantCosts((current) => ({
                                    ...current,
                                    [key]: event.target.value,
                                  }))
                                }
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : null}
                  {(modifierGroups ?? []).some(
                    (group) => modifierGroupIds.includes(group.id) && group.options.length,
                  ) ? (
                    <div className="space-y-1.5">
                      <p className="text-[13px] font-medium text-ink-secondary">
                        Add-on costs
                      </p>
                      {(modifierGroups ?? [])
                        .filter((group) => modifierGroupIds.includes(group.id))
                        .flatMap((group) =>
                          group.options.map((option) => ({ group, option })),
                        )
                        .map(({ group, option }) => (
                          <div key={option.id} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                            <span className="min-w-0 flex-1 basis-full truncate text-[13px] text-ink-secondary sm:basis-auto">
                              {group.name} · {option.label}
                            </span>
                            <div className="min-w-0 flex-1 sm:w-32 sm:flex-none">
                              <MoneyInput
                                aria-label={`Cost for ${option.label}`}
                                placeholder="0"
                                formatIndian
                                value={addonCosts[option.id] ?? ""}
                                onChange={(event) =>
                                  setAddonCosts((current) => ({
                                    ...current,
                                    [option.id]: event.target.value,
                                  }))
                                }
                              />
                            </div>
                          </div>
                        ))}
                      <p className="text-[12px] text-ink-muted">
                        Shared by every item using that add-on.
                      </p>
                    </div>
                  ) : null}
                  {pricePaise > 0 && costPaise > 0 ? (
                    <p
                      className={cn(
                        "rounded-xl px-3 py-2 text-[12px]",
                        marginPaise >= 0
                          ? "bg-positive-50 text-positive-700"
                          : "bg-danger-50 text-danger-700",
                      )}
                    >
                      You keep {formatPaise(Math.abs(marginPaise))} per unit
                      {marginPaise < 0 ? " loss" : ""} ·{" "}
                      {Math.round((marginPaise / pricePaise) * 100)}% of the price.
                    </p>
                  ) : null}
                </>
              ) : null}
            </details>
          ) : null}

          {error ? (
            <p className="spatial-banner rounded-xl bg-danger-50 border-danger-200 px-3 py-2 text-[13px] text-danger-700">{error}</p>
          ) : null}
          {editing ? (
            <>
              {isArchived ? (
                <div className="space-y-3 rounded-2xl border border-danger-200 bg-danger-50/50 p-4">
                  {editSectionHead("danger", "Danger zone", false, undefined, false)}
                  <Button
                    variant="ghost"
                    className="w-full text-danger-700"
                    leading={<Trash2 className="h-4 w-4" />}
                    disabled={busy}
                    onClick={() => setPendingDelete(true)}
                  >
                    Delete permanently
                  </Button>
                </div>
              ) : null}
              {pendingDelete ? (
                <div className="rounded-xl bg-danger-50 p-3 text-[13px] text-danger-700">
                  <p>
                    Delete “{form.name}” permanently? It is removed from the app for good.
                    {form.track_inventory && (detail?.stock_qty ?? 0) > 0
                      ? ` It still has ${detail?.stock_qty} in stock - the stock history is kept for your records.`
                      : ""}{" "}
                    Past bills and stock history stay intact. This cannot be undone.
                  </p>
                  <div className="mt-2 flex gap-2">
                    <Button
                      variant="secondary"
                      className="flex-1"
                      onClick={() => setPendingDelete(false)}
                    >
                      Keep item
                    </Button>
                    <Button
                      variant="danger"
                      className="flex-1"
                      loading={busy}
                      onClick={() => void destroy()}
                    >
                      Delete for good
                    </Button>
                  </div>
                </div>
              ) : null}
            </>
          ) : null}
        </div>
      )}
    </AdaptiveSheet>
  );
}

interface WorkspaceSettings {
  merchant?: {
    display_name?: string | null;
    feature_flags?: Record<string, unknown> | null;
  } | null;
  permissions?: string[];
  storefront?: {
    storefront_layout?: string | null;
    storefront_accent?: string | null;
    shop_notice?: string | null;
    banner_key?: string | null;
    banner_url?: string | null;
    logo_url?: string | null;
    tagline?: string | null;
    contact_name?: string | null;
    location_label?: string | null;
    description?: string | null;
    weekly_hours?: Record<string, unknown> | null;
    is_live?: boolean | null;
    away_until?: string | null;
    away_note?: string | null;
    show_hours?: boolean | null;
  } | null;
}

function useWorkspaceSettings(merchantId: string, enabled = true) {
  return useQuery({
    queryKey: ["settings", merchantId],
    enabled: Boolean(merchantId) && enabled,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data, error: apiError } = await api.GET("/api/v1/m/{merchant_id}/settings", {
        params: { path: { merchant_id: merchantId } },
      });
      if (apiError) throw apiError;
      return data as unknown as WorkspaceSettings;
    },
  });
}

/**
 * Curated storefront knobs only: list/grid, one of five accents, a one-line
 * notice and the cover banner. No page builder, no font picker, no hex wheel.
 */
function PageStyleSheet({
  open,
  onOpenChange,
  slug,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  slug: string;
}) {
  const { merchantId } = useWorkspace();
  const queryClient = useQueryClient();
  const bannerRef = useRef<HTMLInputElement>(null);
  const [layout, setLayout] = useState<"list" | "grid">("list");
  const [accent, setAccent] = useState<AccentPreset>("teal");
  const [notice, setNotice] = useState("");
  const [bannerKey, setBannerKey] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const settingsQuery = useWorkspaceSettings(merchantId, open);

  useEffect(() => {
    if (!open || !settingsQuery.data) return;
    const storefront = settingsQuery.data.storefront ?? {};
    setLayout(storefront.storefront_layout === "grid" ? "grid" : "list");
    setAccent((storefront.storefront_accent as AccentPreset | null) ?? "teal");
    setNotice(storefront.shop_notice ?? "");
    setBannerKey(storefront.banner_key ?? null);
    setError("");
  }, [open, settingsQuery.data]);

  const uploadBanner = async (file: File) => {
    setUploading(true);
    setError("");
    try {
      const { blob } = await compressImage(file);
      const { data: presign, error: presignError } = await api.POST(
        "/api/v1/m/{merchant_id}/catalog/presign",
        {
          params: { path: { merchant_id: merchantId } },
          body: {
            content_type: blob.type === "image/jpeg" ? "image/jpeg" : "image/webp",
            content_length: blob.size,
          },
        },
      );
      if (presignError || !presign) throw presignError ?? new Error("Upload unavailable");
      const target = presign as unknown as {
        upload_url: string;
        media_key: string;
        headers: Record<string, string>;
      };
      const put = await fetch(target.upload_url, {
        method: "PUT",
        headers: target.headers,
        body: blob,
      });
      if (!put.ok) throw new Error("Banner upload failed. Try again.");
      setBannerKey(target.media_key);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setUploading(false);
    }
  };

  const save = async () => {
    setBusy(true);
    setError("");
    try {
      const { error: apiError } = await api.PATCH(
        "/api/v1/m/{merchant_id}/storefront-appearance",
        {
          params: { path: { merchant_id: merchantId } },
          body: {
            storefront_layout: layout,
            storefront_accent: accent,
            shop_notice: notice.trim(),
            banner_key: bannerKey ?? "",
          },
        },
      );
      if (apiError) throw apiError;
      await queryClient.invalidateQueries({ queryKey: ["settings", merchantId] });
      onOpenChange(false);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AdaptiveSheet
      open={open}
      onOpenChange={onOpenChange}
      title="Look & feel"
      description="Three safe knobs. Your page stays fast and familiar."
      footer={
        <Button className="w-full" size="lg" loading={busy} onClick={() => void save()}>
          Save look
        </Button>
      }
    >
      <div className="space-y-4 pb-2">
        {slug ? (
          <a
            href={`/${slug}`}
            target="_blank"
            rel="noreferrer"
            className="flex h-11 items-center justify-center gap-2 rounded-xl border border-border-strong text-[15px] font-medium text-ink-secondary"
          >
            <ExternalLink className="h-4 w-4" /> Preview as customer
          </a>
        ) : null}

        <div>
          <p className="mb-1.5 text-[13px] font-medium text-ink-secondary">Layout</p>
          <div className="grid grid-cols-2 gap-2">
            {[
              { value: "list" as const, label: "List" },
              { value: "grid" as const, label: "2-Col Grid" },
            ].map((entry) => (
              <button
                key={entry.value}
                type="button"
                aria-pressed={layout === entry.value}
                onClick={() => setLayout(entry.value)}
                className={cn(
                  "min-h-11 rounded-xl border text-[15px] font-medium",
                  layout === entry.value
                    ? "border-brand-600 bg-brand-50 text-brand-700"
                    : "border-border-subtle bg-surface text-ink-secondary",
                )}
              >
                {entry.label}
              </button>
            ))}
          </div>
        </div>

        <div>
          <p className="mb-1.5 text-[13px] font-medium text-ink-secondary">Accent</p>
          <div className="flex flex-wrap gap-2">
            {ACCENT_PRESETS.map((entry) => (
              <button
                key={entry.value}
                type="button"
                aria-label={entry.label}
                aria-pressed={accent === entry.value}
                onClick={() => setAccent(entry.value)}
                className={cn(
                  "grid h-11 w-11 place-items-center rounded-full ring-offset-2",
                  accent === entry.value ? "ring-2 ring-ink-primary" : "ring-1 ring-border-subtle",
                )}
                style={{ backgroundColor: entry.color }}
              >
                {accent === entry.value ? <Check className="h-5 w-5 text-white" /> : null}
              </button>
            ))}
          </div>
        </div>

        <TextInput
          label="Shop notice"
          hint="one line, optional"
          maxLength={140}
          placeholder="Order cakes 24 hrs in advance"
          value={notice}
          onChange={(event) => setNotice(event.target.value)}
        />

        <div>
          <p className="mb-1.5 text-[13px] font-medium text-ink-secondary">Cover banner</p>
          {bannerKey ? (
            <div className="flex items-center gap-2">
              <span className="flex-1 truncate spatial-inset rounded-xl px-3 py-2 text-[13px] text-ink-secondary">
                {bannerKey}
              </span>
              <Button variant="secondary" onClick={() => setBannerKey(null)}>
                Remove
              </Button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => bannerRef.current?.click()}
              className="flex h-16 w-full items-center justify-center gap-2 rounded-xl spatial-inset border border-dashed border-border-strong bg-surface-subtle/50 text-[13px] text-ink-secondary"
            >
              {uploading ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <>
                  <ImagePlus className="h-5 w-5" /> Upload a wide banner
                </>
              )}
            </button>
          )}
          <input
            ref={bannerRef}
            type="file"
            accept="image/*"
            hidden
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void uploadBanner(file);
              event.target.value = "";
            }}
          />
        </div>

        {error ? (
          <p className="spatial-banner rounded-xl bg-danger-50 border-danger-200 px-3 py-2 text-[13px] text-danger-700">{error}</p>
        ) : null}
      </div>
    </AdaptiveSheet>
  );
}
