import {
  ArrowLeft,
  ExternalLink,
  MessageCircle,
  Package,
  Search,
  Share2,
  Sparkles,
} from "lucide-react";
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

type ShareView = "menu" | "items";
type PosterIntent = "today" | "status" | null;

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
  const [posterIntent, setPosterIntent] = useState<PosterIntent>(null);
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
    open || posterIntent !== null,
    search,
  );
  const publicItems = (itemData?.items ?? []).filter((item) => item.visibility === "public");
  const posterItems = publicItems.slice(0, 3).map((item) => ({
    name: item.name,
    priceLabel: posterPrice(item),
  }));
  const availability = !shopLive
    ? "Shop page is currently closed"
    : acceptingOrders
      ? "Open for orders today"
      : "Browsing is open · Orders are paused";

  const close = () => {
    onOpenChange(false);
    setView("menu");
    setSearch("");
  };
  const openPoster = (intent: Exclude<PosterIntent, null>) => {
    close();
    window.setTimeout(() => setPosterIntent(intent), 0);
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

  return (
    <>
      <AdaptiveSheet
        open={open}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            setView("menu");
            setSearch("");
          }
          onOpenChange(nextOpen);
        }}
        title={view === "menu" ? "Share your shop" : "Share an item"}
        description={
          view === "menu"
            ? "Choose what you want to share."
            : "Select an item to send its shop link on WhatsApp."
        }
      >
        {view === "menu" ? (
          <div className="space-y-3">
            <p className="break-all rounded-xl bg-surface-subtle p-3 text-[13px] text-ink-secondary">
              {shopUrl}
            </p>
            <div className="flex gap-2">
              <Button
                variant="secondary"
                className="flex-1"
                onClick={() => void copy(shopUrl)}
              >
                {copied ? "Link copied" : "Copy shop link"}
              </Button>
              <a
                href={waShareLink(shopMessage)}
                target="_blank"
                rel="noreferrer"
                className="flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-whatsapp-600 px-3 text-[13px] font-medium text-white"
              >
                <MessageCircle className="h-4 w-4" />
                WhatsApp
              </a>
            </div>

            <div className="divide-y divide-border-subtle overflow-hidden rounded-2xl border border-border-subtle bg-surface shadow-card">
              <SettingsRow
                icon={<Package className="h-4 w-4" />}
                label="Share an item"
                description="Choose an item and share its link on WhatsApp"
                onClick={() => setView("items")}
              />
              <button
                type="button"
                onClick={() => openPoster("today")}
                className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-surface-subtle"
              >
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-surface-subtle text-ink-secondary">
                  <Share2 className="h-4 w-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-semibold leading-tight text-ink-primary">
                    Share Today&apos;s Card
                  </span>
                  <span className="mt-0.5 block text-[12px] leading-snug text-ink-muted">
                    Preview and share your shop card
                  </span>
                </span>
              </button>
              <button
                type="button"
                onClick={() => openPoster("status")}
                className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-surface-subtle"
              >
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-surface-subtle text-ink-secondary">
                  <Sparkles className="h-4 w-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-semibold leading-tight text-ink-primary">
                    Share WhatsApp Status
                  </span>
                  <span className="mt-0.5 block text-[12px] leading-snug text-ink-muted">
                    Create a branded status card automatically
                  </span>
                </span>
              </button>
              <a
                href={shopUrl}
                target="_blank"
                rel="noreferrer"
                className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-surface-subtle"
              >
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-surface-subtle text-ink-secondary">
                  <ExternalLink className="h-4 w-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-semibold leading-tight text-ink-primary">
                    Open my page
                  </span>
                  <span className="mt-0.5 block text-[12px] leading-snug text-ink-muted">
                    Preview your shop as customers see it
                  </span>
                </span>
              </a>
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
                  return (
                    <a
                      key={item.id}
                      href={waShareLink(`Check out ${item.name} at ${shopName}: ${itemUrl}`)}
                      target="_blank"
                      rel="noreferrer"
                      className="flex min-h-12 items-center gap-3 rounded-xl border border-border-subtle px-3 py-2 hover:bg-surface-subtle"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[14px] font-medium text-ink-primary">
                          {item.name}
                        </span>
                        {item.base_price_paise != null ? (
                          <span className="block text-[12px] text-ink-muted">
                            {formatPaise(item.base_price_paise)}
                          </span>
                        ) : null}
                      </span>
                      <span className="flex items-center gap-1 text-[12px] font-medium text-whatsapp-700">
                        <MessageCircle className="h-4 w-4" />
                        Share
                      </span>
                    </a>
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
        open={posterIntent !== null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setPosterIntent(null);
        }}
        shopName={shopName}
        shopSlug={shopSlug}
        tagline={tagline || availability}
        items={posterItems}
        logoUrl={logoUrl}
        initialKind={posterIntent === "status" ? "status" : "standee"}
      />
    </>
  );
}

function posterPrice(item: ItemRow): string {
  const price = item.base_price_paise ?? item.min_variant_price_paise;
  return price == null ? "" : formatPaise(price);
}
