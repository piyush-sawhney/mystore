import {
  ArrowLeft,
  Check,
  Copy,
  ExternalLink,
  MessageCircle,
  Package,
  QrCode,
  Search,
  ImagePlus,
} from "lucide-react";
import { QRCodeCanvas } from "qrcode.react";
import { useState } from "react";

import { AdaptiveSheet } from "./ui/AdaptiveSheet";
import { Button } from "./ui/Button";
import { LoadMore } from "./ui/LoadMore";
import { SettingsRow } from "../features/workspace/settings/controls";
import { PosterGeneratorModal } from "../features/growth/PosterGeneratorModal";
import {
  useItems,
  useMessageTemplateOverrides,
  useShopBranding,
  useStoreStatus,
} from "../features/workspace/hooks";
import type { ItemRow } from "../features/workspace/hooks";
import { formatPaise } from "../lib/money";
import { waShareLink } from "../lib/customerLinks";
import { buildCustomerMessage } from "../lib/templates";
import { useCopy } from "../lib/useCopy";
import { cn } from "../lib/utils";
import { StoreStatusControls } from "./StoreStatusControls";

type ShareView = "menu" | "items";

export function WorkspaceShareHub({
  open,
  onOpenChange,
  merchantId,
  shopName,
  shopSlug,
  shopUrl,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  merchantId: string;
  shopName: string;
  shopSlug: string;
  shopUrl: string;
}) {
  const [view, setView] = useState<ShareView>("menu");
  const [search, setSearch] = useState("");
  const [posterOpen, setPosterOpen] = useState(false);
  const [showQr, setShowQr] = useState(false);
  const [copiedItemId, setCopiedItemId] = useState<string | null>(null);
  const { copied, copy } = useCopy();
  const templateOverrides = useMessageTemplateOverrides(merchantId);
  const { logoUrl, tagline } = useShopBranding(merchantId);
  const { shopLive, acceptingOrders } = useStoreStatus(merchantId);
  const {
    data: itemData,
    error: itemError,
    hasNext,
    isLoading: itemsLoading,
    loadingMore,
    loadMore,
    refetch: refetchItems,
  } = useItems(
    merchantId,
    open || posterOpen,
    search,
  );
  const publicItems = (itemData?.items ?? []).filter((item) => item.visibility === "public");
  const posterItems = publicItems.slice(0, 3).map((item) => ({
    name: item.name,
    priceLabel: posterPrice(item),
  }));
  const status = !shopLive
    ? { label: "Shop page closed", tone: "bg-danger-700" }
    : acceptingOrders
      ? { label: "Open for orders today", tone: "bg-positive-700" }
      : { label: "Browsing open · orders paused", tone: "bg-attention-600" };
  const availability = status.label;
  const canNativeShare = typeof navigator !== "undefined" && "share" in navigator;

  const close = () => {
    onOpenChange(false);
    setView("menu");
    setSearch("");
    setShowQr(false);
  };
  const openPoster = () => {
    close();
    window.setTimeout(() => setPosterOpen(true), 0);
  };
  const shopMessage = buildCustomerMessage(
    "storefront_share",
    "en",
    {
      shop_name: shopName,
      store_url: shopUrl,
    },
    templateOverrides,
  );
  const nativeShare = async () => {
    try {
      await navigator.share({ title: shopName, text: shopMessage, url: shopUrl });
    } catch {
      /* user dismissed the share sheet */
    }
  };
  const copyText = async (text: string, itemId?: string) => {
    await copy(text);
    if (itemId) {
      setCopiedItemId(itemId);
      window.setTimeout(() => setCopiedItemId(null), 2000);
    }
  };

  return (
    <>
      <AdaptiveSheet
        open={open}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            setView("menu");
            setSearch("");
            setShowQr(false);
          }
          onOpenChange(nextOpen);
        }}
        title={view === "menu" ? "Share your shop" : "Share an item"}
        description={
          view === "menu"
            ? "Send your shop link on WhatsApp, or make a poster."
            : "Select an item to send its shop link."
        }
      >
        {view === "menu" ? (
          <div className="space-y-3">
            {/* Shop identity + live status */}
            <div className="rounded-2xl border border-border-subtle bg-surface p-3 shadow-card">
              <div className="flex items-center gap-3">
                {logoUrl ? (
                  <img
                    src={logoUrl}
                    alt=""
                    className="h-11 w-11 shrink-0 rounded-xl object-cover"
                  />
                ) : (
                  <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-brand-50 text-[15px] font-semibold text-brand-700">
                    {shopName.slice(0, 1).toUpperCase()}
                  </span>
                )}
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[15px] font-semibold">{shopName}</p>
                  <p className="truncate text-[13px] text-ink-muted">
                    {tagline || "Your shop page"}
                  </p>
                </div>
                <span className="flex shrink-0 items-center gap-1.5 rounded-full bg-surface-subtle px-2 py-1 text-[11px] font-medium text-ink-secondary">
                  <span className={cn("h-2 w-2 rounded-full", status.tone)} />
                  {status.label}
                </span>
              </div>
              {!shopLive || !acceptingOrders ? (
                <div className="mt-3 rounded-xl border border-border-subtle bg-surface-subtle/60">
                  <StoreStatusControls merchantId={merchantId} />
                </div>
              ) : null}
            </div>

            {/* Send the link */}
            <div className="rounded-2xl border border-border-subtle bg-surface p-3 shadow-card">
              <div className="flex items-center gap-2">
                <p className="min-w-0 flex-1 truncate text-[13px] text-ink-secondary" title={shopUrl}>
                  {shopUrl.replace(/^https?:\/\//, "")}
                </p>
                <Button
                  variant="secondary"
                  className="h-9 min-h-9 px-2.5 text-[13px]"
                  leading={
                    copied ? (
                      <Check className="h-3.5 w-3.5" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )
                  }
                  onClick={() => void copyText(shopUrl)}
                >
                  {copied ? "Copied" : "Copy"}
                </Button>
              </div>
              <a
                href={waShareLink(shopMessage)}
                target="_blank"
                rel="noreferrer"
                className="mt-3 flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-whatsapp-600 px-4 text-[15px] font-medium text-white hover:bg-whatsapp-700"
              >
                <MessageCircle className="h-5 w-5" /> Send on WhatsApp
              </a>
              <div className="mt-2 grid grid-cols-3 gap-2">
                {canNativeShare ? (
                  <Button variant="secondary" className="h-9 min-h-9 px-2.5 text-[13px]" onClick={() => void nativeShare()}>
                    Share…
                  </Button>
                ) : (
                  <Button variant="secondary" className="h-9 min-h-9 px-2.5 text-[13px]" onClick={() => void copyText(shopUrl)}>
                    Copy link
                  </Button>
                )}
                <Button
                  variant="secondary"
                  className="h-9 min-h-9 px-2.5 text-[13px]"
                  leading={<QrCode className="h-3.5 w-3.5" />}
                  aria-pressed={showQr}
                  onClick={() => setShowQr((value) => !value)}
                >
                  QR code
                </Button>
                <a
                  href={shopUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="flex min-h-9 items-center justify-center gap-1.5 rounded-lg border border-border-strong bg-surface px-2 text-[13px] font-medium hover:bg-surface-subtle"
                >
                  <ExternalLink className="h-3.5 w-3.5" /> Preview
                </a>
              </div>
              {showQr ? (
                <div className="mt-3 flex flex-col items-center gap-2 rounded-xl bg-surface-subtle p-4">
                  <QRCodeCanvas value={shopUrl} size={168} level="M" marginSize={2} />
                  <p className="text-center text-[12px] text-ink-muted">
                    Customers scan this to open your shop page.
                  </p>
                </div>
              ) : null}
            </div>

            {/* One item */}
            <div className="divide-y divide-border-subtle overflow-hidden rounded-2xl border border-border-subtle bg-surface shadow-card">
              <SettingsRow
                icon={<Package className="h-4 w-4" />}
                label="Share an item"
                description="Choose an item and share its link on WhatsApp"
                onClick={() => setView("items")}
              />
            </div>

            {/* Promote */}
            <div>
              <h3 className="px-1 pb-1.5 text-[11px] font-semibold tracking-wide text-ink-muted">
                PROMOTE
              </h3>
              <div className="divide-border-subtle overflow-hidden rounded-2xl border border-border-subtle bg-surface shadow-card">
                <button
                  type="button"
                  onClick={openPoster}
                  className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-surface-subtle"
                >
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-surface-subtle text-ink-secondary">
                    <ImagePlus className="h-4 w-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[15px] font-semibold leading-tight text-ink-primary">
                      Create a shop poster
                    </span>
                    <span className="mt-0.5 block text-[12px] leading-snug text-ink-muted">
                      Counter QR poster or WhatsApp status card — pick a style inside
                    </span>
                  </span>
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <button
              type="button"
              onClick={() => setView("menu")}
              className="flex min-h-10 items-center gap-1 text-[13px] font-medium text-brand-700"
            >
              <ArrowLeft className="h-4 w-4" />
              Back to sharing options
            </button>
            <label className="relative block">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
              <input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search items"
                className="h-11 w-full rounded-xl border border-border-subtle bg-surface pl-9 pr-3 text-[15px] outline-none focus:border-brand-600"
              />
            </label>
            {itemError ? (
              <div role="alert" className="space-y-2 rounded-xl bg-danger-50 p-3 text-[13px] text-danger-700">
                <p>Could not load items to share.</p>
                <Button variant="secondary" onClick={() => void refetchItems()}>
                  Try again
                </Button>
              </div>
            ) : itemsLoading ? (
              <p className="rounded-xl bg-surface-subtle p-3 text-[13px] text-ink-secondary">
                Loading items…
              </p>
            ) : publicItems.length ? (
              <div className="space-y-2">
                {publicItems.map((item) => {
                  const itemUrl = `${window.location.origin}/${shopSlug}/i/${item.slug}`;
                  const itemCopied = copiedItemId === item.id;
                  return (
                    <div
                      key={item.id}
                      className="flex items-center gap-2 rounded-xl border border-border-subtle px-3 py-2"
                    >
                      {item.primary_media_url ? (
                        <img
                          src={item.primary_media_url}
                          alt=""
                          className="h-10 w-10 shrink-0 rounded-lg object-cover"
                        />
                      ) : (
                        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-surface-subtle text-[13px] font-semibold text-ink-muted">
                          {item.name.slice(0, 1).toUpperCase()}
                        </span>
                      )}
                      <a
                        href={waShareLink(`Check out ${item.name} at ${shopName}: ${itemUrl}`)}
                        target="_blank"
                        rel="noreferrer"
                        className="flex min-w-0 flex-1 items-center gap-2"
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[14px] font-medium">
                            {item.name}
                          </span>
                          {item.base_price_paise != null ? (
                            <span className="block text-[12px] text-ink-muted">
                              {formatPaise(item.base_price_paise)}
                            </span>
                          ) : null}
                        </span>
                        <span className="flex shrink-0 items-center gap-1 text-[12px] font-medium text-whatsapp-700">
                          <MessageCircle className="h-4 w-4" />
                          Share
                        </span>
                      </a>
                      <button
                        type="button"
                        aria-label={`Copy link for ${item.name}`}
                        title="Copy item link"
                        className="grid h-11 w-10 shrink-0 place-items-center rounded-lg text-ink-secondary hover:bg-surface-subtle"
                        onClick={() => void copyText(itemUrl, item.id)}
                      >
                        {itemCopied ? (
                          <Check className="h-4 w-4 text-positive-700" />
                        ) : (
                          <Copy className="h-4 w-4" />
                        )}
                      </button>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="rounded-xl bg-surface-subtle p-3 text-[13px] text-ink-secondary">
                {search ? "No public items match your search yet." : "No public items to share yet."}
              </p>
            )}
            {!itemError && itemData ? (
              <LoadMore
                shown={itemData.items.length}
                total={itemData.total}
                hasNext={Boolean(hasNext)}
                loading={loadingMore}
                onLoadMore={loadMore}
              />
            ) : null}
          </div>
        )}
      </AdaptiveSheet>

      <PosterGeneratorModal
        open={posterOpen}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setPosterOpen(false);
        }}
        shopName={shopName}
        shopSlug={shopSlug}
        tagline={tagline || availability}
        items={posterItems}
        logoUrl={logoUrl}
      />
    </>
  );
}

function posterPrice(item: ItemRow): string {
  const price = item.base_price_paise ?? item.min_variant_price_paise;
  return price == null ? "" : formatPaise(price);
}
