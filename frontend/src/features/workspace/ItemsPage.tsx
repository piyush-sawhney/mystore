import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  ExternalLink,
  ImagePlus,
  Loader2,
  MessageCircle,
  Package,
  Plus,
  Search,
  Share2,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";

import { api, errorMessage } from "../../api/client";
import { useAuth } from "../../auth/AuthProvider";
import { AdaptiveSheet } from "../../components/ui/AdaptiveSheet";
import { AccordionSection } from "../../components/ui/AccordionSection";
import { Button } from "../../components/ui/Button";
import { PageHeader } from "../../components/ui/PageHeader";
import { MoneyInput, Select, TextInput } from "../../components/ui/Field";
import { MoneyAmount } from "../../components/ui/MoneyAmount";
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
import { compressImage } from "../../lib/imageCompress";
import { rupeesToPaise } from "../../lib/money";
import { cn } from "../../lib/utils";
import { useItems, useGstEnabled, useWorkspace, type ItemRow } from "./hooks";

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
    <div className="space-y-3">
      <PageHeader
        title="Items"
        actions={
          <Button leading={<Plus className="h-4 w-4" />} onClick={() => setAddOpen(true)}>
            Add Item
          </Button>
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
          <ItemCard key={item.id} item={item} onOpen={setEditItem} />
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

      <AddItemSheet
        open={addOpen}
        onOpenChange={setAddOpen}
        categories={categories.data ?? []}
      />
      <EditItemSheet
        item={editItem}
        categories={categories.data ?? []}
        onClose={() => setEditItem(null)}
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
    </div>
  );
}

function ItemCard({ item, onOpen }: { item: ItemRow; onOpen: (item: ItemRow) => void }) {
  return (
    <li>
      <button
        onClick={() => onOpen(item)}
        className="flex w-full items-center gap-3 rounded-2xl border border-border-subtle bg-surface p-3 text-left shadow-card transition-colors hover:border-border-strong"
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
            {item.base_price_paise != null ? (
              <MoneyAmount paise={item.base_price_paise} size="sm" tone="muted" />
            ) : (
              <span className="text-[13px] text-ink-secondary">On request</span>
            )}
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
    </li>
  );
}

function EditItemSheet({
  item,
  categories,
  onClose,
}: {
  item: ItemRow | null;
  categories: Array<{ id: string; name: string }>;
  onClose: () => void;
}) {
  const { merchantId } = useWorkspace();
  const queryClient = useQueryClient();
  const [form, setForm] = useState({
    name: "",
    price: "",
    category_id: "",
    stock_qty: "",
    out_of_stock: false,
    visibility: "public",
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!item) return;
    setForm({
      name: item.name,
      price: item.base_price_paise != null ? String(item.base_price_paise / 100) : "",
      category_id: item.category_id ?? "",
      stock_qty: item.stock_qty != null ? String(item.stock_qty) : "",
      out_of_stock: item.is_out_of_stock,
      visibility: item.visibility,
    });
    setError("");
  }, [item]);

  const save = async () => {
    if (!item) return;
    setBusy(true);
    setError("");
    try {
      const { error: apiError } = await api.PATCH(
        "/api/v1/m/{merchant_id}/catalog/items/{item_id}",
        {
          params: { path: { merchant_id: merchantId, item_id: item.id } },
          body: {
            name: form.name.trim(),
            base_price_paise: form.price ? rupeesToPaise(form.price) : null,
            category_id: form.category_id || undefined,
            stock_qty: item.track_stock && form.stock_qty ? Number(form.stock_qty) : undefined,
            is_out_of_stock: form.out_of_stock,
            visibility: form.visibility as "public",
          },
        },
      );
      if (apiError) throw apiError;
      onClose();
      await queryClient.invalidateQueries();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const archive = async () => {
    if (!item) return;
    if (!window.confirm(`Archive "${item.name}"? It disappears from your shop page.`)) return;
    setBusy(true);
    setError("");
    try {
      const { error: apiError } = await api.DELETE(
        "/api/v1/m/{merchant_id}/catalog/items/{item_id}",
        { params: { path: { merchant_id: merchantId, item_id: item.id } } },
      );
      if (apiError) throw apiError;
      onClose();
      await queryClient.invalidateQueries();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AdaptiveSheet
      open={item !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={item?.name ?? "Item"}
      description="Changes appear on your shop page right away."
      footer={
        <Button className="w-full" size="lg" loading={busy} onClick={() => void save()}>
          Save changes
        </Button>
      }
    >
      <div className="space-y-3">
        <TextInput
          label="Item name"
          value={form.name}
          onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))}
        />
        <MoneyInput
          label="Price"
          hint="blank = ask for price"
          value={form.price}
          onChange={(event) => setForm((current) => ({ ...current, price: event.target.value }))}
        />
        <Select
          label="Category"
          value={form.category_id}
          onChange={(event) =>
            setForm((current) => ({ ...current, category_id: event.target.value }))
          }
        >
          <option value="">No category</option>
          {categories.map((category) => (
            <option key={category.id} value={category.id}>
              {category.name}
            </option>
          ))}
        </Select>
        <Select
          label="Visibility"
          value={form.visibility}
          onChange={(event) =>
            setForm((current) => ({ ...current, visibility: event.target.value }))
          }
        >
          <option value="public">Public - shown on your page</option>
          <option value="internal">Internal - only in your workspace</option>
        </Select>
        {item?.track_stock ? (
          <>
            <TextInput
              label="Stock quantity"
              inputMode="numeric"
              value={form.stock_qty}
              onChange={(event) =>
                setForm((current) => ({ ...current, stock_qty: event.target.value }))
              }
            />
            <label className="flex items-center justify-between gap-2 text-[15px]">
              Mark as out of stock
              <input
                type="checkbox"
                className="h-5 w-5 accent-[var(--color-brand-600)]"
                checked={form.out_of_stock}
                onChange={(event) =>
                  setForm((current) => ({ ...current, out_of_stock: event.target.checked }))
                }
              />
            </label>
          </>
        ) : null}
        {error ? (
          <p className="rounded-xl bg-danger-50 px-3 py-2 text-[13px] text-danger-700">{error}</p>
        ) : null}
        <Button variant="danger" className="w-full" disabled={busy} onClick={() => void archive()}>
          Archive item
        </Button>
      </div>
    </AdaptiveSheet>
  );
}

function AddItemSheet({
  open,
  onOpenChange,
  categories,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  categories: Array<{ id: string; name: string }>;
}) {
  const { merchantId } = useWorkspace();
  const { membership } = useAuth();
  const gstEnabled = useGstEnabled(merchantId);
  const queryClient = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);
  const [form, setForm] = useState({
    name: "",
    price: "",
    category_id: "",
    track_stock: false,
    stock_qty: "",
    cost_price: "",
    tax_rate: "",
    hsn: "",
    duration_mins: "",
  });
  const [media, setMedia] = useState<Array<{ key: string; url: string }>>([]);
  const [variants, setVariants] = useState<VariantDraft>(emptyVariantDraft);
  const [categoryFormOpen, setCategoryFormOpen] = useState(false);
  const [categoryName, setCategoryName] = useState("");
  const [creatingCategory, setCreatingCategory] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const MAX_PHOTOS = 4;

  const update = (key: keyof typeof form, value: string | boolean) =>
    setForm((current) => ({ ...current, [key]: value }));

  const variantCount = variantCombinations(parseVariantAxes(variants.axes)).length;

  const pickPhotos = async (files: File[]) => {
    setUploading(true);
    setError("");
    try {
      for (const file of files.slice(0, MAX_PHOTOS - media.length)) {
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
          public_url: string;
          headers: Record<string, string>;
        };
        const put = await fetch(target.upload_url, {
          method: "PUT",
          headers: target.headers,
          body: blob,
        });
        if (!put.ok) throw new Error("Photo upload failed. Try again.");
        setMedia((current) =>
          [...current, { key: target.media_key, url: target.public_url }].slice(0, MAX_PHOTOS),
        );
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

  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      const axes = parseVariantAxes(variants.axes);
      const combinations = variantCombinations(axes);
      const { error: apiError } = await api.POST("/api/v1/m/{merchant_id}/catalog/items", {
        params: { path: { merchant_id: merchantId } },
        body: {
          name: form.name.trim(),
          visibility: "public",
          is_featured: false,
          sort_order: 0,
          item_type: "physical",
          pricing_mode: "fixed",
          billing_cycle: "one_time",
          min_order_qty: 1,
          qty_step: 1,
          is_out_of_stock: false,
          buffer_mins: 0,
          max_bookings_per_slot: 1,
          is_tax_inclusive: true,
          base_price_paise: form.price ? rupeesToPaise(form.price) : null,
          category_id: form.category_id || null,
          track_stock: form.track_stock,
          stock_qty:
            form.track_stock && combinations.length === 0 && form.stock_qty
              ? Number(form.stock_qty)
              : null,
          cost_price_paise:
            form.cost_price && membership?.role !== "staff" ? rupeesToPaise(form.cost_price) : null,
          tax_rate_bps: form.tax_rate ? Math.round(Number(form.tax_rate) * 100) : null,
          hsn_sac_code: form.hsn || null,
          scheduling_mode: form.duration_mins ? "exact_slot" : "none",
          duration_mins: form.duration_mins ? Number(form.duration_mins) : null,
          media: media.map((photo, index) => ({ media_key: photo.key, sort_order: index })),
          variant_options: axes,
          variants: combinations.map((options, index) => ({
            option1: options[0],
            option2: options[1] ?? null,
            option3: options[2] ?? null,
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
          })),
        },
      });
      if (apiError) throw apiError;
      setForm({
        name: "",
        price: "",
        category_id: "",
        track_stock: false,
        stock_qty: "",
        cost_price: "",
        tax_rate: "",
        hsn: "",
        duration_mins: "",
      });
      setMedia([]);
      setVariants(emptyVariantDraft);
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
      title="Add Item"
      footer={
        <Button className="w-full" size="lg" loading={busy} onClick={() => void submit()}>
          Save Item
        </Button>
      }
    >
      <div className="space-y-3">
        {media.length === 0 ? (
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="flex h-24 w-full items-center justify-center gap-2 rounded-xl border border-dashed border-border-strong bg-surface-subtle/50 text-[13px] text-ink-secondary"
          >
            {uploading ? (
              "Uploading…"
            ) : (
              <>
                <ImagePlus className="h-5 w-5" /> Tap to add a photo
              </>
            )}
          </button>
        ) : (
          <div className="grid grid-cols-4 gap-2">
            {media.map((photo) => (
              <div key={photo.key} className="relative aspect-square">
                <img src={photo.url} alt="" className="h-full w-full rounded-xl object-cover" />
                <button
                  type="button"
                  aria-label="Remove photo"
                  onClick={() =>
                    setMedia((current) => current.filter((entry) => entry.key !== photo.key))
                  }
                  className="absolute -right-1 -top-1 grid h-6 w-6 place-items-center rounded-full bg-ink-primary text-ink-inverse"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
            {media.length < MAX_PHOTOS ? (
              <button
                type="button"
                aria-label="Add another photo"
                onClick={() => fileRef.current?.click()}
                className="grid aspect-square place-items-center rounded-xl border border-dashed border-border-strong bg-surface-subtle/50 text-ink-secondary"
              >
                {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-5 w-5" />}
              </button>
            ) : null}
          </div>
        )}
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
          autoFocus
          value={form.name}
          onChange={(event) => update("name", event.target.value)}
        />
        <MoneyInput
          label="Price"
          value={form.price}
          onChange={(event) => update("price", event.target.value)}
        />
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

        <AccordionSection
          title="Options & variants"
          hint={variantCount ? `${variantCount} prices` : undefined}
        >
          <VariantEditor
            value={variants}
            onChange={setVariants}
            trackStock={form.track_stock}
          />
        </AccordionSection>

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
            <TextInput
              label="Stock quantity"
              inputMode="numeric"
              value={form.stock_qty}
              onChange={(event) => update("stock_qty", event.target.value)}
            />
          ) : (
            <p className="text-[13px] text-ink-secondary">
              Turn on to get an out-of-stock badge on your shop page.
            </p>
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
      </div>
    </AdaptiveSheet>
  );
}
