import { useQueryClient } from "@tanstack/react-query";
import {
  Archive,
  Camera,
  Check,
  Clock,
  Loader2,
  MapPin,
  Package,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Share2,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

import { api, errorMessage, uploadHeaders } from "../../api/client";
import { useAuth } from "../../auth/AuthProvider";
import { compressImage } from "../../lib/imageCompress";
import { cn, formatDate, initials } from "../../lib/utils";
import { setParam, useWorkspaceParams } from "../../lib/workspaceParams";
import {
  ACCENT_PRESETS,
  DAY_KEYS,
  ItemCard,
  SfChip,
  SfPrice,
  displayPrice,
  hoursByDay,
  type StoreItem,
} from "../storefront/shopUi";
import { SwitchRow } from "../../components/ui/Switches";
import { useWorkspace, type ItemRow } from "./hooks";
import { WeekHoursEditor } from "./settings/WeekHoursEditor";
import { normalizeWeeklyHours, type DayHours } from "./settings/hours";

/** The subset of the storefront settings row the shop view renders. */
export interface ShopLook {
  storefront_layout?: string | null;
  storefront_accent?: string | null;
  shop_notice?: string | null;
  tagline?: string | null;
  contact_name?: string | null;
  location_label?: string | null;
  description?: string | null;
  weekly_hours?: Record<string, unknown> | null;
  is_live?: boolean | null;
  accepting_orders?: boolean | null;
  away_until?: string | null;
  away_note?: string | null;
  show_hours?: boolean | null;
  logo_url?: string | null;
  banner_url?: string | null;
  links?: Array<{ label: string; url: string }> | null;
}

interface ShopDraft {
  name: string;
  tagline: string;
  description: string;
  notice: string;
  location: string;
}

/**
 * The merchant's shop page rendered exactly like the customer storefront.
 * Everything visible on the page can be edited from here: item cards open the
 * item editor, and "Edit shop" turns the header text, images, notice, status,
 * layout, accent, hours and categories into in-place controls.
 */
export function ShopView({
  shopName,
  items,
  categories,
  look,
  onAdd,
  onEdit,
  onArchive,
  onRestore,
  onShare,
  busyItemId,
  loading = false,
  canEditShop = false,
}: {
  shopName: string;
  items: ItemRow[];
  categories: Array<{ id: string; name: string }>;
  look: ShopLook | null;
  onAdd: (categoryId?: string) => void;
  onEdit: (item: ItemRow) => void;
  onArchive: (item: ItemRow) => void;
  onRestore: (item: ItemRow) => void;
  onShare: (item: ItemRow) => void;
  busyItemId?: string | null;
  loading?: boolean;
  canEditShop?: boolean;
}) {
  const { merchantId } = useWorkspace();
  const { params, update } = useWorkspaceParams();
  const { reload } = useAuth();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("all");
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<ShopDraft>({
    name: shopName,
    tagline: "",
    description: "",
    notice: "",
    location: "",
  });
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState<"logo" | "banner" | null>(null);
  const [editError, setEditError] = useState("");
  const [categoryDrafts, setCategoryDrafts] = useState<Record<string, string>>({});
  const [newCategory, setNewCategory] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [categoryBusy, setCategoryBusy] = useState<string | null>(null);
  const [hoursDraft, setHoursDraft] = useState<Record<string, DayHours>>({});
  const [linksDraft, setLinksDraft] = useState<Array<{ label: string; url: string }>>([]);
  const editShopParam = params.get("shopEdit");

  useEffect(() => {
    if (editShopParam !== "1") return;
    setEditing(true);
    update((next) => setParam(next, "shopEdit", null));
  }, [editShopParam, update]);

  const logoRef = useRef<HTMLInputElement>(null);
  const bannerRef = useRef<HTMLInputElement>(null);

  const shop = look ?? {};
  const isGrid = (shop.storefront_layout ?? "list") === "grid";
  const hoursMap = hoursByDay(shop.weekly_hours ?? null);
  const hoursToday = hoursMap[DAY_KEYS[new Date().getDay()]] ?? null;
  const away = Boolean(shop.away_until && new Date(shop.away_until) > new Date());
  const isLive = shop.is_live !== false;
  const closed = !isLive || away;
  const acceptingOrders = isLive && shop.accepting_orders !== false;
  const notice = shop.shop_notice;
  const activeCategoryName =
    category === "all" ? null : (categories.find((entry) => entry.id === category)?.name ?? null);

  const needle = search.trim().toLowerCase();
  const visible = items.filter((item) => {
    if (category !== "all" && item.category_id !== category) return false;
    if (needle && !`${item.name} ${item.description ?? ""}`.toLowerCase().includes(needle))
      return false;
    return true;
  });
  // Storefront ordering: featured first, archived last.
  const rank = (item: ItemRow) =>
    item.visibility === "archived" ? 2 : item.is_featured ? 0 : 1;
  const ordered = [...visible].sort((left, right) => rank(left) - rank(right));
  const featured = items
    .filter((item) => item.is_featured && item.visibility === "public")
    .slice(0, 8);

  const startEditing = () => {
    setDraft({
      name: shopName,
      tagline: shop.tagline ?? "",
      description: shop.description ?? "",
      notice: shop.shop_notice ?? "",
      location: shop.location_label ?? "",
    });
    setCategoryDrafts(
      Object.fromEntries(categories.map((entry) => [entry.id, entry.name])),
    );
    setHoursDraft(normalizeWeeklyHours(shop.weekly_hours));
    setLinksDraft((shop.links ?? []).map((link) => ({ ...link })));
    setEditError("");
    setEditing(true);
  };

  const refreshSettings = () =>
    queryClient.invalidateQueries({ queryKey: ["settings", merchantId] });

  /** Save one or more storefront fields right away (status, layout, accent...). */
  const saveStorefront = async (patch: Record<string, unknown>) => {
    setEditError("");
    try {
      const { error } = await api.PATCH("/api/v1/m/{merchant_id}/settings", {
        params: { path: { merchant_id: merchantId } },
        body: { storefront: patch } as never,
      });
      if (error) throw error;
      await refreshSettings();
    } catch (err) {
      setEditError(errorMessage(err));
    }
  };

  const saveDetails = async () => {
    setSaving(true);
    setEditError("");
    try {
      const storefront: Record<string, unknown> = {};
      if (draft.tagline.trim() !== (shop.tagline ?? ""))
        storefront.tagline = draft.tagline.trim();
      if (draft.description.trim() !== (shop.description ?? ""))
        storefront.description = draft.description.trim();
      if (draft.notice.trim() !== (shop.shop_notice ?? ""))
        storefront.shop_notice = draft.notice.trim();
      if (draft.location.trim() !== (shop.location_label ?? ""))
        storefront.location_label = draft.location.trim();
      if (
        JSON.stringify(hoursDraft) !== JSON.stringify(normalizeWeeklyHours(shop.weekly_hours))
      )
        storefront.weekly_hours = hoursDraft;
      const links = cleanLinks(linksDraft);
      if (JSON.stringify(links) !== JSON.stringify(cleanLinks(shop.links))) {
        storefront.links = links;
      }
      const name = draft.name.trim();
      const merchant = name && name !== shopName ? { display_name: name } : null;
      if (merchant || Object.keys(storefront).length) {
        const { error } = await api.PATCH("/api/v1/m/{merchant_id}/settings", {
          params: { path: { merchant_id: merchantId } },
          body: {
            ...(merchant ? { merchant } : {}),
            ...(Object.keys(storefront).length ? { storefront } : {}),
          } as never,
        });
        if (error) throw error;
      }
      await refreshSettings();
      if (merchant) void reload();
      setEditing(false);
    } catch (err) {
      setEditError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const uploadImage = async (kind: "logo" | "banner", file: File) => {
    setUploading(kind);
    setEditError("");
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
        headers: uploadHeaders(target.upload_url, target.headers),
        body: blob,
      });
      if (!put.ok) throw new Error("Upload failed. Try again.");
      const { error } = await api.PATCH("/api/v1/m/{merchant_id}/settings", {
        params: { path: { merchant_id: merchantId } },
        body: {
          storefront:
            kind === "logo"
              ? { logo_key: target.media_key }
              : { banner_key: target.media_key },
        },
      });
      if (error) throw error;
      await refreshSettings();
    } catch (err) {
      setEditError(errorMessage(err));
    } finally {
      setUploading(null);
    }
  };

  const renameCategory = async (id: string) => {
    const name = (categoryDrafts[id] ?? "").trim();
    const current = categories.find((entry) => entry.id === id)?.name;
    if (!name || name === current) return;
    setCategoryBusy(id);
    setEditError("");
    try {
      const { error } = await api.PATCH(
        "/api/v1/m/{merchant_id}/catalog/categories/{category_id}",
        {
          params: { path: { merchant_id: merchantId, category_id: id } },
          body: { name },
        },
      );
      if (error) throw error;
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["categories", merchantId] }),
        queryClient.invalidateQueries({ queryKey: ["items", merchantId] }),
      ]);
    } catch (err) {
      setEditError(errorMessage(err));
    } finally {
      setCategoryBusy(null);
    }
  };

  const deleteCategory = async (id: string) => {
    setConfirmDeleteId(null);
    setCategoryBusy(id);
    setEditError("");
    try {
      const { error } = await api.DELETE(
        "/api/v1/m/{merchant_id}/catalog/categories/{category_id}",
        { params: { path: { merchant_id: merchantId, category_id: id } } },
      );
      if (error) throw error;
      if (category === id) setCategory("all");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["categories", merchantId] }),
        queryClient.invalidateQueries({ queryKey: ["items", merchantId] }),
      ]);
    } catch (err) {
      setEditError(errorMessage(err));
    } finally {
      setCategoryBusy(null);
    }
  };

  const addCategory = async () => {
    const name = newCategory.trim();
    if (!name) return;
    setCategoryBusy("new");
    setEditError("");
    try {
      const { error } = await api.POST("/api/v1/m/{merchant_id}/catalog/categories", {
        params: { path: { merchant_id: merchantId } },
        body: { name, sort_order: 0, is_active: true },
      });
      if (error) throw error;
      setNewCategory("");
      await queryClient.invalidateQueries({ queryKey: ["categories", merchantId] });
    } catch (err) {
      setEditError(errorMessage(err));
    } finally {
      setCategoryBusy(null);
    }
  };

  const itemCount = (categoryId: string) =>
    items.filter((item) => item.category_id === categoryId).length;

  const addItemTo = () => onAdd(category === "all" ? undefined : category);

  return (
    <div
      data-accent={shop.storefront_accent ?? "teal"}
      className="-mx-4 -mt-3 min-h-[70dvh] bg-sf-surface px-4 pb-24 font-sans text-sf-on-surface md:-mx-8 md:px-8"
    >
      <div className="sticky top-0 z-20 -mx-4 flex items-center justify-between gap-2 bg-sf-surface/95 px-4 py-2 backdrop-blur md:-mx-8 md:px-8">
        <span className="text-[12px] font-semibold uppercase tracking-wide text-sf-outline">
          {editing ? "Editing shop" : "Shop preview"}
        </span>
        {editing ? (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setEditing(false)}
              className="h-9 rounded-full px-3 text-[13px] font-medium text-sf-on-surface-variant transition hover:bg-sf-surface-container-low"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void saveDetails()}
              className="inline-flex h-9 items-center gap-1.5 rounded-full bg-sf-primary px-4 text-[13px] font-semibold text-sf-on-primary transition disabled:opacity-50"
            >
              {saving ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Check className="h-4 w-4" />
              )}
              Save
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={startEditing}
            disabled={!look || !canEditShop}
            title={canEditShop ? "Edit your shop page" : "You don't have permission to edit the shop"}
            className="inline-flex h-9 items-center gap-1.5 rounded-full bg-sf-surface-container-low px-3 text-[13px] font-medium text-sf-on-surface-variant transition hover:bg-sf-surface-container disabled:opacity-40"
          >
            <Pencil className="h-3.5 w-3.5" /> Edit shop
          </button>
        )}
      </div>

      <div className="mx-auto mt-2 max-w-2xl">
        {editError ? (
          <p className="mb-2 rounded-sf-sm bg-sf-error-container px-3 py-2 text-[13px] text-sf-on-error-container">
            {editError}
          </p>
        ) : null}

        <div className="flex items-center gap-3">
          <div className="relative shrink-0">
            <button
              type="button"
              disabled={!editing || uploading === "logo"}
              aria-label={editing ? "Change shop logo" : undefined}
              title={editing ? "Change logo" : undefined}
              onClick={() => logoRef.current?.click()}
              className="relative grid h-12 w-12 place-items-center overflow-hidden rounded-full bg-sf-primary text-base font-semibold text-sf-on-primary"
            >
              {shop.logo_url ? (
                <img src={shop.logo_url} alt="" className="h-full w-full object-cover" />
              ) : (
                <span>{initials(shopName)}</span>
              )}
              {editing ? (
                <span className="absolute inset-0 grid place-items-center bg-black/45 text-white">
                  {uploading === "logo" ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Camera className="h-4 w-4" />
                  )}
                </span>
              ) : null}
            </button>
            {editing && shop.logo_url ? (
              <button
                type="button"
                aria-label="Remove logo"
                title="Remove logo"
                onClick={() => void saveStorefront({ logo_key: "" })}
                className="absolute -right-1 -top-1 z-10 grid h-5 w-5 place-items-center rounded-full bg-black/70 text-white"
              >
                <X className="h-3 w-3" />
              </button>
            ) : null}
          </div>
          <input
            ref={logoRef}
            type="file"
            accept="image/*"
            hidden
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void uploadImage("logo", file);
              event.target.value = "";
            }}
          />
          <div className="min-w-0 flex-1">
            <p className="text-[13px] leading-none text-sf-on-surface-variant">Welcome to</p>
            {editing ? (
              <input
                value={draft.name}
                maxLength={120}
                onChange={(event) =>
                  setDraft((current) => ({ ...current, name: event.target.value }))
                }
                aria-label="Shop name"
                className="mt-1 w-full border-b border-sf-outline-variant/50 bg-transparent font-display text-[30px] font-semibold leading-none tracking-[-0.02em] outline-none focus:border-sf-primary"
              />
            ) : (
              <h1 className="mt-1 truncate font-display text-[30px] font-semibold leading-none tracking-[-0.02em]">
                {shopName}
              </h1>
            )}
          </div>
        </div>

        {editing ? (
          <input
            value={draft.tagline}
            maxLength={160}
            placeholder="Short tagline"
            aria-label="Tagline"
            onChange={(event) =>
              setDraft((current) => ({ ...current, tagline: event.target.value }))
            }
            className="mt-2 w-full rounded-sf-sm bg-sf-surface-container-low px-3 py-2 text-[14px] outline-none focus:ring-2 focus:ring-sf-primary/20"
          />
        ) : (
          <p className="mt-2 line-clamp-2 text-[14px] leading-snug text-sf-on-surface-variant">
            {shop.tagline || shop.contact_name || "Your neighbourhood shop"}
          </p>
        )}

        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-sf-on-surface-variant">
          <span
            className={cn(
              "inline-flex items-center gap-1.5 font-semibold",
              closed || !acceptingOrders ? "text-sf-error" : "text-sf-primary",
            )}
          >
            <span
              className={cn(
                "h-1.5 w-1.5 rounded-full",
                closed || !acceptingOrders ? "bg-sf-error" : "bg-sf-primary",
              )}
            />
            {closed ? "Closed" : acceptingOrders ? "Taking orders" : "Not taking orders"}
          </span>
          {shop.show_hours !== false && hoursToday ? (
            <span className="inline-flex items-center gap-1">
              <Clock className="h-3.5 w-3.5 shrink-0" /> Today {hoursToday}
            </span>
          ) : null}
          {editing ? (
            <span className="inline-flex min-w-0 flex-1 items-center gap-1 text-sf-outline">
              <MapPin className="h-3.5 w-3.5 shrink-0" />
              <input
                value={draft.location}
                maxLength={120}
                placeholder="Locality shown to customers"
                aria-label="Location label"
                onChange={(event) =>
                  setDraft((current) => ({ ...current, location: event.target.value }))
                }
                className="min-w-0 flex-1 rounded-sf-sm bg-sf-surface-container-low px-2 py-1 text-[12px] outline-none focus:ring-2 focus:ring-sf-primary/20"
              />
            </span>
          ) : shop.location_label ? (
            <span className="inline-flex min-w-0 items-center gap-1">
              <MapPin className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{shop.location_label}</span>
            </span>
          ) : null}
        </div>

        {shop.banner_url || editing ? (
          <div className="relative mt-3 overflow-hidden rounded-sf-lg">
            {shop.banner_url ? (
              <img src={shop.banner_url} alt="" className="h-36 w-full object-cover" />
            ) : (
              <div className="grid h-28 w-full place-items-center bg-sf-surface-container-low text-[13px] text-sf-on-surface-variant">
                No cover banner yet
              </div>
            )}
            {editing ? (
              <button
                type="button"
                onClick={() => bannerRef.current?.click()}
                title={shop.banner_url ? "Change banner" : "Add banner"}
                className="absolute inset-0 grid place-items-center bg-black/35 text-white"
              >
                {uploading === "banner" ? (
                  <Loader2 className="h-5 w-5 animate-spin" />
                ) : (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-black/50 px-3 py-1.5 text-[13px] font-medium">
                    <Camera className="h-4 w-4" />
                    {shop.banner_url ? "Change banner" : "Add banner"}
                  </span>
                )}
              </button>
            ) : null}
            {editing && shop.banner_url ? (
              <button
                type="button"
                aria-label="Remove banner"
                title="Remove banner"
                onClick={() => void saveStorefront({ banner_key: "" })}
                className="absolute right-2 top-2 z-10 grid h-8 w-8 place-items-center rounded-full bg-black/50 text-white"
              >
                <X className="h-4 w-4" />
              </button>
            ) : null}
          </div>
        ) : null}
        <input
          ref={bannerRef}
          type="file"
          accept="image/*"
          hidden
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void uploadImage("banner", file);
            event.target.value = "";
          }}
        />

        {editing ? (
          <textarea
            value={draft.description}
            rows={3}
            placeholder="Describe your shop (optional)"
            aria-label="Shop description"
            onChange={(event) =>
              setDraft((current) => ({ ...current, description: event.target.value }))
            }
            className="mt-3 w-full rounded-sf-sm bg-sf-surface-container-low px-3 py-2 text-[14px] outline-none focus:ring-2 focus:ring-sf-primary/20"
          />
        ) : shop.description ? (
          <p className="mt-3 text-[14px] leading-relaxed text-sf-on-surface-variant">
            {shop.description}
          </p>
        ) : null}

        {editing ? (
          <input
            value={draft.notice}
            maxLength={140}
            placeholder="Shop notice (optional)"
            aria-label="Shop notice"
            onChange={(event) =>
              setDraft((current) => ({ ...current, notice: event.target.value }))
            }
            className="mt-3 w-full rounded-sf-sm bg-sf-surface-container-low px-3 py-2 text-[13px] outline-none focus:ring-2 focus:ring-sf-primary/20"
          />
        ) : notice ? (
          <p className="mt-3 flex items-start gap-2 rounded-sf-md bg-sf-secondary-container/80 px-3.5 py-2.5 text-[13px] font-medium text-sf-on-secondary-container">
            <Sparkles className="mt-0.5 h-4 w-4 shrink-0" />
            {notice}
          </p>
        ) : null}

        {!editing && shop.links?.length ? (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {shop.links.map((link) => (
              <a
                key={`${link.label}-${link.url}`}
                href={link.url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex h-8 items-center rounded-full bg-sf-surface-container-low px-3 text-[13px] font-medium text-sf-primary transition hover:bg-sf-surface-container"
              >
                {link.label}
              </a>
            ))}
          </div>
        ) : null}

        {away && shop.away_until ? (
          <p className="mt-3 flex items-start gap-2 rounded-sf-md bg-sf-secondary-container px-3.5 py-2.5 text-[13px] font-medium text-sf-on-secondary-container">
            <Clock className="mt-0.5 h-4 w-4 shrink-0" /> Away until{" "}
            {formatDate(shop.away_until)}
            {shop.away_note ? ` · ${shop.away_note}` : ""}
          </p>
        ) : null}

        {editing ? (
          <div className="mt-3 space-y-4 rounded-sf-lg bg-sf-surface-container-low p-3">
            <EditorSection title="Shop status">
              <div className="space-y-1 rounded-sf-md bg-sf-surface px-3 py-1">
                <SwitchRow
                  label="Shop is live"
                  hint="Customers can open your shop page."
                  checked={isLive}
                  tone={isLive ? "positive" : "danger"}
                  onChange={(next) =>
                    void saveStorefront(
                      next
                        ? { is_live: true }
                        : { is_live: false, accepting_orders: false },
                    )
                  }
                />
                <SwitchRow
                  label="Taking orders"
                  hint={
                    !isLive
                      ? "Make the shop live first."
                      : "Customers can send order requests."
                  }
                  checked={acceptingOrders}
                  disabled={!isLive}
                  tone={acceptingOrders ? "positive" : "attention"}
                  onChange={(next) => void saveStorefront({ accepting_orders: next })}
                />
              </div>
            </EditorSection>

            <EditorSection title="Look">
              <div className="flex flex-wrap items-center gap-2">
                {(
                  [
                    { value: "list", label: "List" },
                    { value: "grid", label: "2-col grid" },
                  ] as const
                ).map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={(shop.storefront_layout ?? "list") === option.value}
                    onClick={() => void saveStorefront({ storefront_layout: option.value })}
                    className={cn(
                      "h-9 rounded-full px-3 text-[13px] font-medium transition",
                      (shop.storefront_layout ?? "list") === option.value
                        ? "bg-sf-primary text-sf-on-primary"
                        : "bg-sf-surface text-sf-on-surface-variant",
                    )}
                  >
                    {option.label}
                  </button>
                ))}
                <span className="mx-1 h-5 w-px bg-sf-outline-variant/50" />
                {ACCENT_PRESETS.map((entry) => (
                  <button
                    key={entry.value}
                    type="button"
                    aria-label={entry.label}
                    aria-pressed={(shop.storefront_accent ?? "teal") === entry.value}
                    onClick={() => void saveStorefront({ storefront_accent: entry.value })}
                    className={cn(
                      "grid h-8 w-8 place-items-center rounded-full ring-offset-2 transition",
                      (shop.storefront_accent ?? "teal") === entry.value
                        ? "ring-2 ring-sf-on-surface"
                        : "ring-1 ring-sf-outline-variant",
                    )}
                    style={{ backgroundColor: entry.color }}
                  >
                    {(shop.storefront_accent ?? "teal") === entry.value ? (
                      <Check className="h-4 w-4 text-white" />
                    ) : null}
                  </button>
                ))}
              </div>
            </EditorSection>

            <EditorSection title="Hours" hint="Clear a day to mark it closed.">
              <WeekHoursEditor hours={hoursDraft} onChange={setHoursDraft} />
            </EditorSection>

            <EditorSection
              title="Links & handles"
              hint="Instagram, website, directions - up to 5."
            >
              <div className="space-y-1.5">
                {linksDraft.map((link, index) => (
                  <div
                    key={index}
                    className="flex items-center gap-1 rounded-sf-sm bg-sf-surface px-2 py-1"
                  >
                    <input
                      value={link.label}
                      maxLength={40}
                      placeholder="Instagram"
                      aria-label={`Link ${index + 1} label`}
                      onChange={(event) =>
                        setLinksDraft((current) =>
                          current.map((entry, position) =>
                            position === index
                              ? { ...entry, label: event.target.value }
                              : entry,
                          ),
                        )
                      }
                      className="h-8 w-24 shrink-0 bg-transparent text-[13px] font-medium outline-none"
                    />
                    <input
                      value={link.url}
                      placeholder="https://..."
                      aria-label={`Link ${index + 1} URL`}
                      onChange={(event) =>
                        setLinksDraft((current) =>
                          current.map((entry, position) =>
                            position === index
                              ? { ...entry, url: event.target.value }
                              : entry,
                          ),
                        )
                      }
                      className="h-8 min-w-0 flex-1 bg-transparent text-[13px] outline-none"
                    />
                    <button
                      type="button"
                      aria-label="Remove link"
                      title="Remove link"
                      onClick={() =>
                        setLinksDraft((current) =>
                          current.filter((_, position) => position !== index),
                        )
                      }
                      className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-sf-error transition hover:bg-sf-error-container"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
                {linksDraft.length < 5 ? (
                  <button
                    type="button"
                    onClick={() =>
                      setLinksDraft((current) => [...current, { label: "", url: "" }])
                    }
                    className="inline-flex h-8 items-center gap-1 rounded-full bg-sf-surface px-2 text-[13px] font-medium text-sf-primary"
                  >
                    <Plus className="h-3.5 w-3.5" /> Add link
                  </button>
                ) : null}
              </div>
            </EditorSection>

            <EditorSection
              title="Categories"
              hint="Rename or remove a category. Pick one below to add items straight into it."
            >
              <div className="space-y-1.5">
                {categories.length === 0 ? (
                  <p className="text-[12px] text-sf-outline">No categories yet.</p>
                ) : null}
                {categories.map((entry) => {
                  const value = categoryDrafts[entry.id] ?? entry.name;
                  const dirty = value.trim() !== entry.name && Boolean(value.trim());
                  const confirming = confirmDeleteId === entry.id;
                  return (
                    <div key={entry.id} className="rounded-sf-sm bg-sf-surface px-2 py-1">
                      <div className="flex items-center gap-1.5">
                        <span
                          aria-hidden
                          className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-sf-primary-container text-[11px] font-semibold text-sf-on-primary-container"
                        >
                          {entry.name.slice(0, 1).toUpperCase()}
                        </span>
                        <input
                          value={value}
                          maxLength={80}
                          aria-label={`Rename ${entry.name}`}
                          onChange={(event) =>
                            setCategoryDrafts((current) => ({
                              ...current,
                              [entry.id]: event.target.value,
                            }))
                          }
                          onKeyDown={(event) => {
                            if (event.key === "Enter") event.currentTarget.blur();
                            if (event.key === "Escape") {
                              setCategoryDrafts((current) => {
                                const next = { ...current };
                                delete next[entry.id];
                                return next;
                              });
                              event.currentTarget.blur();
                            }
                          }}
                          onBlur={() => void renameCategory(entry.id)}
                          className="h-8 min-w-0 flex-1 bg-transparent text-[13px] outline-none"
                        />
                        {categoryBusy === entry.id ? (
                          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-sf-outline" />
                        ) : (
                          <span
                            title={`${itemCount(entry.id)} item${itemCount(entry.id) === 1 ? "" : "s"}`}
                            className="shrink-0 rounded-full bg-sf-surface-container-high px-1.5 text-[11px] font-medium text-sf-on-surface-variant"
                          >
                            {itemCount(entry.id)}
                          </span>
                        )}
                        {dirty ? (
                          <button
                            type="button"
                            aria-label={`Save ${entry.name}`}
                            title="Save name"
                            disabled={categoryBusy === entry.id}
                            onClick={() => void renameCategory(entry.id)}
                            className="grid h-7 w-7 place-items-center rounded-full text-sf-primary transition hover:bg-sf-primary-container disabled:opacity-30"
                          >
                            <Check className="h-3.5 w-3.5" />
                          </button>
                        ) : null}
                        <button
                          type="button"
                          aria-label={`Delete ${entry.name}`}
                          title="Delete category"
                          disabled={categoryBusy === entry.id || confirming}
                          onClick={() => setConfirmDeleteId(entry.id)}
                          className="grid h-7 w-7 place-items-center rounded-full text-sf-error transition hover:bg-sf-error-container disabled:opacity-30"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      {confirming ? (
                        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-sf-sm bg-sf-error-container/60 px-2 py-1.5 text-[12px] text-sf-on-error-container">
                          <span className="min-w-0 flex-1">
                            Delete “{entry.name}”? Items stay, just uncategorised.
                          </span>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="h-7 rounded-full px-2 font-medium"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() => void deleteCategory(entry.id)}
                            className="h-7 rounded-full bg-sf-error px-2.5 font-semibold text-white"
                          >
                            Delete
                          </button>
                        </div>
                      ) : null}
                    </div>
                  );
                })}
                <div className="flex items-center gap-1.5 rounded-sf-sm border border-dashed border-sf-outline-variant/60 px-2 py-1">
                  <Plus className="h-3.5 w-3.5 shrink-0 text-sf-outline" aria-hidden />
                  <input
                    value={newCategory}
                    maxLength={80}
                    placeholder="New category"
                    aria-label="New category name"
                    onChange={(event) => setNewCategory(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") void addCategory();
                    }}
                    className="h-8 min-w-0 flex-1 bg-transparent text-[13px] outline-none"
                  />
                  <button
                    type="button"
                    title="Add category"
                    disabled={!newCategory.trim() || categoryBusy === "new"}
                    onClick={() => void addCategory()}
                    className="h-7 rounded-full bg-sf-primary px-3 text-[12px] font-semibold text-sf-on-primary transition disabled:opacity-30"
                  >
                    {categoryBusy === "new" ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      "Add"
                    )}
                  </button>
                </div>
              </div>
            </EditorSection>
          </div>
        ) : null}

        <div className="mt-3 flex h-11 items-center gap-3 rounded-full bg-sf-surface-container-low px-4 transition focus-within:ring-2 focus-within:ring-sf-primary/20">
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
              className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-sf-on-surface-variant transition hover:bg-sf-surface-container-highest"
            >
              <X className="h-4 w-4" />
            </button>
          ) : null}
        </div>

        {featured.length ? (
          <section className="pt-6">
            <h2 className="font-display text-lg font-semibold tracking-tight">Highlighted</h2>
            <div className="no-scrollbar mt-3 flex snap-x gap-3 overflow-x-auto pb-1">
              {featured.map((item) => {
                const view = toStoreItem(item);
                return (
                  <button
                    key={item.id}
                    onClick={() => onEdit(item)}
                    className="w-36 shrink-0 snap-start text-left"
                  >
                    <span className="relative block aspect-square w-full overflow-hidden rounded-sf-lg bg-sf-surface-container-low">
                      {view.media[0] ? (
                        <img
                          src={view.media[0].url}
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
                        <Pencil className="h-4 w-4" />
                      </span>
                    </span>
                    <span className="mt-1.5 block truncate text-[13px] font-semibold">
                      {item.name}
                    </span>
                    <SfPrice
                      paise={displayPrice(view)}
                      pricingMode={item.pricing_mode}
                      className="block text-[12px] text-sf-on-surface-variant"
                    />
                  </button>
                );
              })}
            </div>
          </section>
        ) : null}

        <section className="pt-6">
          <h2 className="font-display text-lg font-semibold tracking-tight">
            Shop by category
          </h2>
          <div className="mt-3 flex gap-2 overflow-x-auto">
            <SfChip selected={category === "all"} onClick={() => setCategory("all")}>
              All
            </SfChip>
            {categories.map((entry) => (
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

        <section className="pt-6">
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="font-display text-lg font-semibold tracking-tight">
              {search.trim() || category !== "all" ? "Results" : "All products"}
            </h2>
            <span className="text-[12px] text-sf-outline">
              {loading ? "" : `${visible.length} item${visible.length === 1 ? "" : "s"}`}
            </span>
          </div>

          {activeCategoryName ? (
            <button
              type="button"
              onClick={addItemTo}
              title={`New item in ${activeCategoryName}`}
              className="mt-2 inline-flex h-10 items-center gap-1.5 rounded-full bg-sf-primary px-4 text-[13px] font-semibold text-sf-on-primary transition active:scale-[0.99]"
            >
              <Plus className="h-4 w-4" /> Add item to {activeCategoryName}
            </button>
          ) : null}

          {loading ? (
            <div className="mt-3 space-y-3">
              {[0, 1, 2].map((index) => (
                <div
                  key={index}
                  className="flex animate-pulse gap-3 rounded-sf-lg bg-sf-surface-container-low p-3"
                >
                  <div className="h-24 w-24 shrink-0 rounded-sf-md bg-sf-surface-container-high" />
                  <div className="flex-1 space-y-2 pt-1">
                    <div className="h-4 w-3/4 rounded-full bg-sf-surface-container-high" />
                    <div className="h-3 w-1/2 rounded-full bg-sf-surface-container-high" />
                    <div className="h-3 w-1/3 rounded-full bg-sf-surface-container-high" />
                  </div>
                </div>
              ))}
            </div>
          ) : items.length === 0 ? (
            <div className="mt-3 rounded-sf-lg bg-sf-surface-container-low py-12 text-center">
              <span className="mx-auto grid h-16 w-16 place-items-center rounded-sf-lg bg-sf-surface-container-high text-sf-on-surface-variant">
                <Package className="h-7 w-7" />
              </span>
              <p className="mt-4 font-display text-lg font-semibold">
                The shelves are being stocked
              </p>
              <p className="mt-1 text-[15px] text-sf-on-surface-variant">
                Add your first item and it appears on your shop page.
              </p>
              <button
                onClick={addItemTo}
                className="mt-4 inline-flex h-10 items-center gap-1.5 rounded-full bg-sf-primary px-4 text-[13px] font-semibold text-sf-on-primary"
              >
                <Plus className="h-4 w-4" /> Add item
              </button>
            </div>
          ) : visible.length === 0 ? (
            <div className="mt-3 rounded-sf-lg bg-sf-surface-container-low py-12 text-center">
              <span className="mx-auto grid h-16 w-16 place-items-center rounded-sf-lg bg-sf-surface-container-high text-sf-on-surface-variant">
                <Search className="h-7 w-7" />
              </span>
              <p className="mt-4 font-display text-lg font-semibold">Nothing matches</p>
              <p className="mt-1 text-[15px] text-sf-on-surface-variant">
                Try a different word or category.
              </p>
              <button
                onClick={() => {
                  setSearch("");
                  setCategory("all");
                }}
                className="mt-4 inline-flex h-10 items-center gap-1.5 rounded-full bg-sf-secondary-container px-4 text-[13px] font-semibold text-sf-on-secondary-container"
              >
                Clear search
              </button>
            </div>
          ) : (
            <ul className={cn("mt-3 grid gap-3", isGrid ? "grid-cols-2" : "sm:grid-cols-2")}>
              {ordered.map((item) => (
                <li key={item.id}>
                  <ItemCard
                    item={toStoreItem(item)}
                    onOpen={() => onEdit(item)}
                    compact={isGrid}
                    action={
                      <ShopItemActions
                        item={item}
                        busy={busyItemId === item.id}
                        onEdit={onEdit}
                        onArchive={onArchive}
                        onRestore={onRestore}
                        onShare={onShare}
                      />
                    }
                    statusBadge={<VisibilityBadge visibility={item.visibility} />}
                    archived={item.visibility === "archived"}
                  />
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {items.length && !activeCategoryName ? (
        <button
          type="button"
          aria-label="Add item"
          title="Add item"
          onClick={addItemTo}
          className="fixed bottom-[calc(5rem+env(safe-area-inset-bottom))] right-4 z-20 grid h-14 w-14 place-items-center rounded-full bg-sf-primary text-sf-on-primary shadow-sf-2 transition active:scale-95 md:bottom-8 md:right-8"
        >
          <Plus className="h-6 w-6" />
        </button>
      ) : null}
    </div>
  );
}

function EditorSection({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div>
      <p className="text-[12px] font-semibold uppercase tracking-wide text-sf-outline">
        {title}
      </p>
      {hint ? <p className="mt-0.5 text-[11px] text-sf-outline">{hint}</p> : null}
      <div className="mt-1.5">{children}</div>
    </div>
  );
}

function ShopItemActions({
  item,
  busy,
  onEdit,
  onArchive,
  onRestore,
  onShare,
}: {
  item: ItemRow;
  busy: boolean;
  onEdit: (item: ItemRow) => void;
  onArchive: (item: ItemRow) => void;
  onRestore: (item: ItemRow) => void;
  onShare: (item: ItemRow) => void;
}) {
  const archived = item.visibility === "archived";
  return (
    <span className="flex shrink-0 items-center gap-0.5 rounded-full bg-sf-surface/95 p-0.5 shadow-sf-1 ring-1 ring-sf-outline-variant/50">
      <button
        type="button"
        aria-label={`Share ${item.name}`}
        title={archived ? "Restore the item to share it" : "Share item"}
        disabled={archived}
        onClick={() => onShare(item)}
        className="grid h-8 w-8 place-items-center rounded-full text-sf-on-surface-variant transition hover:bg-sf-surface-container-high disabled:opacity-40"
      >
        <Share2 className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        aria-label={archived ? `Restore ${item.name}` : `Archive ${item.name}`}
        title={archived ? "Restore item" : "Archive item"}
        disabled={busy}
        onClick={() => (archived ? onRestore(item) : onArchive(item))}
        className={cn(
          "grid h-8 w-8 place-items-center rounded-full transition disabled:opacity-40",
          archived
            ? "bg-sf-error-container text-sf-on-error-container hover:bg-sf-error/20"
            : "text-sf-on-surface-variant hover:bg-sf-surface-container-high",
        )}
      >
        {busy ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
        ) : archived ? (
          <RotateCcw className="h-3.5 w-3.5" />
        ) : (
          <Archive className="h-3.5 w-3.5" />
        )}
      </button>
      <button
        type="button"
        aria-label={`Edit ${item.name}`}
        title="Edit item"
        onClick={() => onEdit(item)}
        className="grid h-8 w-8 place-items-center rounded-full bg-sf-primary text-sf-on-primary transition active:scale-95"
      >
        <Pencil className="h-3.5 w-3.5" />
      </button>
    </span>
  );
}

function VisibilityBadge({ visibility }: { visibility: string }) {
  if (visibility === "public") return null;
  const archived = visibility === "archived";
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold",
        archived
          ? "bg-sf-error-container text-sf-on-error-container"
          : "bg-sf-secondary-container text-sf-on-secondary-container",
      )}
    >
      {archived ? <Archive className="h-3 w-3" /> : null}
      {archived ? "Archived" : "Hidden"}
    </span>
  );
}

function cleanLinks(
  links: Array<{ label: string; url: string }> | null | undefined,
): Array<{ label: string; url: string }> {
  return (links ?? [])
    .map((link) => ({ label: link.label.trim(), url: link.url.trim() }))
    .filter((link) => link.label && link.url);
}

/** Mirror the storefront's availability rules from the list row. */
function availabilityBadge(item: ItemRow): StoreItem["availability_badge"] {
  if (item.is_out_of_stock) return "out_of_stock";
  if (item.variant_count) {
    if ((item.variant_in_stock ?? 0) <= 0) return "out_of_stock";
    if ((item.variant_in_stock ?? 0) < item.variant_count) return "low_stock";
    return "available";
  }
  if (!item.track_inventory) return "available";
  const stock = item.stock_qty;
  if (stock != null && stock <= 0) return "out_of_stock";
  if (stock != null && item.low_stock_threshold != null && stock <= item.low_stock_threshold) {
    return "low_stock";
  }
  return "available";
}

/** Map a workspace catalog row onto the storefront's item shape. */
function toStoreItem(item: ItemRow): StoreItem {
  const optionCount = (item.variant_options ?? []).reduce(
    (total, axis) => total * Math.max(axis.values.length, 1),
    1,
  );
  const hasAxes = (item.variant_options ?? []).length > 0;
  return {
    id: item.id,
    slug: item.slug,
    category_id: item.category_id ?? null,
    name: item.name,
    description: item.description ?? null,
    base_price_paise: item.base_price_paise ?? item.min_variant_price_paise ?? null,
    compare_at_price_paise: item.compare_at_price_paise ?? null,
    pricing_mode: item.pricing_mode,
    fulfillment_type: "physical",
    recurring_interval: item.recurring_interval ?? null,
    timing_mode: item.timing_mode ?? "none",
    schedule_label: item.schedule_label ?? null,
    availability_badge: availabilityBadge(item),
    min_order_qty: item.min_order_qty ?? 1,
    max_order_qty: item.max_order_qty ?? null,
    qty_step: item.qty_step ?? 1,
    unit_label: item.unit_label ?? null,
    duration_mins: item.duration_mins ?? null,
    lead_time_mins: item.lead_time_mins ?? null,
    max_qty_per_order: item.max_qty_per_order ?? null,
    media: item.primary_media_url ? [{ id: item.id, url: item.primary_media_url }] : [],
    // The list endpoint has the option axes but not the variant rows; the card
    // only needs the count to show its "N options" badge.
    variants: hasAxes
      ? Array.from({ length: optionCount }, (_, index) => ({
          id: `${item.id}:${index}`,
          label: `Option ${index + 1}`,
          option1: `Option ${index + 1}`,
          option2: null,
          option3: null,
          price_paise: null,
          compare_at_price_paise: null,
          duration_mins: null,
          is_active: true,
        }))
      : [],
    modifier_groups: [],
  };
}
