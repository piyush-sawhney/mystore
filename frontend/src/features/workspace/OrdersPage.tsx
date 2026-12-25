import { useQueryClient } from "@tanstack/react-query";
import { BadgeCheck, Download, Plus, Search, Trash2, UserRound } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { setParam, useWorkspaceParams } from "../../lib/workspaceParams";

import { api, errorMessage } from "../../api/client";
import { InstallAppAction } from "../../components/InstallAppAction";
import { AdaptiveSheet } from "../../components/ui/AdaptiveSheet";
import { Button } from "../../components/ui/Button";
import { PageHeader } from "../../components/ui/PageHeader";
import { MoneyAmount } from "../../components/ui/MoneyAmount";
import { MoneyInput, PhoneInput, Select, TextInput } from "../../components/ui/Field";
import { LoadMore } from "../../components/ui/LoadMore";
import { SlotPicker } from "../../components/ui/SlotPicker";
import { StatusBadge } from "../../components/ui/StatusBadge";
import { APP_NAME } from "../../lib/brand";
import { copy } from "../../lib/copy";
import { isStandalone, useInstallPrompt } from "../../lib/install";
import { formatPaise, rupeesToPaise } from "../../lib/money";
import { cn, formatDateTime, titleCase } from "../../lib/utils";
import { OrderDetailSheet } from "./OrderDetailSheet";
import { ShopSetupGuide } from "./ShopSetupGuide";
import { useOrderActions } from "./orderActions";
import {
  useCustomerQuery,
  useCustomers,
  useItemDetail,
  useItems,
  useOrderActivity,
  useOrders,
  useToday,
  useWorkspace,
  type CustomerRow,
  type ModifierGroupRow,
} from "./hooks";

/** Fulfilment axis only; payment due is a separate toggle (see below). */
const fulfilmentFilters = [
  { key: "all", label: "All" },
  { key: "requested", label: "Requests" },
  { key: "confirmed", label: "Active" },
  { key: "completed", label: "Done" },
  { key: "closed", label: "Cancelled" },
] as const;

/** Start of the chosen quick range, as an ISO timestamp. */
function rangeStart(range: string): string | undefined {
  const now = new Date();
  if (range === "today") {
    return new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
  }
  if (range === "7d") return new Date(now.getTime() - 7 * 86_400_000).toISOString();
  if (range === "30d") return new Date(now.getTime() - 30 * 86_400_000).toISOString();
  return undefined;
}

export function OrdersPage() {
  const { merchantId, openShare } = useWorkspace();
  const { canInstall, install } = useInstallPrompt();
  const [installed, setInstalled] = useState(false);
  const showInstallBanner = !installed && !isStandalone();
  const { params, update } = useWorkspaceParams();
  const rawFilter = params.get("filter");
  // Legacy deep links: ?filter=unpaid turns the payment toggle on,
  // ?filter=claims opens the claims section (see below).
  const claimsOpen = params.get("claims") === "1" || rawFilter === "claims";
  const setClaimsOpen = (open: boolean) =>
    update((next) => {
      setParam(next, "claims", open ? "1" : null);
      if (next.get("filter") === "claims") next.delete("filter");
    });
  const fulfilment =
    rawFilter && ["requested", "confirmed", "completed", "closed"].includes(rawFilter)
      ? rawFilter
      : "all";
  const setFulfilment = (value: string) =>
    update((next) => setParam(next, "filter", value === "all" ? null : value));
  const unpaidOnly = params.get("unpaid") === "1" || rawFilter === "unpaid";
  const setUnpaidOnly = (on: boolean) =>
    update((next) => {
      setParam(next, "unpaid", on ? "1" : null);
      // The unpaid state now lives in its own param, not the filter axis.
      if (next.get("filter") === "unpaid") next.delete("filter");
    });
  const [query, setQuery] = useState("");
  const rangeParam = params.get("range");
  const range =
    rangeParam && ["today", "7d", "30d"].includes(rangeParam) ? rangeParam : "all";
  const setRange = (value: string) =>
    update((next) => setParam(next, "range", value === "all" ? null : value));
  const [source, setSource] = useState("all");
  const selected = params.get("order");
  const setSelected = (id: string | null) =>
    update((next) => setParam(next, "order", id));
  const newOpen = params.get("new") === "1";

  const customerFilter = params.get("customer");
  const { data, isLoading, hasNext, loadingMore, loadMore } = useOrders(
    merchantId,
    fulfilment,
    query,
    customerFilter ?? undefined,
    {
      paymentDue: unpaidOnly,
      dateFrom: rangeStart(range),
      source: source === "all" ? undefined : (source as "storefront" | "workspace"),
    },
  );
  const { data: today } = useToday(merchantId);
  const orderActivity = useOrderActivity(
    merchantId,
    data?.items.find((order) => order.source === "storefront")?.id ?? null,
    Boolean(data),
  );
  const { data: linkedCustomer } = useCustomerQuery(merchantId, customerFilter);
  const rows = data?.items ?? [];

  const filterCount = (key: string): number | undefined => {
    const counts = data?.counts;
    if (!counts) return undefined;
    if (key === "requested") return counts.requested;
    if (key === "confirmed") return counts.active;
    if (key === "unpaid") return counts.unpaid;
    if (key === "completed") return counts.completed;
    if (key === "closed") return counts.closed;
    return undefined;
  };

  const clearCustomer = () => update((next) => next.delete("customer"));

  const setNew = (open: boolean) =>
    update((next) => setParam(next, "new", open ? "1" : null));

  return (
    <div className="space-y-3">
      <PageHeader
        title="Orders"
        actions={
          <Button size="md" leading={<Plus className="h-4 w-4" />} onClick={() => setNew(true)}>
            New Bill
          </Button>
        }
      />
      {showInstallBanner ? (
        <div className="flex items-center gap-3 rounded-2xl border border-brand-200 bg-brand-50/50 p-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-surface text-brand-700">
            <Download className="h-5 w-5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[15px] font-semibold">Install {APP_NAME}</span>
            <span className="block text-[13px] text-ink-secondary">
              Quick access from your home screen — works offline too.
            </span>
          </span>
          <InstallAppAction
            canInstall={canInstall}
            install={async () => {
              const accepted = await install();
              if (accepted) setInstalled(true);
              return accepted;
            }}
            className="shrink-0 px-3 text-xs"
          />
        </div>
      ) : null}
      <ShopSetupGuide key={merchantId} merchantId={merchantId} onShare={openShare} />
      {today && (today.counts.pending_orders > 0 || today.counts.unverified_claims > 0) ? (
        <div className="space-y-2">
          {today.counts.pending_orders > 0 ? (
            <button
              onClick={() => setFulfilment("requested")}
              className="flex w-full items-center justify-between gap-2 rounded-xl border border-attention-200 bg-attention-50 px-3 py-2.5 text-left text-[13px] font-medium text-attention-700"
            >
              <span>
                {today.counts.pending_orders}{" "}
                {today.counts.pending_orders === 1 ? "new request" : "new requests"} waiting
                to confirm
              </span>
              <span className="underline">View</span>
            </button>
          ) : null}
          {today.counts.unverified_claims > 0 ? (
            <button
              onClick={() => setClaimsOpen(true)}
              className="flex w-full items-center justify-between gap-2 rounded-xl border border-attention-200 bg-attention-50 px-3 py-2.5 text-left text-[13px] font-medium text-attention-700"
            >
              <span>
                {today.counts.unverified_claims}{" "}
                {today.counts.unverified_claims === 1 ? "payment" : "payments"} marked paid —
                verify receipt
              </span>
              <span className="underline">Verify</span>
            </button>
          ) : null}
        </div>
      ) : null}
      {claimsOpen ? (
        <ClaimsSection merchantId={merchantId} onClose={() => setClaimsOpen(false)} />
      ) : null}
      {orderActivity.isError ? (
        <p
          role="status"
          className="rounded-xl bg-attention-50 px-3 py-2 text-[13px] text-attention-700"
        >
          Automatic new-order checks failed. The dashboard will retry; updates may be delayed.
        </p>
      ) : null}

      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
        <input
          type="search"
          aria-label="Search orders and bills"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search order or bill number, customer or phone"
          className="h-11 w-full appearance-none rounded-xl border border-border-strong bg-surface pl-9 pr-3 text-[15px] outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-200"
        />
      </div>

      {customerFilter ? (
        <div className="flex items-center justify-between rounded-xl bg-brand-50 px-3 py-2 text-[13px] text-brand-700">
          <Link
            to={`/app/customers?customer=${customerFilter}`}
            className="flex items-center gap-1.5 underline"
          >
            <UserRound className="h-4 w-4" />
            Orders & bills for {linkedCustomer?.name ?? "one customer"}
          </Link>
          <button onClick={clearCustomer} className="font-medium underline">
            Clear
          </button>
        </div>
      ) : null}

      <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 pb-1">
        {fulfilmentFilters.map((entry) => (
          <button
            key={entry.key}
            aria-pressed={fulfilment === entry.key}
            onClick={() => setFulfilment(entry.key)}
            className={
              fulfilment === entry.key
                ? "min-h-9 shrink-0 rounded-full bg-brand-50 px-3.5 text-[13px] font-medium text-brand-700 ring-1 ring-brand-200"
                : "min-h-9 shrink-0 rounded-full border border-border-subtle bg-surface px-3.5 text-[13px] text-ink-secondary"
            }
          >
            {entry.label}
            {filterCount(entry.key) ? (
              <span className="ml-1 text-xs opacity-70">{filterCount(entry.key)}</span>
            ) : null}
          </button>
        ))}
        <button
          aria-pressed={unpaidOnly}
          onClick={() => setUnpaidOnly(!unpaidOnly)}
          className={
            unpaidOnly
              ? "min-h-9 shrink-0 rounded-full bg-attention-50 px-3.5 text-[13px] font-medium text-attention-700 ring-1 ring-attention-200"
              : "min-h-9 shrink-0 rounded-full border border-border-subtle bg-surface px-3.5 text-[13px] text-ink-secondary"
          }
        >
          Unpaid only
          {filterCount("unpaid") ? (
            <span className="ml-1 text-xs opacity-70">{filterCount("unpaid")}</span>
          ) : null}
        </button>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <Select
          aria-label="Date range"
          value={range}
          onChange={(event) => setRange(event.target.value)}
          className="h-9 text-[13px]"
        >
          <option value="all">Any time</option>
          <option value="today">Today</option>
          <option value="7d">Last 7 days</option>
          <option value="30d">Last 30 days</option>
        </Select>
        <Select
          aria-label="Order source"
          value={source}
          onChange={(event) => setSource(event.target.value)}
          className="h-9 text-[13px]"
        >
          <option value="all">All sources</option>
          <option value="storefront">Online</option>
          <option value="workspace">Counter</option>
        </Select>
      </div>

      {isLoading ? <p className="text-sm text-ink-muted">Loading…</p> : null}

      {rows.length === 0 && !isLoading && !hasNext ? (
        query.trim() || fulfilment !== "all" || unpaidOnly ? (
          <div className="rounded-2xl border border-border-subtle bg-surface p-6 text-center shadow-card">
            <p className="text-base font-semibold">Nothing here</p>
            <p className="mt-1 text-[15px] text-ink-secondary">
              {query.trim()
                ? `No orders or bills match "${query.trim()}".`
                : "No orders or bills in this list right now."}
            </p>
            <Button
              variant="secondary"
              className="mt-4"
              onClick={() => {
                setQuery("");
                setFulfilment("all");
                setUnpaidOnly(false);
              }}
            >
              Show all orders
            </Button>
          </div>
        ) : (
          <div className="rounded-2xl border border-border-subtle bg-surface p-6 text-center shadow-card">
            <p className="text-base font-semibold">{copy.empty.orders.title}</p>
            <p className="mt-1 text-[15px] text-ink-secondary">{copy.empty.orders.body}</p>
            <Button className="mt-4" onClick={() => setNew(true)}>
              {copy.empty.orders.cta}
            </Button>
          </div>
        )
      ) : null}

      <ul className="space-y-2">
          {rows.map((order) => (
            <li key={order.id}>
              <button
                onClick={() => setSelected(order.id)}
                className="w-full rounded-2xl border border-border-subtle bg-surface p-3.5 text-left shadow-card hover:bg-surface-subtle/40"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-[15px] font-medium">
                      {order.order_number}
                      <span className="font-normal text-ink-secondary">
                        {" "}
                        · {order.buyer_name || "Walk-in"}
                      </span>
                    </p>
                    <p className="mt-0.5 text-[13px] text-ink-secondary">
                      {formatDateTime(order.created_at)}
                      {order.buyer_phone ? ` · ${order.buyer_phone}` : ""}
                    </p>
                  </div>
                  <MoneyAmount paise={order.grand_total_paise} />
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  <StatusBadge status={order.order_status} />
                  <StatusBadge status={order.payment_status} />
                  {order.balance_due_paise && order.balance_due_paise > 0 && order.payment_status !== "paid" ? (
                    <span className="text-xs font-medium text-danger-700">
                      {formatPaise(order.balance_due_paise)} due
                    </span>
                  ) : null}
                  {order.invoice_number ? (
                    <span className="text-xs text-ink-muted">{order.invoice_number}</span>
                  ) : null}
                  {order.source === "storefront" ? (
                    <span className="text-xs text-ink-muted">Online</span>
                  ) : null}
                </div>
              </button>
            </li>
          ))}
      </ul>

      <LoadMore
        shown={data?.items.length ?? 0}
        total={data?.total ?? 0}
        hasNext={Boolean(hasNext)}
        loading={loadingMore}
        onLoadMore={loadMore}
      />

      <NewBillSheet
        open={newOpen}
        onOpenChange={setNew}
        onCreated={(id) =>
          update((next) => {
            next.delete("new");
            next.set("order", id);
          })
        }
      />
      <OrderDetailSheet orderId={selected} onOpenChange={() => setSelected(null)} />    </div>
  );
}

interface BillModifier {
  option_id: string;
  group_name: string;
  option_label: string;
  price_delta_paise: number;
}

interface BillLine {
  key: number;
  catalog_item_id: string;
  qty: string;
  variantId: string | null;
  /** Effective unit price from the item/variant, before modifiers. */
  unitPricePaise: number | null;
  modifiers: BillModifier[];
  startsAt: string | null;
  endsAt: string | null;
}

function emptyBillLine(): BillLine {
  return {
    key: Date.now() + Math.random(),
    catalog_item_id: "",
    qty: "1",
    variantId: null,
    unitPricePaise: null,
    modifiers: [],
    startsAt: null,
    endsAt: null,
  };
}

/** Payment claims awaiting verification (opened from Today / attention strip). */
function ClaimsSection({
  merchantId,
  onClose,
}: {
  merchantId: string;
  onClose: () => void;
}) {
  const { data: today } = useToday(merchantId);
  const actions = useOrderActions(merchantId);
  const claims = today?.unverified_claims ?? [];

  return (
    <section className="rounded-2xl border border-attention-200 bg-attention-50 p-3">
      <div className="mb-2 flex items-center justify-between">
        <h2 className="flex items-center gap-1.5 text-[15px] font-semibold text-attention-700">
          <BadgeCheck className="h-4 w-4" /> {copy.customerMarkedPaid}
          {today ? (
            <span className="text-sm font-normal">({today.counts.unverified_claims})</span>
          ) : null}
        </h2>
        <button
          onClick={onClose}
          className="min-h-9 px-2 text-[13px] font-medium text-attention-700 underline"
        >
          Close
        </button>
      </div>
      {claims.length === 0 ? (
        <p className="px-2 pb-2 text-[15px] text-attention-700">
          Nothing to check. All clear!
        </p>
      ) : (
        <ul className="space-y-2">
          {claims.map((claim) => (
            <li key={String(claim.id)} className="rounded-xl bg-surface p-3 shadow-card">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <p className="text-[15px] font-medium">{String(claim.order_number)}</p>
                  <p className="text-[13px] text-ink-secondary">
                    {titleCase(String(claim.payment_mode))}
                    {claim.utr_reference ? ` · UTR ${String(claim.utr_reference)}` : ""}
                  </p>
                </div>
                <MoneyAmount paise={Number(claim.amount_paise)} />
              </div>
              <div className="mt-2 flex gap-2">
                <Button
                  variant="secondary"
                  className="h-9 min-h-9 flex-1 text-[13px]"
                  loading={actions.claimBusy === `${String(claim.id)}:reject`}
                  onClick={() =>
                    void actions.decideClaim(
                      String(claim.order_id),
                      String(claim.id),
                      "reject",
                    )
                  }
                >
                  Not received
                </Button>
                <Button
                  className="h-9 min-h-9 flex-1 text-[13px]"
                  loading={actions.claimBusy === `${String(claim.id)}:verify`}
                  onClick={() =>
                    void actions.decideClaim(
                      String(claim.order_id),
                      String(claim.id),
                      "verify",
                    )
                  }
                >
                  Verify received
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {actions.error ? (
        <p className="mt-2 rounded-xl bg-danger-50 px-3 py-2 text-[13px] text-danger-700">
          {actions.error}
        </p>
      ) : null}
    </section>
  );
}

function NewBillSheet({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (orderId: string) => void;
}) {
  const { merchantId } = useWorkspace();
  const queryClient = useQueryClient();
  const { data: items, isLoading: itemsLoading } = useItems(merchantId);
  const [buyerName, setBuyerName] = useState("");
  const [buyerPhone, setBuyerPhone] = useState("");
  const [customer, setCustomer] = useState<CustomerRow | null>(null);
  const [discountType, setDiscountType] = useState<"none" | "flat" | "percent">("none");
  const [discountValue, setDiscountValue] = useState("");
  const [discountLabel, setDiscountLabel] = useState("");
  const [billNote, setBillNote] = useState("");
  const [lines, setLines] = useState<BillLine[]>([emptyBillLine()]);
  const [newItem, setNewItem] = useState({ name: "", price: "" });
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const activeItems = (items?.items ?? []).filter((item) => item.visibility !== "archived");
  const noItems = !itemsLoading && activeItems.length === 0;

  const estimateLine = (line: BillLine): number => {
    const qty = Number(line.qty) || 0;
    const modifiers = line.modifiers.reduce(
      (sum, modifier) => sum + modifier.price_delta_paise,
      0,
    );
    return Math.round(qty * ((line.unitPricePaise ?? 0) + modifiers));
  };
  const estimateSubtotal = lines.reduce((sum, line) => sum + estimateLine(line), 0);
  const estimateDiscount =
    discountType === "flat"
      ? Math.min(rupeesToPaise(discountValue), estimateSubtotal)
      : discountType === "percent"
        ? Math.round(
            (estimateSubtotal * Math.min(Number(discountValue) || 0, 100)) / 100,
          )
        : 0;
  const estimateTotal = Math.max(0, estimateSubtotal - estimateDiscount);

  const updateLine = (key: number, patch: Partial<BillLine>) =>
    setLines((current) =>
      current.map((line) => (line.key === key ? { ...line, ...patch } : line)),
    );

  const createAndAddItem = async () => {
    const name = newItem.name.trim();
    if (!name) return;
    setCreating(true);
    setError("");
    try {
      const { data, error: apiError } = await api.POST(
        "/api/v1/m/{merchant_id}/catalog/items",
        {
          params: { path: { merchant_id: merchantId } },
          body: {
            name,
            visibility: "public",
            is_featured: false,
            sort_order: 0,
            fulfillment_type: "physical",
            pricing_mode: "fixed",
            billing_cadence: "one_time",
            min_order_qty: 1,
            qty_step: 1,
            is_out_of_stock: false,
            show_when_out_of_stock: true,
            buffer_mins: 0,
            max_bookings_per_slot: 1,
            is_tax_inclusive: true,
            base_price_paise: newItem.price ? rupeesToPaise(newItem.price) : null,
            category_id: null,
            track_inventory: false,
            stock_qty: null,
            cost_price_paise: null,
            tax_rate_bps: null,
            hsn_sac_code: null,
            timing_mode: "none",
            duration_mins: null,
            media: [],
            variant_options: [],
            variants: [],
          },
        },
      );
      if (apiError || !data) throw apiError ?? new Error("Could not create item");
      const created = data as unknown as { id: string };
      await queryClient.invalidateQueries({ queryKey: ["items", merchantId] });
      setLines((current) => {
        const empty = current.find((line) => !line.catalog_item_id);
        if (empty) {
          return current.map((line) =>
            line.key === empty.key
              ? {
                  ...line,
                  catalog_item_id: created.id,
                  variantId: null,
                  modifiers: [],
                  unitPricePaise: newItem.price ? rupeesToPaise(newItem.price) : null,
                }
              : line,
          );
        }
        return [...current, { ...emptyBillLine(), catalog_item_id: created.id }];
      });
      setNewItem({ name: "", price: "" });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setCreating(false);
    }
  };

  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      const payloadLines = lines
        .filter((line) => line.catalog_item_id)
        .map((line) => ({
          catalog_item_id: line.catalog_item_id,
          variant_id: line.variantId,
          selected_modifiers: line.modifiers,
          qty: Number(line.qty),
          item_type: "physical" as const,
          line_discount_paise: 0,
          timing_mode: (line.startsAt ? "exact_slot" : "none") as "exact_slot" | "none",
          starts_at: line.startsAt,
          ends_at: line.endsAt,
        }));
      if (payloadLines.length === 0) throw new Error("Add at least one item");
      const { data, error: apiError } = await api.POST("/api/v1/m/{merchant_id}/orders", {
        params: { path: { merchant_id: merchantId } },
        body: {
          customer_id: customer?.id ?? null,
          buyer_name: buyerName || null,
          buyer_phone: buyerPhone || null,
          customer_note: billNote.trim() || null,
          discount_type: discountType,
          discount_value:
            discountType === "percent"
              ? Math.min(Math.round((Number(discountValue) || 0) * 100), 10000)
              : discountType === "flat"
                ? rupeesToPaise(discountValue)
                : 0,
          discount_label: discountLabel.trim() || null,
          lines: payloadLines,
          confirmed: true,
        },
      });
      if (apiError || !data) throw apiError ?? new Error("Could not save bill");
      await queryClient.invalidateQueries();
      setLines([emptyBillLine()]);
      setBuyerName("");
      setBuyerPhone("");
      setCustomer(null);
      setDiscountType("none");
      setDiscountValue("");
      setDiscountLabel("");
      setBillNote("");
      onOpenChange(false);
      onCreated(String((data as { id: string }).id));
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
      title="New Bill"
      description="Pick items, then save. Customer dues and stock update automatically."
      footer={
        <Button className="w-full" size="lg" loading={busy} onClick={() => void submit()}>
          Save Bill
        </Button>
      }
    >
      <div className="space-y-3">
        <CustomerPicker
          merchantId={merchantId}
          value={customer}
          onPick={(picked) => {
            setCustomer(picked);
            if (picked) {
              setBuyerName(picked.name);
              setBuyerPhone(picked.phone ?? "");
            }
          }}
        />
        <div className="grid grid-cols-2 gap-2">
          <TextInput
            label="Customer name"
            placeholder="Walk-in"
            value={buyerName}
            onChange={(event) => setBuyerName(event.target.value)}
          />
          <PhoneInput
            label="WhatsApp"
            hint="optional"
            value={buyerPhone}
            onChange={(event) => setBuyerPhone(event.target.value)}
          />
        </div>

        <div className="grid grid-cols-2 gap-2">
          <Select
            label="Discount"
            value={discountType}
            onChange={(event) =>
              setDiscountType(event.target.value as "none" | "flat" | "percent")
            }
          >
            <option value="none">No discount</option>
            <option value="flat">Flat ₹</option>
            <option value="percent">Percent %</option>
          </Select>
          {discountType === "flat" ? (
            <MoneyInput
              label="Discount"
              value={discountValue}
              onChange={(event) => setDiscountValue(event.target.value)}
            />
          ) : discountType === "percent" ? (
            <TextInput
              label="Discount %"
              inputMode="decimal"
              value={discountValue}
              onChange={(event) => setDiscountValue(event.target.value)}
            />
          ) : null}
        </div>
        {discountType !== "none" ? (
          <TextInput
            label="Discount label"
            hint="optional"
            placeholder="Festive offer"
            value={discountLabel}
            onChange={(event) => setDiscountLabel(event.target.value)}
          />
        ) : null}
        <TextInput
          label="Note for this bill"
          hint="optional"
          placeholder="Deliver by evening"
          value={billNote}
          onChange={(event) => setBillNote(event.target.value)}
        />

        <div className="space-y-2">
          {lines.map((line) => (
            <div key={line.key} className="space-y-1.5">
              <div className="flex items-end gap-2">
              <div className="min-w-0 flex-1">
                <Select
                  label="Item"
                  value={line.catalog_item_id}
                  onChange={(event) => {
                    const picked = activeItems.find(
                      (item) => item.id === event.target.value,
                    );
                    updateLine(line.key, {
                      catalog_item_id: event.target.value,
                      variantId: null,
                      unitPricePaise: picked?.base_price_paise ?? null,
                      modifiers: [],
                      startsAt: null,
                      endsAt: null,
                    });
                  }}
                >
                  <option value="">Choose item…</option>
                  {activeItems.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                      {item.base_price_paise ? ` · ₹${(item.base_price_paise / 100).toFixed(0)}` : ""}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="w-20">
                <TextInput
                  label="Qty"
                  inputMode="decimal"
                  value={line.qty}
                  onChange={(event) => updateLine(line.key, { qty: event.target.value })}
                />
              </div>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Remove line"
                onClick={() => setLines((current) => current.filter((row) => row.key !== line.key))}
              >
                <Trash2 className="h-4 w-4" />
              </Button>
              </div>
              <BillLineOptions
                merchantId={merchantId}
                line={line}
                onChange={(patch) => updateLine(line.key, patch)}
              />
              {line.unitPricePaise != null ? (
                <p className="text-right text-xs text-ink-muted">
                  {formatPaise(estimateLine(line))}
                </p>
              ) : null}
            </div>
          ))}
        </div>
        <div className="flex gap-2">
          <Button
            variant="secondary"
            className="flex-1"
            leading={<Plus className="h-4 w-4" />}
            onClick={() => setLines((current) => [...current, emptyBillLine()])}
          >
            Add item
          </Button>
        </div>
        {noItems ? (
          <p className="rounded-xl border border-dashed border-border-strong px-3 py-2 text-center text-[13px] text-ink-secondary">
            No items in your shop yet - create your first one here.
          </p>
        ) : null}
        {noItems ? (
          <div className="space-y-2 rounded-xl border border-border-subtle bg-surface-subtle/50 p-3">
            <p className="text-[13px] font-medium text-ink-secondary">
              Create an item and add it to this bill
            </p>
            <TextInput
              label="Name"
              autoFocus
              placeholder="Sugar 1kg"
              value={newItem.name}
              onChange={(event) =>
                setNewItem((current) => ({ ...current, name: event.target.value }))
              }
            />
            <MoneyInput
              label="Price"
              hint="optional"
              placeholder="0"
              value={newItem.price}
              onChange={(event) =>
                setNewItem((current) => ({ ...current, price: event.target.value }))
              }
            />
            <Button
              className="w-full"
              loading={creating}
              disabled={!newItem.name.trim()}
              onClick={() => void createAndAddItem()}
            >
              Create & add to bill
            </Button>
          </div>
        ) : null}
        {estimateSubtotal > 0 ? (
          <div className="rounded-xl bg-surface-subtle px-3 py-2 text-[13px]">
            <div className="flex justify-between">
              <span className="text-ink-secondary">Items</span>
              <span className="tabular-nums">{formatPaise(estimateSubtotal)}</span>
            </div>
            {estimateDiscount ? (
              <div className="flex justify-between">
                <span className="text-ink-secondary">Discount</span>
                <span className="tabular-nums">-{formatPaise(estimateDiscount)}</span>
              </div>
            ) : null}
            <div className="mt-1 flex justify-between border-t border-border-subtle pt-1 font-semibold">
              <span>Estimated total</span>
              <span className="tabular-nums">{formatPaise(estimateTotal)}</span>
            </div>
            <p className="mt-1 text-xs text-ink-muted">
              Final total is calculated when you save.
            </p>
          </div>
        ) : null}
        {error ? (
          <p className="rounded-xl bg-danger-50 px-3 py-2 text-[13px] text-danger-700">{error}</p>
        ) : null}
      </div>
    </AdaptiveSheet>
  );
}

/** Type-to-search customer lookup for the bill; picking links the khata. */
function CustomerPicker({
  merchantId,
  value,
  onPick,
}: {
  merchantId: string;
  value: CustomerRow | null;
  onPick: (customer: CustomerRow | null) => void;
}) {
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);

  if (value) {
    return (
      <div className="flex items-center justify-between gap-2 rounded-xl bg-brand-50 px-3 py-2 text-[13px] text-brand-700">
        <span className="min-w-0 truncate">
          Linked to {value.name}
          {value.phone ? ` · ${value.phone}` : ""}
        </span>
        <button
          type="button"
          className="shrink-0 font-medium underline"
          onClick={() => onPick(null)}
        >
          Change
        </button>
      </div>
    );
  }

  return (
    <div>
      <TextInput
        label="Find customer"
        hint="optional · links khata"
        placeholder="Type name or phone"
        value={search}
        onChange={(event) => {
          setSearch(event.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
      />
      {open && search.trim() ? (
        <CustomerResults
          merchantId={merchantId}
          search={search}
          onPick={(customer) => {
            onPick(customer);
            setSearch("");
            setOpen(false);
          }}
        />
      ) : null}
    </div>
  );
}

function CustomerResults({
  merchantId,
  search,
  onPick,
}: {
  merchantId: string;
  search: string;
  onPick: (customer: CustomerRow) => void;
}) {
  const { data } = useCustomers(merchantId, search);
  const results = (data?.items ?? []).slice(0, 8);
  return (
    <ul className="mt-1 max-h-44 overflow-y-auto rounded-xl border border-border-subtle bg-surface py-1 shadow-card">
      {results.length === 0 ? (
        <li className="px-3 py-2 text-[13px] text-ink-muted">
          No matches - this bill saves as a new customer.
        </li>
      ) : (
        results.map((customer) => (
          <li key={customer.id}>
            <button
              type="button"
              className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-[14px] hover:bg-surface-subtle"
              onClick={() => onPick(customer)}
            >
              <span className="min-w-0 truncate">{customer.name}</span>
              <span className="shrink-0 text-xs text-ink-muted">
                {customer.phone ?? ""}
              </span>
            </button>
          </li>
        ))
      )}
    </ul>
  );
}

/** Inline variant + add-on picker for one bill line. */
function BillLineOptions({
  merchantId,
  line,
  onChange,
}: {
  merchantId: string;
  line: BillLine;
  onChange: (patch: Partial<BillLine>) => void;
}) {
  const { data: detail } = useItemDetail(merchantId, line.catalog_item_id || null);
  const variants = (detail?.variants ?? []).filter((entry) => entry.is_active !== false);
  const groups = (detail?.modifier_groups ?? [])
    .filter((group) => group.is_active !== false)
    .map((group) => ({
      ...group,
      options: group.options.filter((option) => option.is_active !== false),
    }))
    .filter((group) => group.options.length > 0);
  const needsSlot = detail?.timing_mode === "exact_slot";

  if (!line.catalog_item_id || (variants.length === 0 && groups.length === 0 && !needsSlot))
    return null;

  const chosen = new Set(line.modifiers.map((modifier) => modifier.option_id));

  const toggle = (group: ModifierGroupRow, optionId: string) => {
    const next = new Set(chosen);
    if (next.has(optionId)) {
      next.delete(optionId);
    } else {
      if (group.selection_type === "single") {
        for (const option of group.options) next.delete(option.id);
      } else if (
        group.max_select &&
        group.options.filter((option) => next.has(option.id)).length >= group.max_select
      ) {
        return;
      }
      next.add(optionId);
    }
    onChange({
      modifiers: groups.flatMap((group) =>
        group.options
          .filter((option) => next.has(option.id))
          .map((option) => ({
            option_id: option.id,
            group_name: group.name,
            option_label: option.label,
            price_delta_paise: Number(option.price_delta_paise ?? 0),
          })),
      ),
    });
  };

  return (
    <div className="space-y-1.5 rounded-lg bg-surface-subtle/60 px-2 py-1.5">
      {variants.length ? (
        <div className="flex flex-wrap items-center gap-1">
          <span
            className={cn(
              "text-[11px] font-medium",
              line.variantId ? "text-ink-muted" : "text-attention-700",
            )}
          >
            Option
          </span>
          {variants.map((entry) => (
            <button
              key={entry.id}
              type="button"
              aria-pressed={line.variantId === entry.id}
              onClick={() =>
                onChange({
                  variantId: entry.id,
                  unitPricePaise: entry.price_paise ?? line.unitPricePaise,
                })
              }
              className={cn(
                "rounded-full border px-2 py-0.5 text-[11px] font-medium",
                line.variantId === entry.id
                  ? "border-brand-600 bg-brand-50 text-brand-700"
                  : "border-border-strong bg-surface text-ink-secondary",
              )}
            >
              {entry.label}
              {entry.price_paise != null ? ` · ₹${entry.price_paise / 100}` : ""}
            </button>
          ))}
        </div>
      ) : null}
      {groups.map((group) => {
        const count = group.options.filter((option) => chosen.has(option.id)).length;
        const short = group.is_required && count < Math.max(group.min_select, 1);
        return (
          <div key={group.id} className="flex flex-wrap items-center gap-1">
            <span
              className={cn(
                "text-[11px] font-medium",
                short ? "text-attention-700" : "text-ink-muted",
              )}
            >
              {group.name}
            </span>
            {group.options.map((option) => {
              const active = chosen.has(option.id);
              const delta = Number(option.price_delta_paise ?? 0);
              return (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => toggle(group, option.id)}
                  className={cn(
                    "rounded-full border px-2 py-0.5 text-[11px] font-medium",
                    active
                      ? "border-brand-600 bg-brand-50 text-brand-700"
                      : "border-border-strong bg-surface text-ink-secondary",
                  )}
                >
                  {option.label}
                  {delta ? ` +₹${delta / 100}` : ""}
                </button>
              );
            })}
          </div>
        );
      })}
      {needsSlot ? (
        <div className="w-full">
          <p className="mb-1 text-[11px] font-medium text-ink-muted">Time slot</p>
          <SlotPicker
            merchantId={merchantId}
            itemId={line.catalog_item_id}
            variantId={line.variantId}
            modifierIds={line.modifiers.map((modifier) => modifier.option_id)}
            qty={Math.max(1, Math.round(Number(line.qty) || 1))}
            value={
              line.startsAt && line.endsAt
                ? { startsAt: line.startsAt, endsAt: line.endsAt }
                : null
            }
            onChange={(slot) =>
              onChange({
                startsAt: slot?.startsAt ?? null,
                endsAt: slot?.endsAt ?? null,
              })
            }
          />
        </div>
      ) : null}
    </div>
  );
}

