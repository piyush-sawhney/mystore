import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, ImagePlus, Package, Plus, Share2 } from "lucide-react";
import { useRef, useState } from "react";

import { api, errorMessage } from "../../api/client";
import { useAuth } from "../../auth/AuthProvider";
import { AdaptiveSheet } from "../../components/ui/AdaptiveSheet";
import { AccordionSection } from "../../components/ui/AccordionSection";
import { Button } from "../../components/ui/Button";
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
import { compressImage } from "../../lib/imageCompress";
import { rupeesToPaise } from "../../lib/money";
import { cn } from "../../lib/utils";
import { useItems, useWorkspace, type ItemRow } from "./hooks";

export function ItemsPage() {
  const { merchantId } = useWorkspace();
  const { membership } = useAuth();
  const { data, isLoading } = useItems(merchantId);
  const [addOpen, setAddOpen] = useState(false);
  const shopUrl = membership ? `${window.location.origin}/${membership.slug}` : "";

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

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between pt-2">
        <h1 className="text-xl font-semibold tracking-tight">Items</h1>
        <Button leading={<Plus className="h-4 w-4" />} onClick={() => setAddOpen(true)}>
          Add Item
        </Button>
      </div>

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
      </div>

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

      <ul className="space-y-2">
        {data?.items.map((item) => (
          <ItemCard key={item.id} item={item} />
        ))}
      </ul>

      <AddItemSheet
        open={addOpen}
        onOpenChange={setAddOpen}
        categories={categories.data ?? []}
      />
    </div>
  );
}

function ItemCard({ item }: { item: ItemRow }) {
  return (
    <li className="flex items-center gap-3 rounded-2xl border border-border-subtle bg-surface p-3 shadow-card">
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
      <div className="min-w-0 flex-1">
        <p className="truncate text-[15px] font-medium">{item.name}</p>
        <div className="mt-0.5 flex items-center gap-1.5">
          {item.base_price_paise != null ? (
            <MoneyAmount paise={item.base_price_paise} size="sm" tone="muted" />
          ) : (
            <span className="text-[13px] text-ink-secondary">On request</span>
          )}
          {item.visibility !== "public" ? (
            <StatusBadge status={item.visibility} tone="neutral" />
          ) : null}
        </div>
      </div>
      {item.track_stock ? (
        <StatusBadge
          status={item.is_out_of_stock ? "out_of_stock" : "active"}
          label={
            item.is_out_of_stock
              ? "Out of Stock"
              : `${item.stock_qty ?? 0} in stock`
          }
          tone={item.is_out_of_stock ? "danger" : "positive"}
        />
      ) : null}
    </li>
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
  const [mediaKey, setMediaKey] = useState<string | null>(null);
  const [mediaUrl, setMediaUrl] = useState<string | null>(null);
  const [variants, setVariants] = useState<VariantDraft>(emptyVariantDraft);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const update = (key: keyof typeof form, value: string | boolean) =>
    setForm((current) => ({ ...current, [key]: value }));

  const pickPhoto = async (file: File) => {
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
        public_url: string;
        headers: Record<string, string>;
      };
      const put = await fetch(target.upload_url, {
        method: "PUT",
        headers: target.headers,
        body: blob,
      });
      if (!put.ok) throw new Error("Photo upload failed. Try again.");
      setMediaKey(target.media_key);
      setMediaUrl(target.public_url);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setUploading(false);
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
          media: mediaKey ? [{ media_key: mediaKey, sort_order: 0 }] : [],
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
      setMediaKey(null);
      setMediaUrl(null);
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
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          className={cn(
            "flex h-24 w-full items-center justify-center gap-2 rounded-xl border border-dashed border-border-strong bg-surface-subtle/50 text-[13px] text-ink-secondary",
            mediaUrl && "border-solid bg-brand-50",
          )}
        >
          {mediaUrl ? (
            <img src={mediaUrl} alt="" className="h-24 w-full rounded-xl object-cover" />
          ) : uploading ? (
            "Uploading…"
          ) : (
            <>
              <ImagePlus className="h-5 w-5" /> Tap to add a photo
            </>
          )}
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          hidden
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void pickPhoto(file);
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
          onChange={(event) => update("category_id", event.target.value)}
        >
          <option value="">No category</option>
          {categories.map((category) => (
            <option key={category.id} value={category.id}>
              {category.name}
            </option>
          ))}
        </Select>

        <AccordionSection title="More details">
          <div className="rounded-xl border border-border-subtle p-3">
            <p className="mb-2 text-[15px] font-semibold">Options & variants</p>
            <VariantEditor
              value={variants}
              onChange={setVariants}
              trackStock={form.track_stock}
            />
          </div>
          <label className="flex items-center justify-between gap-2 text-[15px]">
            Track stock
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
          ) : null}
          <TextInput
            label="Duration (minutes)"
            hint="for bookings"
            inputMode="numeric"
            value={form.duration_mins}
            onChange={(event) => update("duration_mins", event.target.value)}
          />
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
          {membership?.role !== "staff" ? (
            <MoneyInput
              label={copy.buyingCost}
              value={form.cost_price}
              onChange={(event) => update("cost_price", event.target.value)}
            />
          ) : null}
        </AccordionSection>

        {error ? (
          <p className="rounded-xl bg-danger-50 px-3 py-2 text-[13px] text-danger-700">{error}</p>
        ) : null}
      </div>
    </AdaptiveSheet>
  );
}
