import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  ExternalLink,
  ImagePlus,
  Loader2,
  Lock,
  MessageCircle,
  Package,
  Palette,
  Pencil,
  Plus,
  Search,
  Share2,
  Star,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";

import { api, errorMessage, uploadHeaders } from "../../api/client";
import { useAuth } from "../../auth/AuthProvider";
import { AdaptiveSheet } from "../../components/ui/AdaptiveSheet";
import { AccordionSection } from "../../components/ui/AccordionSection";
import { Button } from "../../components/ui/Button";
import { PageHeader } from "../../components/ui/PageHeader";
import { MoneyInput, Select, TextArea, TextInput } from "../../components/ui/Field";
import { MoneyAmount } from "../../components/ui/MoneyAmount";
import { SectionTitle } from "../../components/ui/SectionTitle";
import { StatusBadge } from "../../components/ui/StatusBadge";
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
import { compressImage, compressOgThumb } from "../../lib/imageCompress";
import { rupeesToPaise, paiseToRupees, formatItemPriceLabel } from "../../lib/money";
import { cn } from "../../lib/utils";
import {
  useGstEnabled,
  useItems,
  useModifierGroups,
  useWorkspace,
  type ItemRow,
  type ModifierGroupListRow,
} from "./hooks";

export function ItemsPage() {
  const { merchantId } = useWorkspace();
  const { membership } = useAuth();
  const { data, isLoading } = useItems(merchantId);
  const [params, setParams] = useSearchParams();
  const addOpen = params.get("new") === "1";
  const setAddOpen = (open: boolean) => {
    const next = new URLSearchParams(params);
    if (open) next.set("new", "1");
    else next.delete("new");
    setParams(next, { replace: true });
  };
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("all");
  const [lowOnly, setLowOnly] = useState(false);
  const [editItem, setEditItem] = useState<ItemRow | null>(null);
  const [shareOpen, setShareOpen] = useState(false);
  const [styleOpen, setStyleOpen] = useState(false);
  const look = useWorkspaceSettings(merchantId);
  const [picked, setPicked] = useState<string[]>([]);
  const [pickTag, setPickTag] = useState("");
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
    ? buildCustomerMessage("storefront_picks_share", "en", {
        shop_name: membership?.display_name ?? "my shop",
        tag_label:
          { special: "Today's Special", new: "Just Added", picked: "Picked for You", offer: "Featured" }[
            pickTag
          ] ?? "Picked for you",
        items_summary: pickedItems.map((item) => item.name).join(", "),
        picks_url: highlightUrl,
      })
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

  const needle = search.trim().toLowerCase();
  const visibleItems = (data?.items ?? []).filter((item) => {
    if (category !== "all" && item.category_id !== category) return false;
    if (
      lowOnly &&
      !(item.track_stock && (item.is_out_of_stock || (item.stock_qty ?? 0) <= 5))
    )
      return false;
    return !needle || item.name.toLowerCase().includes(needle);
  });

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
            <Button leading={<Plus className="h-4 w-4" />} onClick={() => setAddOpen(true)}>
              Add Item
            </Button>
          </div>
        }
      />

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
          className="h-11 w-full appearance-none rounded-xl border border-border-strong bg-surface pl-9 pr-3 text-[15px] outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-200"
        />
      </div>

      {(categories.data ?? []).length > 0 ? (
        <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 pb-1">
          <button
            onClick={() => setLowOnly((value) => !value)}
            className={
              lowOnly
                ? "min-h-9 shrink-0 rounded-full bg-attention-50 px-3.5 text-[13px] font-medium text-attention-700 ring-1 ring-attention-200"
                : "min-h-9 shrink-0 rounded-full border border-border-subtle bg-surface px-3.5 text-[13px] text-ink-secondary"
            }
          >
            Low stock
          </button>
          {[{ id: "all", name: "All" }, ...(categories.data ?? [])].map((entry) => (
            <button
              key={entry.id}
              onClick={() => setCategory(entry.id)}
              className={
                category === entry.id
                  ? "min-h-9 shrink-0 rounded-full bg-brand-50 px-3.5 text-[13px] font-medium text-brand-700 ring-1 ring-brand-200"
                  : "min-h-9 shrink-0 rounded-full border border-border-subtle bg-surface px-3.5 text-[13px] text-ink-secondary"
              }
            >
              {entry.name}
            </button>
          ))}
        </div>
      ) : null}

      {isLoading ? <p className="text-sm text-ink-muted">Loading…</p> : null}

      {!isLoading && (data?.items.length ?? 0) === 0 ? (
        <div className="rounded-2xl border border-border-subtle bg-surface p-6 text-center shadow-card">
          <Package className="mx-auto mb-2 h-6 w-6 text-ink-muted" />
          <p className="text-base font-semibold">{copy.empty.items.title}</p>
          <p className="mt-1 text-[15px] text-ink-secondary">{copy.empty.items.body}</p>
          <Button className="mt-4" onClick={() => setAddOpen(true)}>
            {copy.empty.items.cta}
          </Button>
        </div>
      ) : null}

      {!isLoading && (data?.items.length ?? 0) > 0 && visibleItems.length === 0 ? (
        <div className="rounded-2xl border border-border-subtle bg-surface p-6 text-center shadow-card">
          <p className="text-base font-semibold">{copy.empty.search.title}</p>
          <p className="mt-1 text-[15px] text-ink-secondary">{copy.empty.search.body}</p>
          <Button
            variant="secondary"
            className="mt-4"
            onClick={() => {
              setSearch("");
              setCategory("all");
              setLowOnly(false);
            }}
          >
            {copy.empty.search.cta}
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
          />
        ))}
      </ul>

      {!isLoading && (data?.items.length ?? 0) > 0 ? (
        <button
          onClick={() => setAddOpen(true)}
          className="flex w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-border-strong bg-surface/60 px-3 py-4 text-[15px] font-medium text-ink-secondary transition-colors hover:bg-surface-subtle"
        >
          <Plus className="h-5 w-5" /> Add item
        </button>
      ) : null}

      <ItemSheet
        open={addOpen || editItem !== null}
        itemId={editItem?.id ?? null}
        onOpenChange={(open) => {
          if (open) return;
          setAddOpen(false);
          setEditItem(null);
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
        desktop="drawer"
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
                            ? "border-brand-600 bg-brand-600 text-white"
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
          </div>

          {highlightUrl ? (
            <p className="break-all rounded-xl bg-surface-subtle p-2 text-xs text-ink-secondary">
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
    </div>
  );
}

function ItemCard({
  item,
  onOpen,
  shopSlug,
  shopName,
}: {
  item: ItemRow;
  onOpen: (item: ItemRow) => void;
  shopSlug: string;
  shopName: string;
}) {
  const { merchantId } = useWorkspace();
  const queryClient = useQueryClient();
  const [pinning, setPinning] = useState(false);
  const itemUrl = shopSlug ? `${window.location.origin}/${shopSlug}/i/${item.slug}` : "";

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

  return (
    <li className="flex items-center gap-1 rounded-2xl border border-border-subtle bg-surface p-3 shadow-card transition-colors hover:border-border-strong">
      <button
        onClick={() => onOpen(item)}
        className="flex min-w-0 flex-1 items-center gap-3 text-left"
      >
        {item.primary_media_url ? (
          <img
            src={item.primary_media_url}
            alt=""
            className="h-12 w-12 shrink-0 rounded-xl object-cover"
          />
        ) : (
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-surface-subtle text-sm font-semibold text-ink-muted">
            {item.name.slice(0, 1).toUpperCase()}
          </span>
        )}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[15px] font-medium">{item.name}</span>
          <span className="mt-0.5 flex items-center gap-1.5">
            <span className="text-[13px] text-ink-secondary">
              {formatItemPriceLabel(item.pricing_mode, item.base_price_paise)}
            </span>
            {item.visibility !== "public" ? (
              <StatusBadge status={item.visibility} tone="neutral" />
            ) : null}
          </span>
        </span>
        {item.track_stock ? (
          <StatusBadge
            status={item.is_out_of_stock ? "out_of_stock" : "active"}
            label={item.is_out_of_stock ? "Out of Stock" : `${item.stock_qty ?? 0} in stock`}
            tone={item.is_out_of_stock ? "danger" : "positive"}
          />
        ) : null}
      </button>
      {itemUrl && item.visibility === "public" ? (
        <a
          href={waShareLink(
            `Check out ${item.name} at ${shopName}: ${itemUrl}`,
          )}
          target="_blank"
          rel="noreferrer"
          aria-label={`Share ${item.name} on WhatsApp`}
          className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-whatsapp-600 hover:bg-whatsapp-50"
        >
          <MessageCircle className="h-5 w-5" />
        </a>
      ) : null}
      <button
        type="button"
        aria-label={item.is_featured ? "Remove from Today's Special" : "Pin to Today's Special"}
        aria-pressed={item.is_featured}
        disabled={pinning}
        onClick={() => void toggleFeatured()}
        className="grid h-11 w-11 shrink-0 place-items-center rounded-full disabled:opacity-40"
      >
        <Star
          className={cn(
            "h-5 w-5",
            item.is_featured ? "fill-attention-200 text-attention-700" : "text-ink-muted",
          )}
        />
      </button>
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
  track_stock?: boolean;
  stock_qty?: number | null;
  low_stock_threshold?: number | null;
  is_out_of_stock?: boolean;
  tax_rate_bps?: number | null;
  hsn_sac_code?: string | null;
  is_tax_inclusive?: boolean;
  duration_mins?: number | null;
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
  }>;
  modifier_groups?: Array<{ id: string; name: string }>;
}

interface AddonOptionDraft {
  label: string;
  price: string;
}

interface AddonDraft {
  id: string | null;
  name: string;
  options: AddonOptionDraft[];
  required: boolean;
  multiple: boolean;
  maxSelect: string;
}

const emptyAddonDraft: AddonDraft = {
  id: null,
  name: "",
  options: [{ label: "", price: "" }],
  required: false,
  multiple: true,
  maxSelect: "",
};

const emptyItemForm = {
  name: "",
  price: "",
  pricing_mode: "fixed",
  is_featured: false,
  compare: "",
  category_id: "",
  visibility: "public",
  description: "",
  track_stock: false,
  stock_qty: "",
  low_stock: "",
  out_of_stock: false,
  cost_price: "",
  tax_rate: "",
  hsn: "",
  tax_inclusive: true,
  duration_mins: "",
};

/**
 * One sheet for both modes: `itemId` null creates, otherwise the full detail is
 * loaded and every field (GST, photos, variants, stock...) can be edited.
 */
function ItemSheet({
  open,
  itemId,
  onOpenChange,
  categories,
}: {
  open: boolean;
  itemId: string | null;
  onOpenChange: (open: boolean) => void;
  categories: Array<{ id: string; name: string }>;
}) {
  const { merchantId } = useWorkspace();
  const { membership } = useAuth();
  const gstEnabled = useGstEnabled(merchantId);
  const { data: modifierGroups } = useModifierGroups(merchantId, open);
  const queryClient = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);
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

  const [form, setForm] = useState(emptyItemForm);
  const [media, setMedia] = useState<Array<{ key: string; thumbKey?: string; url: string }>>([]);
  const [mediaDirty, setMediaDirty] = useState(false);
  const [variants, setVariants] = useState<VariantDraft>(emptyVariantDraft);
  const [variantsDirty, setVariantsDirty] = useState(false);
  const [modifierGroupIds, setModifierGroupIds] = useState<string[]>([]);
  const [modifiersDirty, setModifiersDirty] = useState(false);
  const [addonDraft, setAddonDraft] = useState<AddonDraft | null>(null);
  const [savingAddon, setSavingAddon] = useState(false);
  const [categoryFormOpen, setCategoryFormOpen] = useState(false);
  const [categoryName, setCategoryName] = useState("");
  const [creatingCategory, setCreatingCategory] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const MAX_PHOTOS = 4;

  useEffect(() => {
    if (!open) return;
    setError("");
    if (!editing) {
      setForm(emptyItemForm);
      setMedia([]);
      setMediaDirty(false);
      setVariants(emptyVariantDraft);
      setVariantsDirty(false);
      setModifierGroupIds([]);
      setModifiersDirty(false);
      setAddonDraft(null);
      return;
    }
    if (!detail) return;
    setForm({
      name: detail.name,
      price: detail.base_price_paise != null ? paiseToRupees(detail.base_price_paise) : "",
      pricing_mode: detail.pricing_mode ?? "fixed",
      is_featured: Boolean(detail.is_featured),
      compare:
        detail.compare_at_price_paise != null
          ? paiseToRupees(detail.compare_at_price_paise)
          : "",
      category_id: detail.category_id ?? "",
      visibility: detail.visibility,
      description: detail.description ?? "",
      track_stock: Boolean(detail.track_stock),
      stock_qty: detail.stock_qty != null ? String(detail.stock_qty) : "",
      low_stock:
        detail.low_stock_threshold != null ? String(detail.low_stock_threshold) : "",
      out_of_stock: Boolean(detail.is_out_of_stock),
      cost_price:
        detail.cost_price_paise != null ? paiseToRupees(detail.cost_price_paise) : "",
      tax_rate: detail.tax_rate_bps ? String(detail.tax_rate_bps / 100) : "",
      hsn: detail.hsn_sac_code ?? "",
      tax_inclusive: detail.is_tax_inclusive !== false,
      duration_mins: detail.duration_mins != null ? String(detail.duration_mins) : "",
    });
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
        price: variant.price_paise != null ? paiseToRupees(variant.price_paise) : "",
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
    setAddonDraft(null);
    // Re-seed when the sheet opens or the fetched detail arrives, never on a
    // background refetch of the same item.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, itemId, detail?.id]);

  const update = (key: keyof typeof form, value: string | boolean) =>
    setForm((current) => ({ ...current, [key]: value }));

  const variantCount = variantCombinations(parseVariantAxes(variants.axes)).length;

  const pickPhotos = async (files: File[]) => {
    setUploading(true);
    setError("");
    try {
      for (const file of files.slice(0, MAX_PHOTOS - media.length)) {
        const { blob } = await compressImage(file);
        const ogThumb = await compressOgThumb(file);
        const [{ data: presign, error: presignError }, { data: thumbPresign }] =
          await Promise.all([
            api.POST("/api/v1/m/{merchant_id}/catalog/presign", {
              params: { path: { merchant_id: merchantId } },
              body: { content_type: "image/webp", content_length: blob.size },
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
      setError(errorMessage(err));
    } finally {
      setUploading(false);
    }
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

  const startAddon = (group?: ModifierGroupListRow) => {
    setAddonDraft(
      group
        ? {
            id: group.id,
            name: group.name,
            options: group.options.length
              ? group.options.map((option) => ({
                  label: option.label,
                  price:
                    option.price_delta_paise != null
                      ? paiseToRupees(option.price_delta_paise)
                      : "",
                }))
              : [{ label: "", price: "" }],
            required: group.is_required,
            multiple: group.selection_type === "multiple",
            maxSelect: group.max_select ? String(group.max_select) : "",
          }
        : { ...emptyAddonDraft, options: [{ label: "", price: "" }] },
    );
  };

  const patchAddon = (patch: Partial<AddonDraft>) =>
    setAddonDraft((current) => (current ? { ...current, ...patch } : current));

  const saveAddon = async () => {
    if (!addonDraft) return;
    const name = addonDraft.name.trim();
    const options = addonDraft.options
      .map((option, index) => ({
        label: option.label.trim(),
        price_delta_paise: option.price ? rupeesToPaise(option.price) : 0,
        is_active: true,
        sort_order: index,
      }))
      .filter((option) => option.label);
    if (!name || options.length === 0) return;
    setSavingAddon(true);
    setError("");
    try {
      const body = {
        name,
        selection_type: (addonDraft.multiple ? "multiple" : "single") as
          | "multiple"
          | "single",
        is_required: addonDraft.required,
        min_select: addonDraft.required ? 1 : 0,
        max_select: addonDraft.multiple
          ? addonDraft.maxSelect
            ? Number(addonDraft.maxSelect)
            : options.length
          : 1,
        options,
      };
      if (addonDraft.id) {
        const { error: apiError } = await api.PATCH(
          "/api/v1/m/{merchant_id}/catalog/modifier-groups/{group_id}",
          {
            params: { path: { merchant_id: merchantId, group_id: addonDraft.id } },
            body,
          },
        );
        if (apiError) throw apiError;
      } else {
        const { data, error: apiError } = await api.POST(
          "/api/v1/m/{merchant_id}/catalog/modifier-groups",
          { params: { path: { merchant_id: merchantId } }, body },
        );
        if (apiError || !data) throw apiError ?? new Error("Could not create add-on group");
        setModifierGroupIds((current) => [
          ...current,
          (data as unknown as { id: string }).id,
        ]);
        setModifiersDirty(true);
      }
      setAddonDraft(null);
      await queryClient.invalidateQueries({ queryKey: ["modifier-groups", merchantId] });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSavingAddon(false);
    }
  };

  const deleteAddon = async () => {
    if (!addonDraft?.id) return;
    if (
      !window.confirm(
        `Delete "${addonDraft.name}"? It will be removed from every item using it.`,
      )
    ) {
      return;
    }
    setSavingAddon(true);
    setError("");
    try {
      const { error: apiError } = await api.DELETE(
        "/api/v1/m/{merchant_id}/catalog/modifier-groups/{group_id}",
        { params: { path: { merchant_id: merchantId, group_id: addonDraft.id } } },
      );
      if (apiError) throw apiError;
      setModifierGroupIds((current) => current.filter((id) => id !== addonDraft.id));
      setModifiersDirty(true);
      setAddonDraft(null);
      await queryClient.invalidateQueries({ queryKey: ["modifier-groups", merchantId] });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSavingAddon(false);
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
          form.pricing_mode === "on_request"
            ? null
            : form.price
              ? rupeesToPaise(form.price)
              : null,
        compare_at_price_paise: form.compare ? rupeesToPaise(form.compare) : null,
        category_id: form.category_id || null,
        visibility: form.visibility,
        is_featured: form.is_featured,
        description: form.description.trim() || null,
        track_stock: form.track_stock,
        stock_qty:
          form.track_stock && combinations.length === 0 && form.stock_qty
            ? Number(form.stock_qty)
            : undefined,
        low_stock_threshold: form.low_stock ? Number(form.low_stock) : null,
        is_out_of_stock: form.out_of_stock,
        scheduling_mode: form.duration_mins ? "exact_slot" : "none",
        duration_mins: form.duration_mins ? Number(form.duration_mins) : null,
      };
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
          item_type: "physical",
          billing_cycle: "one_time",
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
            form.track_stock && variants.rows[variantKey(options)]?.stock
              ? Number(variants.rows[variantKey(options)].stock)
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
      onOpenChange(false);
      await queryClient.invalidateQueries();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const archive = async () => {
    if (!itemId) return;
    if (!window.confirm(`Archive "${form.name}"? It disappears from your shop page.`)) return;
    setBusy(true);
    setError("");
    try {
      const { error: apiError } = await api.DELETE(
        "/api/v1/m/{merchant_id}/catalog/items/{item_id}",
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

  return (
    <AdaptiveSheet
      open={open}
      onOpenChange={onOpenChange}
      title={editing ? (detail?.name ?? "Edit item") : "Add Item"}
      description={
        editing
          ? "Changes appear on your shop page right away."
          : "Name and price are enough - everything else is optional."
      }
      desktop="drawer"
      footer={
        <Button className="w-full" size="lg" loading={busy} onClick={() => void submit()}>
          {editing ? "Save changes" : "Save Item"}
        </Button>
      }
    >
      {editing && detailQuery.isLoading ? (
        <p className="py-6 text-center text-sm text-ink-muted">Loading item…</p>
      ) : editing && detailQuery.isError ? (
        <p className="rounded-xl bg-danger-50 px-3 py-2 text-[13px] text-danger-700">
          {errorMessage(detailQuery.error)}
        </p>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            {media.map((photo) => (
              <div key={photo.key} className="relative h-16 w-16">
                <img src={photo.url} alt="" className="h-full w-full rounded-xl object-cover" />
                <button
                  type="button"
                  aria-label="Remove photo"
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
              <button
                type="button"
                aria-label={media.length ? "Add another photo" : "Add a photo"}
                onClick={() => fileRef.current?.click()}
                className="grid h-16 w-16 place-items-center rounded-xl border border-dashed border-border-strong bg-surface-subtle/50 text-ink-secondary"
              >
                {uploading ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <ImagePlus className="h-5 w-5" />
                )}
              </button>
            ) : null}
            {media.length === 0 ? (
              <p className="text-[13px] text-ink-muted">Add a photo (optional)</p>
            ) : null}
          </div>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            multiple
            hidden
            onChange={(event) => {
              const files = Array.from(event.target.files ?? []);
              if (files.length) void pickPhotos(files);
              event.target.value = "";
            }}
          />
          <TextInput
            label="Item name"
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
          <SectionTitle>Price</SectionTitle>
          <div
            role="group"
            aria-label="Pricing mode"
            className="flex gap-1 rounded-xl bg-surface-subtle p-1"
          >
            {[
              { value: "fixed", label: "Fixed" },
              { value: "starting_from", label: "Starts from" },
              { value: "on_request", label: "Ask for price" },
            ].map((entry) => (
              <button
                key={entry.value}
                type="button"
                aria-pressed={form.pricing_mode === entry.value}
                onClick={() => update("pricing_mode", entry.value)}
                className={cn(
                  "min-h-9 flex-1 rounded-lg px-2 text-[13px] font-medium transition-colors",
                  form.pricing_mode === entry.value
                    ? "bg-surface text-brand-700 shadow-card ring-1 ring-border-subtle"
                    : "text-ink-secondary",
                )}
              >
                {entry.label}
              </button>
            ))}
          </div>
          <div
            className={cn(
              "grid gap-2",
              form.pricing_mode !== "on_request" && "grid-cols-2",
            )}
          >
            {form.pricing_mode !== "on_request" ? (
              <MoneyInput
                label={form.pricing_mode === "starting_from" ? "Starting price" : "Price"}
                hint={form.pricing_mode === "starting_from" ? "estimate" : undefined}
                value={form.price}
                onChange={(event) => update("price", event.target.value)}
              />
            ) : null}
            <MoneyInput
              label="Compare at"
              hint="optional"
              value={form.compare}
              onChange={(event) => update("compare", event.target.value)}
            />
          </div>
          <SectionTitle>Shop page</SectionTitle>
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
            <option value="__new">＋ New category</option>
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
                />
              </div>
              <Button
                variant="secondary"
                loading={creatingCategory}
                disabled={!categoryName.trim()}
                onClick={() => void createCategory()}
              >
                Add
              </Button>
            </div>
          ) : null}
          <Select
            label="Visibility"
            value={form.visibility}
            onChange={(event) => update("visibility", event.target.value)}
          >
            <option value="public">Public - shown on your page</option>
            <option value="internal">Internal - only in your workspace</option>
          </Select>

          <label className="flex min-h-11 items-center justify-between gap-3 text-[15px]">
            <span className="min-w-0">
              Today's Special
              <span className="block text-[13px] text-ink-secondary">
                Pin to the top strip (max 3 items).
              </span>
            </span>
            <input
              type="checkbox"
              className="h-5 w-5 accent-[var(--color-brand-600)]"
              checked={form.is_featured}
              onChange={(event) => update("is_featured", event.target.checked)}
            />
          </label>

          <AccordionSection
            title="Options & variants"
            hint={variantCount ? `${variantCount} prices` : undefined}
          >
            <VariantEditor
              value={variants}
              onChange={(next) => {
                setVariants(next);
                setVariantsDirty(true);
              }}
              trackStock={form.track_stock}
            />
          </AccordionSection>

          <AccordionSection
            title="Add-ons"
            hint={
              modifierGroupIds.length ? `${modifierGroupIds.length} attached` : undefined
            }
          >
            {(modifierGroups ?? []).length === 0 && !addonDraft ? (
              <p className="text-[13px] text-ink-secondary">
                Reusable extras like “Extra cheese +₹30” or “Gift wrap +₹20”. Create a
                group once and attach it to any item.
              </p>
            ) : null}
            {(modifierGroups ?? []).map((group) => {
              const attached = modifierGroupIds.includes(group.id);
              return (
                <div
                  key={group.id}
                  className={cn(
                    "flex items-center gap-2 rounded-xl border px-2 py-1.5",
                    attached ? "border-brand-200 bg-brand-50/60" : "border-border-subtle",
                  )}
                >
                  <input
                    type="checkbox"
                    aria-label={`Attach ${group.name}`}
                    className="h-5 w-5 shrink-0 accent-[var(--color-brand-600)]"
                    checked={attached}
                    onChange={() => {
                      setModifiersDirty(true);
                      setModifierGroupIds((current) =>
                        attached
                          ? current.filter((id) => id !== group.id)
                          : [...current, group.id],
                      );
                    }}
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[14px]">{group.name}</p>
                    <p className="truncate text-[11px] text-ink-muted">
                      {group.options.map((option) => option.label).join(", ") ||
                        "No options"}
                      {group.is_required ? " · must choose" : ""}
                    </p>
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Edit ${group.name}`}
                    className="h-9 w-9 min-h-9 min-w-9 shrink-0"
                    onClick={() => startAddon(group)}
                  >
                    <Pencil className="h-4 w-4" />
                  </Button>
                </div>
              );
            })}
            {addonDraft ? (
              <div className="space-y-2 rounded-xl border border-border-subtle bg-surface p-2.5">
                <p className="text-[13px] font-medium text-ink-secondary">
                  {addonDraft.id ? "Edit add-on group" : "New add-on group"}
                  <span className="ml-1 font-normal text-ink-muted">
                    · shared by every attached item
                  </span>
                </p>
                <TextInput
                  label="Group name"
                  placeholder="Pizza extras"
                  value={addonDraft.name}
                  onChange={(event) => patchAddon({ name: event.target.value })}
                />
                <div className="space-y-1.5">
                  <p className="text-[13px] font-medium text-ink-secondary">
                    What can they add?
                  </p>
                  {addonDraft.options.map((option, index) => (
                    <div key={index} className="flex items-center gap-1.5">
                      <div className="min-w-0 flex-1">
                        <TextInput
                          aria-label={`Extra ${index + 1}`}
                          placeholder="Extra cheese"
                          className="h-10"
                          value={option.label}
                          onChange={(event) =>
                            patchAddon({
                              options: addonDraft.options.map((entry, entryIndex) =>
                                entryIndex === index
                                  ? { ...entry, label: event.target.value }
                                  : entry,
                              ),
                            })
                          }
                        />
                      </div>
                      <div className="w-24">
                        <MoneyInput
                          aria-label={`Price for extra ${index + 1}`}
                          placeholder="0"
                          className="h-10 pl-7 text-sm font-normal"
                          value={option.price}
                          onChange={(event) =>
                            patchAddon({
                              options: addonDraft.options.map((entry, entryIndex) =>
                                entryIndex === index
                                  ? { ...entry, price: event.target.value }
                                  : entry,
                              ),
                            })
                          }
                        />
                      </div>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label="Remove extra"
                        className="h-10 w-10 min-h-10 min-w-10 shrink-0"
                        disabled={addonDraft.options.length <= 1}
                        onClick={() =>
                          patchAddon({
                            options: addonDraft.options.filter(
                              (_, entryIndex) => entryIndex !== index,
                            ),
                          })
                        }
                      >
                        <X className="h-4 w-4" />
                      </Button>
                    </div>
                  ))}
                  <Button
                    variant="secondary"
                    className="w-full"
                    leading={<Plus className="h-4 w-4" />}
                    onClick={() =>
                      patchAddon({
                        options: [...addonDraft.options, { label: "", price: "" }],
                      })
                    }
                  >
                    Add another extra
                  </Button>
                </div>
                <label className="flex min-h-11 items-center justify-between gap-3 text-[14px]">
                  Can choose more than one
                  <input
                    type="checkbox"
                    className="h-5 w-5 accent-[var(--color-brand-600)]"
                    checked={addonDraft.multiple}
                    onChange={(event) => patchAddon({ multiple: event.target.checked })}
                  />
                </label>
                {addonDraft.multiple ? (
                  <TextInput
                    label="Most they can pick"
                    hint="blank = all"
                    inputMode="numeric"
                    value={addonDraft.maxSelect}
                    onChange={(event) => patchAddon({ maxSelect: event.target.value })}
                  />
                ) : null}
                <label className="flex min-h-11 items-center justify-between gap-3 text-[14px]">
                  Must choose one
                  <input
                    type="checkbox"
                    className="h-5 w-5 accent-[var(--color-brand-600)]"
                    checked={addonDraft.required}
                    onChange={(event) => patchAddon({ required: event.target.checked })}
                  />
                </label>
                <div className="flex gap-2">
                  {addonDraft.id ? (
                    <Button
                      variant="danger"
                      aria-label="Delete add-on group"
                      loading={savingAddon}
                      onClick={() => void deleteAddon()}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  ) : null}
                  <Button
                    variant="secondary"
                    className="flex-1"
                    onClick={() => setAddonDraft(null)}
                  >
                    Cancel
                  </Button>
                  <Button
                    className="flex-1"
                    loading={savingAddon}
                    disabled={
                      !addonDraft.name.trim() ||
                      !addonDraft.options.some((option) => option.label.trim())
                    }
                    onClick={() => void saveAddon()}
                  >
                    {addonDraft.id ? "Save" : "Create & attach"}
                  </Button>
                </div>
              </div>
            ) : (
              <Button
                variant="secondary"
                className="w-full"
                leading={<Plus className="h-4 w-4" />}
                onClick={() => startAddon()}
              >
                New add-on group
              </Button>
            )}
          </AccordionSection>

          <AccordionSection
            title="Bookings"
            hint={form.duration_mins ? `${form.duration_mins} min` : undefined}
          >
            <TextInput
              label="Duration (minutes)"
              hint="customers pick a time slot"
              inputMode="numeric"
              value={form.duration_mins}
              onChange={(event) => update("duration_mins", event.target.value)}
            />
          </AccordionSection>

          <p className="flex items-center gap-1.5 pt-1 text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
            <Lock className="h-3.5 w-3.5" /> Only you see these
          </p>

          <AccordionSection title="Stock" hint={form.track_stock ? "Tracked" : undefined}>
            <label className="flex min-h-11 items-center justify-between gap-3 text-[15px]">
              Track stock for this item
              <input
                type="checkbox"
                className="h-5 w-5 accent-[var(--color-brand-600)]"
                checked={form.track_stock}
                onChange={(event) => update("track_stock", event.target.checked)}
              />
            </label>
            {form.track_stock ? (
              <>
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
                <label className="flex min-h-11 items-center justify-between gap-3 text-[15px]">
                  Mark as out of stock
                  <input
                    type="checkbox"
                    className="h-5 w-5 accent-[var(--color-brand-600)]"
                    checked={form.out_of_stock}
                    onChange={(event) => update("out_of_stock", event.target.checked)}
                  />
                </label>
              </>
            ) : (
              <p className="text-[13px] text-ink-secondary">
                Turn on to get an out-of-stock badge on your shop page.
              </p>
            )}
          </AccordionSection>

          <AccordionSection
            title="GST & tax"
            hint={gstEnabled ? (form.tax_rate ? `${form.tax_rate}%` : "Not set") : "Off"}
          >
            {gstEnabled ? (
              <>
                <TextInput
                  label="GST rate (%)"
                  inputMode="decimal"
                  value={form.tax_rate}
                  onChange={(event) => update("tax_rate", event.target.value)}
                />
                <TextInput
                  label="HSN / SAC"
                  value={form.hsn}
                  onChange={(event) => update("hsn", event.target.value)}
                />
                <label className="flex min-h-11 items-center justify-between gap-3 text-[15px]">
                  Price includes GST
                  <input
                    type="checkbox"
                    className="h-5 w-5 accent-[var(--color-brand-600)]"
                    checked={form.tax_inclusive}
                    onChange={(event) => update("tax_inclusive", event.target.checked)}
                  />
                </label>
              </>
            ) : (
              <p className="text-[13px] text-ink-secondary">
                Turn on GST in Settings to add a tax rate and HSN code.
              </p>
            )}
          </AccordionSection>

          {membership?.role !== "staff" ? (
            <AccordionSection
              title="Buying cost"
              hint={form.cost_price ? `₹${form.cost_price}` : "For profit only"}
            >
              <MoneyInput
                label={copy.buyingCost}
                value={form.cost_price}
                onChange={(event) => update("cost_price", event.target.value)}
              />
              <p className="text-[13px] text-ink-secondary">
                Only owners see this. It powers the profit estimate.
              </p>
            </AccordionSection>
          ) : null}

          {error ? (
            <p className="rounded-xl bg-danger-50 px-3 py-2 text-[13px] text-danger-700">{error}</p>
          ) : null}
          {editing ? (
            <Button
              variant="ghost"
              className="w-full text-danger-700"
              leading={<Trash2 className="h-4 w-4" />}
              disabled={busy}
              onClick={() => void archive()}
            >
              Archive item
            </Button>
          ) : null}
        </div>
      )}
    </AdaptiveSheet>
  );
}

const ACCENT_PRESETS = [
  { value: "teal", label: "Teal", color: "#0F5C5C" },
  { value: "terracotta", label: "Terracotta", color: "#9A3412" },
  { value: "forest", label: "Forest", color: "#166534" },
  { value: "indigo", label: "Indigo", color: "#3730A3" },
  { value: "maroon", label: "Maroon", color: "#881337" },
] as const;

type AccentPreset = (typeof ACCENT_PRESETS)[number]["value"];

interface WorkspaceSettings {
  storefront?: {
    storefront_layout?: string | null;
    storefront_accent?: string | null;
    shop_notice?: string | null;
    banner_key?: string | null;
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
          body: { content_type: "image/webp", content_length: blob.size },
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
      desktop="drawer"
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
              <span className="flex-1 truncate rounded-xl bg-surface-subtle px-3 py-2 text-[13px] text-ink-secondary">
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
              className="flex h-16 w-full items-center justify-center gap-2 rounded-xl border border-dashed border-border-strong bg-surface-subtle/50 text-[13px] text-ink-secondary"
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
          <p className="rounded-xl bg-danger-50 px-3 py-2 text-[13px] text-danger-700">{error}</p>
        ) : null}
      </div>
    </AdaptiveSheet>
  );
}
