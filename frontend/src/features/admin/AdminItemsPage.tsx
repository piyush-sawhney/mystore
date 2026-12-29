import { RefreshCw, Search, X } from "lucide-react";
import { useDeferredValue, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { Button } from "../../components/ui/Button";
import { ConfirmButton } from "../../components/ui/ConfirmButton";
import { EmptyStateCard } from "../../components/ui/EmptyStateCard";
import { Select, TextInput } from "../../components/ui/Field";
import { LoadMore } from "../../components/ui/LoadMore";
import { PageHeader } from "../../components/ui/PageHeader";
import { StatusBadge } from "../../components/ui/StatusBadge";
import { formatPaise } from "../../lib/money";
import { formatDateTime, timeAgo } from "../../lib/utils";
import {
  AdminCard,
  AdminError,
  AdminSpinner,
  Feedback,
  FormError,
  InfoRow,
} from "./adminUi";
import {
  useAdminItems,
  useAdminMerchant,
  useBlockAdminItem,
  useUnblockAdminItem,
} from "./queries";
import {
  ITEM_BLOCK_REASONS,
  ITEM_BLOCK_REASON_LABELS,
  type AdminItem,
  type ItemBlockReasonCode,
} from "./types";

const BLOCK_STATUS_OPTIONS = [
  { value: "all", label: "All items" },
  { value: "blocked", label: "Blocked only" },
  { value: "clear", label: "Not blocked" },
];

/** Search tenant listings and block/unblock one item without exposing catalog tables. */
export function AdminItemsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const q = searchParams.get("q") ?? "";
  const merchantId = searchParams.get("merchant_id") ?? "";
  const blockStatus = searchParams.get("block_status") ?? "all";
  const deferredQ = useDeferredValue(q.trim());

  const merchant = useAdminMerchant(merchantId || undefined);
  const {
    data,
    error,
    isLoading,
    isFetchingNextPage,
    hasNextPage,
    fetchNextPage,
    refetch,
  } = useAdminItems({
    q: deferredQ,
    merchantId,
    blockStatus,
  });

  const items = data?.pages.flatMap((page) => page.items) ?? [];
  const total = data?.pages[0]?.total ?? 0;
  const selected = items.find((item) => item.item_id === selectedId) ?? null;

  const updateParams = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(searchParams);
    for (const [key, value] of Object.entries(patch)) {
      if (value === null || value === "") next.delete(key);
      else next.set(key, value);
    }
    setSearchParams(next, { replace: true });
    setSelectedId(null);
  };

  return (
    <div className="space-y-3">
      <PageHeader
        title="Items"
        subtitle={`${total} item${total === 1 ? "" : "s"}${deferredQ || blockStatus !== "all" || merchantId ? " (filtered)" : ""}`}
        actions={
          <Button variant="secondary" onClick={() => void refetch()}>
            <RefreshCw className="h-4 w-4" />
            Refresh
          </Button>
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-64 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
          <TextInput
            placeholder="Search item, shop name or slug"
            value={q}
            onChange={(event) => updateParams({ q: event.target.value })}
            className="pl-9"
            aria-label="Search items"
          />
        </div>
        <div className="w-48">
          <Select
            value={blockStatus}
            onChange={(event) => updateParams({ block_status: event.target.value })}
            aria-label="Filter by block status"
          >
            {BLOCK_STATUS_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
        </div>
      </div>

      {merchantId ? (
        <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
          <span className="inline-flex items-center gap-1 rounded-full border border-attention-200 bg-attention-50 px-2.5 py-1 font-medium text-attention-700">
            Shop: {merchant.data?.merchant.display_name ?? `${merchantId.slice(0, 8)}…`}
            <button
              type="button"
              aria-label="Remove shop filter"
              className="ml-0.5 leading-none hover:opacity-70"
              onClick={() => updateParams({ merchant_id: null })}
            >
              <X className="h-3 w-3" />
            </button>
          </span>
        </div>
      ) : null}

      <Feedback message={feedback} />

      {isLoading ? (
        <AdminSpinner />
      ) : error ? (
        <AdminError error={error} onRetry={() => void refetch()} />
      ) : items.length === 0 ? (
        <EmptyStateCard
          title="No items match"
          body="Try a different search term, shop or block filter."
        />
      ) : (
        <>
          <div className="spatial-card overflow-x-auto rounded-2xl shadow-e3">
            <table className="w-full min-w-[900px] border-collapse text-left text-[13px]">
              <caption className="sr-only">Tenant items available for moderation</caption>
              <thead>
                <tr className="border-b border-border-subtle bg-surface-subtle text-[11px] uppercase tracking-wide text-ink-muted">
                  <th scope="col" className="px-4 py-2.5 font-medium">Item</th>
                  <th scope="col" className="px-3 py-2.5 font-medium">Shop</th>
                  <th scope="col" className="px-3 py-2.5 font-medium">Category</th>
                  <th scope="col" className="px-3 py-2.5 text-right font-medium">Price</th>
                  <th scope="col" className="px-3 py-2.5 font-medium">Visibility</th>
                  <th scope="col" className="px-3 py-2.5 font-medium">Moderation</th>
                  <th scope="col" className="px-3 py-2.5 font-medium">Updated</th>
                  <th scope="col" className="px-4 py-2.5 font-medium" />
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle">
                {items.map((item) => (
                  <tr key={item.item_id} className="align-top">
                    <td className="max-w-[260px] px-4 py-2.5">
                      <p className="font-medium text-ink-primary">{item.item_name}</p>
                      {item.description ? (
                        <p className="line-clamp-2 text-[11px] text-ink-muted">{item.description}</p>
                      ) : null}
                    </td>
                    <td className="max-w-[190px] px-3 py-2.5">
                      <Link
                        to={`/admin/merchants/${item.merchant_id}`}
                        className="block truncate font-medium text-brand-700 hover:underline"
                      >
                        {item.merchant_name}
                      </Link>
                      <span className="block truncate text-[11px] text-ink-muted">
                        /{item.merchant_slug}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-ink-secondary">
                      {item.category_name ?? " - "}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      {item.base_price_paise === null ? " - " : formatPaise(item.base_price_paise)}
                    </td>
                    <td className="px-3 py-2.5">
                      <StatusBadge status={item.visibility} />
                    </td>
                    <td className="px-3 py-2.5">
                      {item.is_blocked ? (
                        <div>
                          <StatusBadge status="blocked" tone="danger" label="Blocked" />
                          <p className="mt-0.5 text-[11px] text-ink-muted">
                            {ITEM_BLOCK_REASON_LABELS[item.reason_code ?? ""] ?? item.reason_code}
                          </p>
                        </div>
                      ) : (
                        <StatusBadge status="clear" tone="positive" label="Clear" />
                      )}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-ink-secondary">
                      {timeAgo(item.updated_at)}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <Button
                        variant={item.is_blocked ? "secondary" : "danger"}
                        className="min-h-9 px-3 text-[13px]"
                        onClick={() => setSelectedId(item.item_id)}
                      >
                        {item.is_blocked ? "Review" : "Block"}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <LoadMore
            shown={items.length}
            total={total}
            hasNext={Boolean(hasNextPage)}
            loading={isFetchingNextPage}
            onLoadMore={() => void fetchNextPage()}
          />
        </>
      )}

      {selected ? (
        <ItemActionPanel
          key={selected.item_id}
          item={selected}
          onMessage={setFeedback}
          onClose={() => setSelectedId(null)}
        />
      ) : null}
    </div>
  );
}

function ItemActionPanel({
  item,
  onMessage,
  onClose,
}: {
  item: AdminItem;
  onMessage: (message: string) => void;
  onClose: () => void;
}) {
  const blockMutation = useBlockAdminItem();
  const unblockMutation = useUnblockAdminItem();
  const [reasonCode, setReasonCode] = useState<ItemBlockReasonCode>(
    item.reason_code ?? "prescription_drugs",
  );
  const [merchantMessage, setMerchantMessage] = useState(item.merchant_message ?? "");
  const [internalNote, setInternalNote] = useState(item.internal_note ?? "");
  const [unblockReason, setUnblockReason] = useState("");

  const block = async () => {
    try {
      await blockMutation.mutateAsync({
        itemId: item.item_id,
        payload: {
          reason_code: reasonCode,
          merchant_message: merchantMessage.trim(),
          internal_note: internalNote.trim() || null,
        },
      });
      onMessage(`Blocked “${item.item_name}”. It is now hidden from the shop.`);
    } catch {
      /* shown below */
    }
  };

  const unblock = async () => {
    try {
      await unblockMutation.mutateAsync({
        itemId: item.item_id,
        reason: unblockReason.trim(),
      });
      setUnblockReason("");
      onMessage(`Unblocked “${item.item_name}”.`);
    } catch {
      /* shown below */
    }
  };

  return (
    <AdminCard
      title={item.is_blocked ? `Blocked item: ${item.item_name}` : `Block item: ${item.item_name}`}
      hint={`${item.merchant_name} · /${item.merchant_slug}`}
      action={
        <Button variant="ghost" onClick={onClose}>
          Close
        </Button>
      }
    >
      <div className="grid gap-3 lg:grid-cols-2">
        <div>
          <InfoRow label="Item id" value={<code className="text-[11px]">{item.item_id}</code>} />
          <InfoRow label="Visibility" value={<StatusBadge status={item.visibility} />} />
          <InfoRow label="Category" value={item.category_name ?? " - "} />
          <InfoRow
            label="Price"
            value={item.base_price_paise === null ? " - " : formatPaise(item.base_price_paise)}
          />
          {item.description ? (
            <div className="mt-2 rounded-xl bg-surface-subtle p-2 text-[12px] text-ink-secondary">
              {item.description}
            </div>
          ) : null}
        </div>

        {item.is_blocked ? (
          <div className="space-y-2">
            <InfoRow
              label="Policy category"
              value={ITEM_BLOCK_REASON_LABELS[item.reason_code ?? ""] ?? " - "}
            />
            <InfoRow label="Blocked" value={item.blocked_at ? formatDateTime(item.blocked_at) : " - "} />
            <InfoRow label="Message to shop" value={item.merchant_message || " - "} />
            <InfoRow label="Internal note" value={item.internal_note || " - "} />
            <TextInput
              label="Reason for unblocking"
              placeholder="Why can this item be restored?"
              maxLength={240}
              value={unblockReason}
              onChange={(event) => setUnblockReason(event.target.value)}
            />
            <ConfirmButton
              variant="secondary"
              confirmLabel="Tap again to unblock"
              disabled={unblockReason.trim().length < 3}
              loading={unblockMutation.isPending}
              onConfirm={() => void unblock()}
            >
              Unblock item
            </ConfirmButton>
            <FormError error={unblockMutation.error} />
          </div>
        ) : (
          <div className="space-y-2">
            <div>
              <p className="mb-1 text-[13px] text-ink-secondary">Policy category</p>
              <Select
                value={reasonCode}
                onChange={(event) => setReasonCode(event.target.value as ItemBlockReasonCode)}
                aria-label="Policy category"
              >
                {ITEM_BLOCK_REASONS.map((entry) => (
                  <option key={entry.value} value={entry.value}>
                    {entry.label}
                  </option>
                ))}
              </Select>
            </div>
            <TextInput
              label="Message shown to the shop"
              placeholder="Short reason the merchant can understand"
              maxLength={240}
              value={merchantMessage}
              onChange={(event) => setMerchantMessage(event.target.value)}
            />
            <TextInput
              label="Internal note (not shown to the shop)"
              placeholder="Evidence, notice reference, or context"
              maxLength={2000}
              value={internalNote}
              onChange={(event) => setInternalNote(event.target.value)}
            />
            <ConfirmButton
              variant="danger"
              confirmLabel="Tap again to block item"
              disabled={merchantMessage.trim().length < 3}
              loading={blockMutation.isPending}
              onConfirm={() => void block()}
            >
              Block item
            </ConfirmButton>
            <FormError error={blockMutation.error} />
          </div>
        )}
      </div>
    </AdminCard>
  );
}
