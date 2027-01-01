import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CalendarClock,
  Check,
  CheckSquare,
  Download,
  IndianRupee,
  Plus,
  Repeat,
  SlidersHorizontal,
  UserRound,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { setParam, useWorkspaceParams } from "../../lib/workspaceParams";

import { api, errorMessage } from "../../api/client";
import { useAuth } from "../../auth/AuthProvider";
import { InstallAppAction } from "../../components/InstallAppAction";
import { AdaptiveSheet } from "../../components/ui/AdaptiveSheet";
import { Button } from "../../components/ui/Button";
import { PageHeader } from "../../components/ui/PageHeader";
import { MoneyAmount } from "../../components/ui/MoneyAmount";
import { MoneyInput, SearchInput, Select, TextInput } from "../../components/ui/Field";
import { LoadMore } from "../../components/ui/LoadMore";
import { UndoToast } from "../../components/ui/UndoToast";
import { TrialMilestoneBar } from "../growth/TrialMilestoneBar";
import { StatusBadge } from "../../components/ui/StatusBadge";
import { APP_NAME } from "../../lib/brand";
import { copy } from "../../lib/copy";
import { endExclusiveYmd, isYmd, startOfYmd, ymdShift } from "../../lib/date";
import { isStandalone, useInstallPrompt } from "../../lib/install";
import { formatPaise, rupeesToPaise } from "../../lib/money";
import { hasPermission } from "../../lib/permissions";
import { shopSetupGuideActiveKey } from "../../lib/setupGuide";
import { formatDate, formatDateTime, formatDmy, formatTime, titleCase } from "../../lib/utils";
import { AsyncCombobox } from "../../components/ui/AsyncCombobox";
import { NewOrderSheet } from "./NewOrderSheet";
import { OrderDetailSheet } from "./OrderDetailSheet";
import { PaymentDetailSheet } from "./PaymentDetailSheet";
import { ShopSetupGuide } from "./ShopSetupGuide";
import { useOrderActions } from "./orderActions";
import { paymentDecisionWaLink } from "./paymentNotify";
import {
  useCustomerQuery,
  useOrderActivity,
  useOrders,
  useShopCapabilities,
  useShopSetupSummary,
  useSubscription,
  useToday,
  useWorkspace,
  type CustomerRow,
  type ItemRow,
  type TaskRow,
  type OrderPaymentFilter,
  type OrderRow,
} from "./hooks";
import { toLocalIso } from "./schedule/DateStripBar";

function orderDayKey(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

function orderDayLabel(iso: string): string {
  const key = orderDayKey(iso);
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (key === orderDayKey(today.toISOString())) return "Today";
  if (key === orderDayKey(yesterday.toISOString())) return "Yesterday";
  return formatDate(iso);
}

const SORT_OPTIONS = ["newest", "oldest", "amount_desc", "amount_asc", "due_desc"] as const;
type OrderSort = (typeof SORT_OPTIONS)[number];

const SORT_LABELS: Record<OrderSort, string> = {
  newest: "Newest first",
  oldest: "Oldest first",
  amount_desc: "Amount: high to low",
  amount_asc: "Amount: low to high",
  due_desc: "Due first",
};

/** "due" is the quick chip (has_balance_due); the rest map to payment_status. */
const PAYMENT_OPTIONS: Array<{ value: "all" | OrderPaymentFilter; label: string; hint: string }> = [
  { value: "all", label: "All payments", hint: "Paid, unpaid and part-paid" },
  { value: "due", label: "Due", hint: "Unpaid or part-paid, money still owed" },
  { value: "unpaid", label: "Unpaid only", hint: "Nothing paid yet" },
  { value: "partial", label: "Part-paid", hint: "Some paid, balance remaining" },
  { value: "paid", label: "Paid", hint: "Fully paid" },
];
type PaymentFilter = (typeof PAYMENT_OPTIONS)[number]["value"];

const SOURCE_OPTIONS = [
  { value: "all", label: "All sources" },
  { value: "storefront", label: "Storefront orders" },
  { value: "workspace", label: "Orders made in shop" },
  { value: "recurring", label: "Recurring bills" },
] as const;
type SourceFilter = (typeof SOURCE_OPTIONS)[number]["value"];

type OrderStatusFilter = "all" | "requested" | "accepted" | "completed" | "cancelled";

const STATUS_OPTIONS: Array<{ value: OrderStatusFilter; label: string }> = [
  { value: "all", label: "All statuses" },
  { value: "requested", label: "New" },
  { value: "accepted", label: "Accepted" },
  { value: "completed", label: "Completed" },
  { value: "cancelled", label: "Cancelled" },
];

interface RecurringPlanRow {
  id: string;
  title: string;
  customer_name?: string | null;
  next_due_date?: string | null;
  recurring_interval?: string | null;
  unit_price_paise: number;
}

const compactButtonClass = "h-9 min-h-9 px-3 text-[13px]";
const compactFooterButtonClass = "h-9 min-h-9 flex-1 px-3 text-[13px]";
const compactModalFooterButtonClass = "h-9 min-h-9 w-full px-3 text-[13px]";

export function OrdersPage() {
  const { merchantId, openShare } = useWorkspace();
  const { canInstall, install } = useInstallPrompt();
  const [installed, setInstalled] = useState(false);
  const { params, update } = useWorkspaceParams();
  const rawFilter = params.get("filter");
  // Attention triage panels: the header chips open bottom sheets,
  // driven by one ?panel= param so back/deep-links behave identically.
  // Legacy ?claims=1 / ?filter=claims deep links map to the claims sheet.
  const panelParam = params.get("panel");
  const legacyClaims = params.get("claims") === "1" || rawFilter === "claims";
  const panel: "claims" | "bills" | "tasks" | null =
    panelParam === "claims" || panelParam === "bills" || panelParam === "tasks"
      ? panelParam
      : legacyClaims
        ? "claims"
        : null;
  const setPanel = (next: "claims" | "bills" | "tasks" | null) =>
    update((nextParams) => {
      setParam(nextParams, "panel", next);
      nextParams.delete("claims");
      if (nextParams.get("filter") === "claims") nextParams.delete("filter");
    });
  const statusFilter: OrderStatusFilter =
    rawFilter && ["requested", "accepted", "completed", "cancelled"].includes(rawFilter)
      ? (rawFilter as OrderStatusFilter)
      : "all";
  const setStatusFilter = (value: string) =>
    update((next) => setParam(next, "filter", value === "all" ? null : value));
  // Payment axis (?pay=). Legacy ?unpaid=1 / ?filter=unpaid mean "due".
  const payParam = params.get("pay");
  const legacyDue = params.get("unpaid") === "1" || rawFilter === "unpaid";
  const paymentFilter: PaymentFilter =
    payParam && PAYMENT_OPTIONS.some((option) => option.value === payParam)
      ? (payParam as PaymentFilter)
      : legacyDue
        ? "due"
        : "all";
  const setPaymentFilter = (value: PaymentFilter) =>
    update((next) => {
      setParam(next, "pay", value === "all" ? null : value);
      next.delete("unpaid");
      if (next.get("filter") === "unpaid") next.delete("filter");
    });
  const dueOnly = paymentFilter === "due";
  const sourceParam = params.get("source");
  const sourceFilter: SourceFilter = SOURCE_OPTIONS.some((option) => option.value === sourceParam)
    ? (sourceParam as SourceFilter)
    : "all";
  const setSourceFilter = (value: SourceFilter) =>
    update((next) => setParam(next, "source", value === "all" ? null : value));

  // Search text lives in ?q= (so links/refresh preserve it); the input keeps
  // a local mirror and a debounced timer writes the trimmed value to the URL.
  // A timer (not a deferred value) so clear-all cancels any pending write
  // instead of a stale value resurrecting ?q= after the clear.
  const qParam = params.get("q") ?? "";
  const [searchText, setSearchText] = useState(qParam);
  const lastWrittenQ = useRef<string | null>(null);
  useEffect(() => {
    const trimmed = searchText.trim();
    if (trimmed === qParam) return;
    const timer = setTimeout(() => {
      lastWrittenQ.current = trimmed;
      update((next) => setParam(next, "q", trimmed || null));
    }, 300);
    return () => clearTimeout(timer);
  }, [searchText, qParam, update]);
  useEffect(() => {
    // External changes (clear-all, deep link) reset the input; our own write
    // must not, or a trailing space would vanish mid-typing.
    if (qParam !== lastWrittenQ.current) setSearchText(qParam);
  }, [qParam]);
  const query = qParam;
  const rawFrom = params.get("from");
  const rawTo = params.get("to");
  const fromParam = isYmd(rawFrom) ? rawFrom : null;
  const toParam = isYmd(rawTo) ? rawTo : null;
  const effectiveTo = toParam ?? fromParam;
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const applyDateRange = (from: string | null, to: string | null) => {
    update((next) => {
      if (from) next.set("from", from);
      else next.delete("from");
      if (to) next.set("to", to);
      else next.delete("to");
      next.delete("range");
    });
  };
  const dateLabel = (() => {
    if (!fromParam) return "All dates";
    const today = ymdShift(0);
    if (fromParam === today && effectiveTo === today) return "Today";
    if (fromParam === ymdShift(-1) && effectiveTo === ymdShift(-1)) return "Yesterday";
    if (fromParam === ymdShift(-6) && effectiveTo === today) return "Last 7 days";
    if (fromParam === ymdShift(-29) && effectiveTo === today) return "Last 30 days";
    return effectiveTo && effectiveTo !== fromParam
      ? `${formatDate(startOfYmd(fromParam))} – ${formatDate(startOfYmd(effectiveTo))}`
      : formatDate(startOfYmd(fromParam));
  })();
  const sortParam = params.get("sort");
  const sort: OrderSort = (SORT_OPTIONS as readonly string[]).includes(sortParam ?? "")
    ? (sortParam as OrderSort)
    : "newest";
  const setSort = (value: string) =>
    update((next) => setParam(next, "sort", value === "newest" ? null : value));
  const selected = params.get("order");
  const setSelected = (id: string | null) =>
    update((next) => setParam(next, "order", id));
  const newOpen = params.get("new") === "1";

  const customerFilter = params.get("customer");
  const { data, isLoading, isFetching, hasNext, loadingMore, loadMore } = useOrders(
    merchantId,
    statusFilter,
    query,
    customerFilter ?? undefined,
    {
      paymentStatus: paymentFilter === "all" ? undefined : paymentFilter,
      source: sourceFilter === "all" ? undefined : sourceFilter,
      dateFrom: fromParam ? startOfYmd(fromParam) : undefined,
      dateTo: effectiveTo ? endExclusiveYmd(effectiveTo) : undefined,
      sort,
    },
  );
  const navigate = useNavigate();
  const { membership } = useAuth();
  const { data: today } = useToday(merchantId);
  const { slots } = useShopCapabilities(merchantId);
  const { data: subscriptionOverview } = useSubscription(merchantId);
  const setup = useShopSetupSummary(merchantId, true, 0);
  const orderActions = useOrderActions(merchantId);
  const [newSubOpen, setNewSubOpen] = useState(false);
  const [pendingPaymentId, setPendingPaymentId] = useState<string | null>(null);
  const [paymentRequestDetail, setPaymentRequestDetail] = useState<
    Record<string, unknown> | null
  >(null);
  const [toast, setToast] = useState<{ message: string } | null>(null);
  const [localSetupGuideActive] = useState(
    () => localStorage.getItem(shopSetupGuideActiveKey(merchantId)) === "1",
  );
  const serverSetupGuideActive = setup.data?.merchant?.settings?.setup_guide?.active;
  const setupGuideActive =
    serverSetupGuideActive === false
      ? false
      : (serverSetupGuideActive ?? localSetupGuideActive);
  // The install prompt waits until the three-step setup guide is finished
  // (and its done state is saved), so new shops focus on setup first.
  const showInstallBanner =
    setup.isSuccess && !setupGuideActive && !installed && !isStandalone();

  // Recurring bills due (moved here from the retired Today page).
  const plansQuery = useQuery({
    queryKey: ["recurring-plans", merchantId],
    enabled: panel === "bills",
    queryFn: async () => {
      const { data, error } = await api.GET("/api/v1/m/{merchant_id}/recurring-plans", {
        params: {
          path: { merchant_id: merchantId },
          query: { status: "active", limit: 200, offset: 0 },
        },
      });
      if (error) throw error;
      return data as unknown as { items: RecurringPlanRow[]; total: number };
    },
  });
  const duePlans = useMemo(() => {
    const on = today?.date ?? toLocalIso(new Date());
    return (plansQuery.data?.items ?? []).filter(
      (plan) => plan.next_due_date && String(plan.next_due_date).slice(0, 10) <= on,
    );
  }, [plansQuery.data, today?.date]);
  const billNow = async (planId: string) => {
    if (await orderActions.billNow(planId)) {
      setToast({ message: "Bill created" });
      void plansQuery.refetch();
    }
  };
  const billAllDue = async () => {
    const billed = await orderActions.billAllDue();
    if (billed !== null) {
      setToast({
        message:
          billed === 0
            ? "No bills generated"
            : `${billed} bill${billed === 1 ? "" : "s"} generated`,
      });
      void plansQuery.refetch();
    }
  };
  const orderActivity = useOrderActivity(
    merchantId,
    data?.items.find((order) => order.source === "storefront")?.id ?? null,
    Boolean(data),
  );
  const { data: linkedCustomer } = useCustomerQuery(merchantId, customerFilter);
  const rows = data?.items ?? [];
  const orderCounts = data?.counts;
  const filteredDuePaise = data?.filteredDuePaise ?? 0;
  const dueAmountText = formatPaise(filteredDuePaise).replace("₹", "").trim();

  const clearCustomer = () => update((next) => next.delete("customer"));

  const setNew = (open: boolean) =>
    update((next) => setParam(next, "new", open ? "1" : null));

  // Filters-button badge: axes that live only in the sheet. New, accepted
  // and due have their own summary cards above the search bar.
  const sheetFilterCount =
    (statusFilter === "completed" || statusFilter === "cancelled" ? 1 : 0) +
    (paymentFilter !== "all" && paymentFilter !== "due" ? 1 : 0) +
    (fromParam ? 1 : 0) +
    (sort !== "newest" ? 1 : 0) +
    (sourceFilter !== "all" ? 1 : 0);
  const sheetHasActiveFilters =
    statusFilter !== "all" ||
    paymentFilter !== "all" ||
    Boolean(fromParam) ||
    sort !== "newest" ||
    sourceFilter !== "all";
  // Customer has its own banner in the toolbar, so it is not a pill here.
  const hasActivePills =
    (statusFilter === "completed" || statusFilter === "cancelled") ||
    Boolean(fromParam) ||
    (paymentFilter !== "all" && paymentFilter !== "due") ||
    sort !== "newest" ||
    sourceFilter !== "all";
  const showFilterRow = hasActivePills || statusFilter !== "all" || dueOnly;

  const clearAllFilters = () => {
    setSearchText("");
    update((next) => {
      next.delete("q");
      next.delete("filter");
      next.delete("pay");
      next.delete("unpaid");
      next.delete("from");
      next.delete("to");
      next.delete("range");
      next.delete("sort");
      next.delete("source");
      next.delete("customer");
    });
  };
  const clearSheetFilters = () => {
    update((next) => {
      next.delete("filter");
      next.delete("pay");
      next.delete("unpaid");
      next.delete("from");
      next.delete("to");
      next.delete("range");
      next.delete("sort");
      next.delete("source");
    });
  };

  const datePresets: Array<{ label: string; apply: () => void }> = [
    { label: "All dates", apply: () => applyDateRange(null, null) },
    { label: "Today", apply: () => applyDateRange(ymdShift(0), ymdShift(0)) },
    { label: "Yesterday", apply: () => applyDateRange(ymdShift(-1), ymdShift(-1)) },
    { label: "Last 7 days", apply: () => applyDateRange(ymdShift(-6), ymdShift(0)) },
    { label: "Last 30 days", apply: () => applyDateRange(ymdShift(-29), ymdShift(0)) },
  ];

  // Day groups only for the unfiltered "All" view; filtered/searched lists
  // stay flat (headers would just repeat the same day).
  const grouping =
    statusFilter === "all" &&
    paymentFilter === "all" &&
    sourceFilter === "all" &&
    !query.trim() &&
    !customerFilter &&
    !fromParam;
  const dayGroups = useMemo(() => {
    if (!grouping) return null;
    const groups: Array<{ key: string; label: string; items: OrderRow[] }> = [];
    for (const order of rows) {
      const key = orderDayKey(order.created_at);
      const last = groups[groups.length - 1];
      if (last?.key === key) last.items.push(order);
      else groups.push({ key, label: orderDayLabel(order.created_at), items: [order] });
    }
    return groups;
  }, [grouping, rows]);

  const renderOrderCard = (order: OrderRow, grouped: boolean) => {
    const due = order.balance_due_paise ?? 0;
    const cancelled = order.order_status === "cancelled";
    const extraItems = (order.item_count ?? 0) - 3;
    const itemLine = order.items_summary
      ? order.items_summary + (extraItems > 0 ? ` +${extraItems} more` : "")
      : order.item_count
        ? `${order.item_count} item${order.item_count === 1 ? "" : "s"}`
        : null;
    const meta = [
      itemLine,
      grouped ? formatTime(order.created_at) : formatDateTime(order.created_at),
    ]
      .filter(Boolean)
      .join(" · ");
    // Channel only when it is not the default in-shop bill: storefront and
    // recurring orders are the ones a merchant scans for here.
    const sourceLabel =
      order.source === "storefront"
        ? "Storefront"
        : order.source === "recurring"
          ? "Recurring"
          : null;
    return (
      <button
        onClick={() => setSelected(order.id)}
        className="w-full spatial-card rounded-2xl p-3.5 text-left shadow-e3 hover:bg-surface-subtle/40"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate text-[15px] font-semibold">{order.buyer_name || "Walk-in"}</p>
            <p className="mt-0.5 truncate text-[13px] text-ink-secondary">{meta}</p>
          </div>
          <div className="shrink-0 text-right">
            <span className={cancelled ? "text-ink-muted line-through" : undefined}>
              <MoneyAmount paise={order.grand_total_paise} tone={cancelled ? "muted" : undefined} />
            </span>
            {due > 0 && !cancelled && order.payment_status !== "paid" ? (
              <span className="block text-[13px] font-medium text-danger-700">
                {formatPaise(due)} due
              </span>
            ) : null}
          </div>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <StatusBadge status={order.order_status} />
          <StatusBadge status={order.payment_status} />
          {sourceLabel ? (
            <span className="spatial-chip inline-flex items-center rounded-full border border-border-subtle bg-surface-subtle px-2.5 py-0.5 text-[13px] font-medium leading-tight text-ink-secondary">
              {sourceLabel}
            </span>
          ) : null}
        </div>
      </button>
    );
  };

  const filterPill = (label: string, onClear: () => void) => (
    <button
      type="button"
      onClick={onClear}
      aria-label={`Clear filter: ${label}`}
      className="flex min-h-9 items-center gap-1 rounded-full bg-brand-50 px-2.5 text-[13px] font-medium text-brand-700 ring-1 ring-brand-200"
    >
      {label}
      <X className="h-3.5 w-3.5" />
    </button>
  );

  const openFilters = () => {
    setCustomFrom(fromParam ?? "");
    setCustomTo(toParam ?? "");
    setFiltersOpen(true);
  };

  const radioRow = (
    rowKey: string,
    active: boolean,
    label: string,
    onPick: () => void,
    hint?: string,
  ) => (
    <button
      key={rowKey}
      type="button"
      role="radio"
      aria-checked={active}
      onClick={onPick}
      className="spatial-row flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left"
    >
      <span
        className={
          active
            ? "grid h-5 w-5 shrink-0 place-items-center rounded-full bg-brand-600 text-ink-inverse"
            : "h-5 w-5 shrink-0 rounded-full border border-border-strong bg-surface"
        }
      >
        {active ? <Check className="h-3 w-3" /> : null}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-medium text-ink-primary">{label}</span>
        {hint ? <span className="block text-[13px] text-ink-secondary">{hint}</span> : null}
      </span>
    </button>
  );

  const sheetSection = (title: string, children: ReactNode, below?: ReactNode) => (
    <section>
      <h3 className="spatial-label px-3 pb-1 uppercase tracking-wide">
        {title}
      </h3>
      <div role="radiogroup" aria-label={title}>
        {children}
      </div>
      {below}
    </section>
  );

  return (
    <div className="space-y-3">
      <PageHeader
        title="Orders"
        balanced
        actions={
          <>
            {slots ? (
              <Button
                variant="secondary"
                className={compactButtonClass}
                leading={<CalendarClock className="h-4 w-4" />}
                onClick={() => navigate("/app/appointments")}
              >
                Appointments
              </Button>
            ) : null}
            <Button
              className={compactButtonClass}
              leading={<Plus className="h-4 w-4" />}
              onClick={() => setNew(true)}
            >
              New Order
            </Button>
          </>
        }
      />

      {/* Clickable status summary cards: the quick filters above search. */}
      <div className="grid grid-cols-3 gap-2" aria-label="Order summary">
        {(
          [
            {
              key: "requested",
              label: "New",
              count: orderCounts?.requested,
              active: statusFilter === "requested",
              attention: false,
              onClick: () =>
                setStatusFilter(statusFilter === "requested" ? "all" : "requested"),
            },
            {
              key: "accepted",
              label: "Accepted",
              count: orderCounts?.accepted,
              active: statusFilter === "accepted",
              attention: false,
              onClick: () =>
                setStatusFilter(statusFilter === "accepted" ? "all" : "accepted"),
            },
            {
              key: "due",
              label: "Payment Due",
              count: orderCounts?.unpaid,
              active: dueOnly,
              attention: true,
              onClick: () => setPaymentFilter(dueOnly ? "all" : "due"),
            },
          ] as const
        ).map((card) => (
          <button
            key={card.key}
            type="button"
            aria-pressed={card.active}
            aria-label={
              card.key === "due" && card.active && orderCounts
                ? `Payment Due, ${card.count} orders, ${formatPaise(filteredDuePaise)} due`
                : undefined
            }
            onClick={card.onClick}
            className={
              card.active
                ? card.attention
                  ? "spatial-card min-w-0 rounded-2xl bg-attention-50 px-3 py-2.5 text-center ring-2 ring-attention-200"
                  : "spatial-card min-w-0 rounded-2xl bg-brand-50 px-3 py-2.5 text-center ring-2 ring-brand-200"
                : "spatial-card min-w-0 rounded-2xl px-3 py-2.5 text-center transition-colors hover:bg-surface-subtle/60"
            }
          >
            <span
              className={
                card.active
                  ? card.attention
                    ? "block truncate text-[11px] font-semibold uppercase tracking-wide text-attention-700"
                    : "block truncate text-[11px] font-semibold uppercase tracking-wide text-brand-700"
                  : "block truncate text-[11px] font-semibold uppercase tracking-wide text-ink-muted"
              }
            >
              {card.label}
            </span>
            <span className="mt-0.5 block text-lg font-semibold tabular-nums">
              {orderCounts ? card.count : "–"}
            </span>
          </button>
        ))}
      </div>

      {/* Search + active filter pills: sticky on scroll. */}
      <div className="spatial-glass sticky top-[calc(3.5rem+env(safe-area-inset-top))] z-20 -mx-4 space-y-2 border-x-0 border-t-0 px-4 py-2 md:top-0">
        <div className="flex min-w-0 items-center gap-2">
          <div className="min-w-0 flex-1">
            <SearchInput
              aria-label="Search orders and bills"
              className="h-9 text-[13px]"
              value={searchText}
              onChange={(event) => setSearchText(event.target.value)}
              onClear={() => setSearchText("")}
              loading={isFetching || searchText.trim() !== query}
              placeholder="Search orders…"
            />
          </div>
          <button
            type="button"
            onClick={openFilters}
            aria-label={
              sheetFilterCount > 0 ? `Filters, ${sheetFilterCount} active` : "Filters"
            }
            className="spatial-chip relative flex h-9 min-h-9 shrink-0 items-center gap-1.5 rounded-full border border-border-subtle bg-surface px-3 text-[13px] font-medium text-ink-secondary"
          >
            <SlidersHorizontal className="h-4 w-4" />
            Filters
            {sheetFilterCount > 0 ? (
              <span className="grid h-5 min-w-5 place-items-center rounded-full bg-brand-600 px-1 text-[11px] font-semibold text-ink-inverse">
                {sheetFilterCount}
              </span>
            ) : null}
          </button>
        </div>

        {showFilterRow ? (
          <div className="flex flex-wrap items-center gap-1.5">
            {statusFilter !== "all" &&
            statusFilter !== "requested" &&
            statusFilter !== "accepted"
              ? filterPill(
                  STATUS_OPTIONS.find((option) => option.value === statusFilter)?.label ??
                    statusFilter,
                  () => setStatusFilter("all"),
                )
              : null}
            {fromParam
              ? filterPill(dateLabel, () => applyDateRange(null, null))
              : null}
            {paymentFilter !== "all" && paymentFilter !== "due"
              ? filterPill(
                  PAYMENT_OPTIONS.find((option) => option.value === paymentFilter)?.label ??
                    paymentFilter,
                  () => setPaymentFilter("all"),
                )
              : null}
            {sort !== "newest"
              ? filterPill(SORT_LABELS[sort], () => setSort("newest"))
              : null}
            {sourceFilter !== "all"
              ? filterPill(
                  SOURCE_OPTIONS.find((option) => option.value === sourceFilter)?.label ??
                    sourceFilter,
                  () => setSourceFilter("all"),
                )
              : null}
            <button
              type="button"
              onClick={clearAllFilters}
              className="min-h-8 px-1.5 text-[13px] font-medium text-brand-700 underline"
            >
              Clear all
            </button>
          </div>
        ) : null}

        {customerFilter ? (
          <div className="spatial-banner flex items-center justify-between rounded-xl bg-brand-50 border-brand-200 px-3 py-2 text-[13px] text-brand-700">
            <Link
              to={`/app/customers/${customerFilter}`}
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
      </div>

      {data ? (
        <p className="px-1 text-[13px] text-ink-secondary" role="status">
          {data.total} {data.total === 1 ? "order" : "orders"}
          {query.trim() || hasActivePills || statusFilter !== "all" || dueOnly
            ? " found"
            : ""}
        </p>
      ) : null}

      {/* Non-filter attention actions only; status/due filtering lives in
          the summary cards above so there is one obvious place to change it.
          Kept directly under the cards/search so requests and the active Due
          total stay visible without scrolling past the setup guide. */}
      {(today &&
        (today.counts.unverified_claims > 0 ||
          (today.counts.due_recurring ?? 0) > 0 ||
          (today.counts.open_tasks ?? 0) > 0)) ||
      dueOnly ? (
        <div className="flex flex-wrap gap-2">
          {today && today.counts.unverified_claims > 0 ? (
            <button
              type="button"
              onClick={() => setPanel("claims")}
              className="spatial-banner flex w-full items-center gap-2.5 rounded-xl border-attention-200 bg-attention-50 px-3.5 py-3 text-left text-attention-700"
            >
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-attention-200/70">
                <IndianRupee className="h-5 w-5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-semibold">
                  {today.counts.unverified_claims}{" "}
                  {today.counts.unverified_claims === 1
                    ? "Payment Request"
                    : "Payment Requests"}
                </span>
              </span>
              <span className="shrink-0 rounded-full bg-attention-600 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide text-ink-inverse">
                Review
              </span>
            </button>
          ) : null}
          {today && (today.counts.due_recurring ?? 0) > 0 ? (
            <button
              type="button"
              onClick={() => setPanel("bills")}
              className="flex min-h-9 items-center gap-1.5 rounded-full border border-attention-200 bg-attention-50 px-3 text-[13px] font-medium text-attention-700"
            >
              <Repeat className="h-3.5 w-3.5" />
              {today.counts.due_recurring}{" "}
              {today.counts.due_recurring === 1 ? "bill" : "bills"} due
            </button>
          ) : null}
          {today && (today.counts.open_tasks ?? 0) > 0 ? (
            <button
              type="button"
              onClick={() => setPanel("tasks")}
              className="flex min-h-9 items-center gap-1.5 rounded-full border border-attention-200 bg-attention-50 px-3 text-[13px] font-medium text-attention-700"
            >
              <CheckSquare className="h-3.5 w-3.5" />
              {today.counts.open_tasks}{" "}
              {today.counts.open_tasks === 1 ? "task" : "tasks"} due
            </button>
          ) : null}
          {dueOnly ? (
            <span
              className="flex min-h-9 items-center gap-1.5 rounded-full border border-attention-200 bg-attention-50 px-3 text-[13px] font-semibold tabular-nums text-attention-700"
              role="status"
              aria-live="polite"
            >
              <IndianRupee className="h-3.5 w-3.5 shrink-0" />
              {orderCounts ? `${dueAmountText} due` : "…"}
            </span>
          ) : null}
        </div>
      ) : null}
      {showInstallBanner ? (
        <div className="flex items-center gap-3 rounded-2xl border border-brand-200 bg-brand-50/50 p-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-surface text-brand-700">
            <Download className="h-5 w-5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[15px] font-semibold">Install {APP_NAME}</span>
            <span className="block text-[13px] text-ink-secondary">
              Quick access from your home screen — opens like an app.
            </span>
          </span>
          <InstallAppAction
            canInstall={canInstall}
            install={async () => {
              const accepted = await install();
              if (accepted) setInstalled(true);
              return accepted;
            }}
            className="shrink-0 px-3 text-[13px]"
          />
        </div>
      ) : null}
      <ShopSetupGuide key={merchantId} merchantId={merchantId} onShare={openShare} />
      {subscriptionOverview?.entitlements.effective_plan === "trial_90_plus_90" ? (
        <TrialMilestoneBar
          acceptedOrders={subscriptionOverview.accepted_orders_total ?? 0}
          bonusGranted={Boolean(
            (subscriptionOverview.subscription as Record<string, unknown>)
              .trial_bonus_granted_at,
          )}
        />
      ) : null}
      {orderActivity.isError ? (
        <p
          role="status"
          className="spatial-banner rounded-xl bg-attention-50 border-attention-200 px-3 py-2 text-[13px] text-attention-700"
        >
          Automatic new-order checks failed. The dashboard will retry; updates may be delayed.
        </p>
      ) : null}

      {isLoading && rows.length === 0 ? (
        <div className="space-y-2" aria-label="Loading orders">
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="h-[76px] animate-pulse spatial-card rounded-2xl"
            />
          ))}
        </div>
      ) : null}

      {rows.length === 0 && !isLoading && !hasNext ? (
        query.trim() ||
        statusFilter !== "all" ||
        paymentFilter !== "all" ||
        sourceFilter !== "all" ||
        sort !== "newest" ||
        customerFilter ||
        fromParam ? (
          <div className="spatial-card rounded-2xl p-6 text-center shadow-e3">
            <p className="text-base font-semibold">Nothing here</p>
            <p className="mt-1 text-[15px] text-ink-secondary">
              {query.trim()
                ? `No orders or bills match "${query.trim()}".`
                : "No orders or bills in this list right now."}
            </p>
            <Button
              variant="secondary"
              className="mt-4 h-9 min-h-9 px-3 text-[13px]"
              onClick={clearAllFilters}
            >
              Show all orders
            </Button>
          </div>
        ) : (
          <div className="spatial-card rounded-2xl p-6 text-center shadow-e3">
            <p className="text-base font-semibold">{copy.empty.orders.title}</p>
            <p className="mt-1 text-[15px] text-ink-secondary">{copy.empty.orders.body}</p>
            <Button
              className="mt-4 h-9 min-h-9 px-3 text-[13px]"
              onClick={() => setNew(true)}
            >
              {copy.empty.orders.cta}
            </Button>
          </div>
        )
      ) : null}

      {dayGroups ? (
        <div className="space-y-4">
          {dayGroups.map((group) => (
            <div key={group.key} className="space-y-2">
              <h3 className="px-1 text-[13px] font-semibold text-ink-secondary">{group.label}</h3>
              <ul className="space-y-2">
                {group.items.map((order) => (
                  <li key={order.id}>{renderOrderCard(order, true)}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      ) : rows.length ? (
        <ul className="space-y-2">
          {rows.map((order) => (
            <li key={order.id}>{renderOrderCard(order, false)}</li>
          ))}
        </ul>
      ) : null}

      <LoadMore
        shown={data?.items.length ?? 0}
        total={data?.total ?? 0}
        hasNext={Boolean(hasNext)}
        loading={loadingMore}
        onLoadMore={loadMore}
      />

      <AdaptiveSheet
        open={filtersOpen}
        onOpenChange={setFiltersOpen}
        title="Filters"
        description="Changes apply instantly. Search stays at the top."
        footer={
          <div className="flex gap-2">
            <Button
              variant="secondary"
              className={compactFooterButtonClass}
              onClick={clearSheetFilters}
              disabled={!sheetHasActiveFilters}
            >
              Clear all
            </Button>
            <Button className={compactFooterButtonClass} onClick={() => setFiltersOpen(false)}>
              Done
            </Button>
          </div>
        }
      >
        <div className="space-y-5 pb-2">
          {sheetSection(
            "Status",
            STATUS_OPTIONS.map((option) =>
              radioRow(
                option.value,
                statusFilter === option.value,
                option.label,
                () => setStatusFilter(option.value),
              ),
            ),
          )}
          {sheetSection(
            "Payment",
            PAYMENT_OPTIONS.map((option) =>
              radioRow(
                option.value,
                paymentFilter === option.value,
                option.label,
                () => setPaymentFilter(option.value),
                option.hint,
              ),
            ),
          )}
          {sheetSection(
            "Date",
            datePresets.map((preset) =>
              radioRow(
                preset.label,
                (fromParam ? dateLabel : "All dates") === preset.label,
                preset.label,
                preset.apply,
              ),
            ),
            <div className="space-y-2 px-3 pb-1 pt-2">
                <label className="block">
                  <span className="spatial-label mb-1 block">From date</span>
                  <input
                    type="date"
                    aria-label="From date"
                    value={customFrom}
                    onChange={(event) => setCustomFrom(event.target.value)}
                    className="spatial-field h-9 w-full rounded-lg border border-border-strong bg-surface px-2 text-[13px] outline-none"
                  />
                </label>
                <label className="block">
                  <span className="spatial-label mb-1 block">To date</span>
                  <input
                    type="date"
                    aria-label="To date"
                    value={customTo}
                    onChange={(event) => setCustomTo(event.target.value)}
                    className="spatial-field h-9 w-full rounded-lg border border-border-strong bg-surface px-2 text-[13px] outline-none"
                  />
                </label>
                <Button
                  variant="secondary"
                  className={compactModalFooterButtonClass}
                  disabled={!customFrom}
                  onClick={() => applyDateRange(customFrom, customTo || customFrom)}
                >
                  Apply custom dates
                </Button>
            </div>,
          )}
          {sheetSection(
            "Sort by",
            SORT_OPTIONS.map((option) =>
              radioRow(option, sort === option, SORT_LABELS[option], () => setSort(option)),
            ),
          )}
          {sheetSection(
            "Source",
            SOURCE_OPTIONS.map((option) =>
              radioRow(option.value, sourceFilter === option.value, option.label, () =>
                setSourceFilter(option.value),
              ),
            ),
          )}
        </div>
      </AdaptiveSheet>

      <NewOrderSheet
        open={newOpen}
        onOpenChange={setNew}
        onCreated={(result) => {
          update((next) => {
            next.delete("new");
            if (result?.orderId) next.set("order", result.orderId);
          });
          if (result?.warning) setToast({ message: result.warning });
        }}
      />
      <OrderDetailSheet
        orderId={selected}
        initialPaymentId={pendingPaymentId}
        onOpenChange={() => {
          setSelected(null);
          setPendingPaymentId(null);
        }}
      />

      <AdaptiveSheet
        open={panel === "bills"}
        onOpenChange={(open) => setPanel(open ? "bills" : null)}
        title="Bills due"
        description="Recurring plans whose next bill is due."
        footer={
          <Button
            className={compactModalFooterButtonClass}
            loading={orderActions.busy === "bill:all"}
            onClick={() => void billAllDue()}
          >
            Generate all due bills
          </Button>
        }
      >
        <div className="space-y-2 pb-2">
          <Button
            variant="secondary"
            className={compactModalFooterButtonClass}
            onClick={() => setNewSubOpen(true)}
          >
            + New subscription
          </Button>
          {plansQuery.isLoading ? (
            <p className="text-[13px] text-ink-muted">Loading…</p>
          ) : duePlans.length === 0 ? (
            <p className="text-[15px] text-ink-secondary">Nothing due right now.</p>
          ) : (
            <ul className="space-y-2">
              {duePlans.map((plan) => (
                <li
                  key={plan.id}
                  className="spatial-card flex items-center gap-2 rounded-xl px-3 py-2.5"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px] font-medium">
                      {plan.customer_name ?? "Customer"} · {plan.title}
                    </span>
                    <span className="block text-[13px] text-ink-muted">
                      {String(plan.recurring_interval ?? "")} ·{" "}
                      {formatDate(String(plan.next_due_date ?? ""))}
                    </span>
                  </span>
                  <MoneyAmount paise={Number(plan.unit_price_paise)} size="sm" />
                  <Button
                    className="h-9 min-h-9 shrink-0 rounded-full px-3 text-[13px]"
                    loading={orderActions.busy === `bill:${plan.id}`}
                    onClick={() => void billNow(plan.id)}
                  >
                    Bill now
                  </Button>
                </li>
              ))}
            </ul>
          )}
          {orderActions.error ? (
            <p className="spatial-banner rounded-xl bg-danger-50 border-danger-200 px-3 py-2 text-[13px] text-danger-700">
              {orderActions.error}
            </p>
          ) : null}
        </div>
      </AdaptiveSheet>

      <ClaimsSheet
        open={panel === "claims"}
        onOpenChange={(open) => setPanel(open ? "claims" : null)}
        onOpenOrder={(orderId) => {
          setPendingPaymentId(null);
          update((next) => {
            setParam(next, "panel", null);
            next.delete("claims");
            if (next.get("filter") === "claims") next.delete("filter");
            setParam(next, "order", orderId);
          });
        }}
        onOpenPayment={(claim) => {
          setPanel(null);
          setPaymentRequestDetail({
            ...claim,
            status: "claimed",
            direction: "inflow",
            note: claim.note ?? null,
          });
        }}
      />
      <TasksDueSheet
        open={panel === "tasks"}
        onOpenChange={(open) => setPanel(open ? "tasks" : null)}
        onNavigate={() => setPanel(null)}
      />
      <NewSubscriptionSheet
        open={newSubOpen}
        onOpenChange={setNewSubOpen}
        onCreated={() => void plansQuery.refetch()}
      />
      <PaymentDetailSheet
        payment={paymentRequestDetail}
        orderId={
          paymentRequestDetail ? String(paymentRequestDetail.order_id) : null
        }
        orderNumber={
          paymentRequestDetail ? String(paymentRequestDetail.order_number) : null
        }
        open={paymentRequestDetail !== null}
        onOpenChange={(open) => {
          if (!open) setPaymentRequestDetail(null);
        }}
        canVerifyPayment={hasPermission(membership, "orders.payment.verify")}
        canVoidPayment={false}
        canEditPayment={hasPermission(membership, "orders.payment.verify")}
        paymentBusy={orderActions.claimBusy}
        onDecide={async (paymentId, action) => {
          if (
            !paymentRequestDetail ||
            String(paymentRequestDetail.id) !== paymentId
          ) {
            return false;
          }
          const waWindow = window.open("", "_blank");
          const ok = await orderActions.decideClaim(
            String(paymentRequestDetail.order_id),
            paymentId,
            action,
          );
          if (!ok) {
            waWindow?.close();
            return false;
          }
          const url = paymentDecisionWaLink({
            decision: action === "verify" ? "received" : "not_received",
            buyerName: paymentRequestDetail.buyer_name
              ? String(paymentRequestDetail.buyer_name)
              : null,
            buyerPhone: paymentRequestDetail.buyer_phone
              ? String(paymentRequestDetail.buyer_phone)
              : null,
            amountPaise: Number(paymentRequestDetail.amount_paise),
            orderNumber: paymentRequestDetail.order_number
              ? String(paymentRequestDetail.order_number)
              : null,
            balanceDuePaise: Number(paymentRequestDetail.balance_due_paise ?? 0),
            shopName: membership?.display_name ?? null,
          });
          if (waWindow) waWindow.location.href = url;
          else window.open(url, "_blank", "noopener,noreferrer");
          return true;
        }}
        onStartVoid={() => {}}
      />

      <UndoToast state={toast} onDismiss={() => setToast(null)} duration={2600} />
    </div>
  );
}

/** Payment claims awaiting verification (opened from Today / attention strip). */
function ClaimsSheet({
  open,
  onOpenChange,
  onOpenOrder,
  onOpenPayment,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onOpenOrder?: (orderId: string) => void;
  onOpenPayment?: (claim: Record<string, unknown>) => void;
}) {
  const { merchantId } = useWorkspace();
  const { membership } = useAuth();
  const { data: today } = useToday(merchantId);
  const actions = useOrderActions(merchantId);
  const claims = today?.unverified_claims ?? [];

  const decideClaim = async (
    claim: Record<string, unknown>,
    action: "verify" | "reject",
  ) => {
    const waWindow = window.open("", "_blank");
    const ok = await actions.decideClaim(String(claim.order_id), String(claim.id), action);
    if (!ok) {
      waWindow?.close();
      return;
    }
    const url = paymentDecisionWaLink({
      decision: action === "verify" ? "received" : "not_received",
      buyerName: claim.buyer_name ? String(claim.buyer_name) : null,
      buyerPhone: claim.buyer_phone ? String(claim.buyer_phone) : null,
      amountPaise: Number(claim.amount_paise),
      orderNumber: claim.order_number ? String(claim.order_number) : null,
      balanceDuePaise: Number(claim.balance_due_paise ?? 0),
      shopName: membership?.display_name ?? null,
    });
    if (waWindow) waWindow.location.href = url;
    else window.open(url, "_blank", "noopener,noreferrer");
  };

  return (
    <AdaptiveSheet
      open={open}
      onOpenChange={onOpenChange}
      title={copy.paymentRequest}
      description="Check your UPI/bank before confirming."
    >
      <div className="pb-2">
      {claims.length === 0 ? (
        <p className="px-2 pb-2 text-[15px] text-ink-secondary">
          Nothing to check. All clear!
        </p>
      ) : (
        <ul className="space-y-2">
          {claims.map((claim) => {
            const itemNames = claim.item_names ? String(claim.item_names) : null;
            const itemCount = Number(claim.item_count ?? 0);
            const extraItems = itemCount > 3 ? itemCount - 3 : 0;
            const claimedPaise = Number(claim.amount_paise);
            const balancePaise = Number(claim.balance_due_paise ?? 0);
            const isFullPayment = claimedPaise >= balancePaise && balancePaise > 0;
            return (
            <li key={String(claim.id)} className="spatial-card relative rounded-xl p-3">
              <button
                type="button"
                onClick={() => onOpenPayment?.(claim)}
                aria-label={`Open payment for order ${String(claim.order_number)}`}
                className="absolute inset-0 z-0 rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-brand-200 focus-visible:ring-inset"
              />
              <div className="pointer-events-none relative z-10">
                <div className="flex items-start justify-between gap-2">
                  <span className="min-w-0">
                    <span className="block truncate text-[15px] font-medium">
                      {claim.buyer_name ? String(claim.buyer_name) : "Walk-in customer"}
                      {claim.buyer_phone ? (
                        <span className="font-normal text-ink-muted">
                          {" · "}
                          {String(claim.buyer_phone)}
                        </span>
                      ) : null}
                    </span>
                    <span className="block truncate text-[13px] text-ink-secondary">
                      {itemNames
                        ? `${itemNames}${extraItems ? ` +${extraItems} more` : ""}`
                        : "Order items"}
                    </span>
                  </span>
                  <MoneyAmount paise={claimedPaise} />
                </div>
                <p className="mt-1 text-[13px] text-ink-muted">
                  {String(claim.order_number)} ·{" "}
                  {titleCase(String(claim.payment_mode ?? "upi"))} claimed{" "}
                  {claim.occurred_at ? formatDmy(String(claim.occurred_at)) : ""}
                  {claim.utr_reference ? ` · UTR ${String(claim.utr_reference)}` : ""}
                  {" · "}
                  {isFullPayment
                    ? "covers the full balance due"
                    : balancePaise > 0
                      ? `order due ${formatPaise(balancePaise)}`
                      : ""}
                </p>
              </div>
              <div className="relative z-10 mt-2 grid grid-cols-3 gap-2">
                <Button
                  variant="secondary"
                  className="h-9 min-h-9 px-2 text-[13px] whitespace-nowrap"
                  onClick={() => onOpenOrder?.(String(claim.order_id))}
                >
                  Open order
                </Button>
                <Button
                  variant="danger"
                  className="h-9 min-h-9 px-2 text-[13px] whitespace-nowrap"
                  loading={actions.claimBusy === `${String(claim.id)}:reject`}
                  onClick={() => void decideClaim(claim, "reject")}
                >
                  Not received
                </Button>
                <Button
                  variant="positive"
                  className="h-9 min-h-9 px-2 text-[13px] whitespace-nowrap"
                  loading={actions.claimBusy === `${String(claim.id)}:verify`}
                  onClick={() => void decideClaim(claim, "verify")}
                >
                  Received
                </Button>
              </div>
            </li>
            );
          })}
        </ul>
      )}
      {actions.error ? (
        <p className="spatial-banner mt-2 rounded-xl bg-danger-50 border-danger-200 px-3 py-2 text-[13px] text-danger-700">
          {actions.error}
        </p>
      ) : null}
      </div>
    </AdaptiveSheet>
  );
}

/** Open-tasks triage sheet: complete tasks without leaving Orders. */
function TasksDueSheet({
  open,
  onOpenChange,
  onNavigate,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onNavigate: () => void;
}) {
  const { merchantId } = useWorkspace();
  const queryClient = useQueryClient();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");

  const query = useQuery({
    queryKey: ["tasks-due-sheet", merchantId],
    enabled: open,
    queryFn: async () => {
      const { data, error: apiError } = await api.GET("/api/v1/m/{merchant_id}/tasks", {
        params: {
          path: { merchant_id: merchantId },
          query: { status: "open", scope: "all", limit: 20, offset: 0 },
        },
      });
      if (apiError) throw apiError;
      return data as unknown as { items: TaskRow[] };
    },
  });
  const rows = query.data?.items ?? [];

  const complete = async (task: TaskRow) => {
    setBusyId(task.id);
    setError("");
    try {
      const { error: apiError } = await api.POST(
        "/api/v1/m/{merchant_id}/tasks/{task_id}/complete",
        { params: { path: { merchant_id: merchantId, task_id: task.id } } },
      );
      if (apiError) throw apiError;
      await queryClient.invalidateQueries();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <AdaptiveSheet
      open={open}
      onOpenChange={onOpenChange}
      title="Tasks due"
      description="Open tasks, soonest due first. Complete them right here."
    >
      <div className="space-y-2 pb-2">
        {query.isLoading ? (
          <p className="text-[13px] text-ink-muted">Loading…</p>
        ) : rows.length === 0 ? (
          <p className="text-[15px] text-ink-secondary">No open tasks. All clear!</p>
        ) : (
          <ul className="space-y-2">
            {rows.map((task) => (
              <li
                key={task.id}
                className="spatial-card flex items-center gap-2 rounded-xl px-3 py-2.5"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-medium">{task.title}</span>
                  <span className="block text-[13px] text-ink-muted">
                    {task.due_date ? `Due ${formatDate(task.due_date)}` : "No due date"}
                    {task.priority && task.priority !== "normal"
                      ? ` · ${titleCase(task.priority)}`
                      : ""}
                  </span>
                </span>
                <Button
                  variant="secondary"
                  className="h-9 min-h-9 shrink-0 px-2.5 text-[13px]"
                  loading={busyId === task.id}
                  disabled={busyId !== null}
                  onClick={() => void complete(task)}
                >
                  <Check className="h-4 w-4" /> Done
                </Button>
              </li>
            ))}
          </ul>
        )}
        {error ? (
          <p role="alert" className="spatial-banner rounded-xl bg-danger-50 border-danger-200 px-3 py-2 text-[13px] text-danger-700">
            {error}
          </p>
        ) : null}
        <Link
          to="/app/tasks"
          onClick={onNavigate}
          className="spatial-key spatial-key-secondary flex h-9 w-full items-center justify-center rounded-xl border border-border-strong bg-surface text-[13px] font-medium"
        >
          Open Tasks
        </Link>
      </div>
    </AdaptiveSheet>
  );
}

/**
 * Manual subscription creation (the API existed; only order-spawned plans
 * had UI). Works for products and services alike — attach a catalog item
 * or price it freely.
 */
function NewSubscriptionSheet({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: () => void;
}) {
  const { merchantId } = useWorkspace();
  const queryClient = useQueryClient();
  const [customer, setCustomer] = useState<CustomerRow | null>(null);
  const [item, setItem] = useState<ItemRow | null>(null);
  const [title, setTitle] = useState("");
  const [interval, setInterval] = useState("monthly");
  const [qty, setQty] = useState("1");
  const [price, setPrice] = useState("");
  const [dueDate, setDueDate] = useState(() =>
    new Date().toISOString().slice(0, 10),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setCustomer(null);
    setItem(null);
    setTitle("");
    setInterval("monthly");
    setQty("1");
    setPrice("");
    setDueDate(new Date().toISOString().slice(0, 10));
    setError("");
  }, [open]);

  const submit = async () => {
    if (!customer) {
      setError("Pick the customer for this subscription.");
      return;
    }
    if (!title.trim()) {
      setError("Give the subscription a name.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const { error: apiError } = await api.POST(
        "/api/v1/m/{merchant_id}/recurring-plans",
        {
          params: { path: { merchant_id: merchantId } },
          body: {
            customer_id: customer.id,
            catalog_item_id: item?.id ?? null,
            title: title.trim(),
            recurring_interval: interval as
              | "daily"
              | "weekly"
              | "monthly"
              | "quarterly"
              | "yearly",
            qty: Number(qty) || 1,
            unit_price_paise: price.trim() ? rupeesToPaise(price) : null,
            tax_rate_bps: 0,
            is_tax_inclusive: true,
            next_due_date: dueDate ? `${dueDate}T00:00:00` : null,
          },
        },
      );
      if (apiError) throw apiError;
      onCreated();
      await queryClient.invalidateQueries({ queryKey: ["recurring-plans", merchantId] });
      await queryClient.invalidateQueries({ queryKey: ["today", merchantId] });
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
      title="New subscription"
      description="A weekly/monthly plan that bills itself on schedule — for products and services."
      footer={
        <Button
          className={compactModalFooterButtonClass}
          loading={busy}
          onClick={() => void submit()}
        >
          Create subscription
        </Button>
      }
    >
      <div className="space-y-3 pb-2">
        <AsyncCombobox<CustomerRow>
          label="Customer"
          hint="required"
          placeholder="Type name or phone"
          cacheKey={`customers:${merchantId}`}
          value={
            customer
              ? {
                  id: customer.id,
                  primary: customer.name,
                  secondary: customer.phone ?? undefined,
                  data: customer,
                }
              : null
          }
          onChange={(option) => setCustomer(option?.data ?? null)}
          load={async (search) => {
            const { data, error: apiError } = await api.GET(
              "/api/v1/m/{merchant_id}/customers",
              {
                params: {
                  path: { merchant_id: merchantId },
                  query: { q: search, limit: 8 },
                },
              },
            );
            if (apiError || !data) return [];
            return ((data as unknown as { items: CustomerRow[] }).items ?? []).map(
              (row) => ({
                id: row.id,
                primary: row.name,
                secondary: row.phone ?? undefined,
                data: row,
              }),
            );
          }}
        />
        <AsyncCombobox<ItemRow>
          label="Item (optional)"
          hint="product or service"
          placeholder="Type to search items"
          cacheKey={`items:${merchantId}`}
          emptyText="No items match — price it freely below."
          value={
            item
              ? {
                  id: item.id,
                  primary: item.name,
                  secondary:
                    item.base_price_paise != null
                      ? formatPaise(item.base_price_paise)
                      : undefined,
                  data: item,
                }
              : null
          }
          onChange={(option) => {
            const picked = option?.data ?? null;
            setItem(picked);
            if (picked) {
              if (!title.trim()) setTitle(picked.name);
              if (picked.base_price_paise != null) {
                setPrice(String(picked.base_price_paise / 100));
              }
            }
          }}
          load={async (search) => {
            const { data, error: apiError } = await api.GET(
              "/api/v1/m/{merchant_id}/catalog/items",
              {
                params: {
                  path: { merchant_id: merchantId },
                  query: { q: search, limit: 8 },
                },
              },
            );
            if (apiError || !data) return [];
            return ((data as unknown as { items: ItemRow[] }).items ?? []).map(
              (row) => ({
                id: row.id,
                primary: row.name,
                secondary:
                  row.base_price_paise != null
                    ? formatPaise(row.base_price_paise)
                    : undefined,
                data: row,
              }),
            );
          }}
        />
        <TextInput
          label="Subscription name"
          placeholder="Enter item name"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
        />
        <div className="grid grid-cols-2 gap-2">
          <Select
            label="Bill every"
            value={interval}
            onChange={(event) => setInterval(event.target.value)}
          >
            <option value="weekly">Weekly</option>
            <option value="monthly">Monthly</option>
            <option value="quarterly">Every 3 months</option>
            <option value="yearly">Yearly</option>
            <option value="daily">Daily</option>
          </Select>
          <TextInput
            label="Quantity"
            inputMode="decimal"
            value={qty}
            onChange={(event) => setQty(event.target.value)}
          />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <MoneyInput
            label="Amount per bill (₹)"
            placeholder="0"
            value={price}
            onChange={(event) => setPrice(event.target.value)}
          />
          <TextInput
            label="First bill date"
            type="date"
            value={dueDate}
            onChange={(event) => setDueDate(event.target.value)}
          />
        </div>
        {error ? (
          <p role="alert" className="spatial-banner rounded-xl bg-danger-50 border-danger-200 px-3 py-2 text-[13px] text-danger-700">
            {error}
          </p>
        ) : null}
      </div>
    </AdaptiveSheet>
  );
}
