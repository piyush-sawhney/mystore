import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CalendarClock,
  Check,
  CheckSquare,
  Download,
  Phone,
  Plus,
  Repeat,
  SlidersHorizontal,
  Trash2,
  UserRound,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { setParam, useWorkspaceParams } from "../../lib/workspaceParams";

import { api, errorMessage } from "../../api/client";
import { InstallAppAction } from "../../components/InstallAppAction";
import { AdaptiveSheet } from "../../components/ui/AdaptiveSheet";
import { Button } from "../../components/ui/Button";
import { PageHeader } from "../../components/ui/PageHeader";
import { MoneyAmount } from "../../components/ui/MoneyAmount";
import { MoneyInput, PhoneInput, SearchInput, Select, TextInput } from "../../components/ui/Field";
import { LoadMore } from "../../components/ui/LoadMore";
import { UndoToast } from "../../components/ui/UndoToast";
import { TrialMilestoneBar } from "../growth/TrialMilestoneBar";
import { SlotPicker } from "../../components/ui/SlotPicker";
import { StatusBadge } from "../../components/ui/StatusBadge";
import { APP_NAME } from "../../lib/brand";
import { copy } from "../../lib/copy";
import { isStandalone, useInstallPrompt } from "../../lib/install";
import { formatPaise, rupeesToPaise } from "../../lib/money";
import { useAuth } from "../../auth/AuthProvider";
import { hasPermission, moneyPermissions } from "../../lib/permissions";
import { telLink } from "../../lib/customerLinks";
import { cn, formatDate, formatDateTime, formatTime, titleCase } from "../../lib/utils";
import { AsyncCombobox } from "../../components/ui/AsyncCombobox";
import { OrderDetailSheet } from "./OrderDetailSheet";
import { ShopSetupGuide } from "./ShopSetupGuide";
import { useOrderActions } from "./orderActions";
import {
  useCashflow,
  useCustomerQuery,
  useItemDetail,
  useItems,
  useKhataSummary,
  useOrderActivity,
  useOrders,
  useShopCapabilities,
  useSubscription,
  useToday,
  useWorkspace,
  type CustomerRow,
  type ItemRow,
  type TaskRow,
  type ModifierGroupRow,
  type OrderPaymentFilter,
  type OrderRow,
} from "./hooks";
import { toLocalIso } from "./schedule/DateStripBar";

function localYmd(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function ymdShift(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return localYmd(d);
}

function isYmd(value: string | null): value is string {
  return value !== null && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function startOfYmd(ymd: string): string {
  return new Date(`${ymd}T00:00:00`).toISOString();
}

function endExclusiveYmd(ymd: string): string {
  const d = new Date(`${ymd}T00:00:00`);
  d.setDate(d.getDate() + 1);
  return d.toISOString();
}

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
  { value: "workspace", label: "Bills made in shop" },
  { value: "recurring", label: "Recurring bills" },
] as const;
type SourceFilter = (typeof SOURCE_OPTIONS)[number]["value"];

const STATUS_CHIPS: Array<{ value: string; label: string }> = [
  { value: "all", label: "All" },
  { value: "requested", label: "New" },
  { value: "accepted", label: "Accepted" },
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

export function OrdersPage() {
  const { merchantId, openShare } = useWorkspace();
  const { canInstall, install } = useInstallPrompt();
  const [installed, setInstalled] = useState(false);
  const showInstallBanner = !installed && !isStandalone();
  const { params, update } = useWorkspaceParams();
  const rawFilter = params.get("filter");
  // Attention triage panels: all four header chips open bottom sheets,
  // driven by one ?panel= param so back/deep-links behave identically.
  // Legacy ?claims=1 / ?filter=claims deep links map to the claims sheet.
  const panelParam = params.get("panel");
  const legacyClaims = params.get("claims") === "1" || rawFilter === "claims";
  const panel: "claims" | "bills" | "credit" | "tasks" | null =
    panelParam === "claims" || panelParam === "bills" || panelParam === "credit" || panelParam === "tasks"
      ? panelParam
      : legacyClaims
        ? "claims"
        : null;
  const setPanel = (next: "claims" | "bills" | "credit" | "tasks" | null) =>
    update((nextParams) => {
      setParam(nextParams, "panel", next);
      nextParams.delete("claims");
      if (nextParams.get("filter") === "claims") nextParams.delete("filter");
    });
  const statusFilter =
    rawFilter && ["requested", "accepted", "cancelled"].includes(rawFilter) ? rawFilter : "all";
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
  const { data: today } = useToday(merchantId);
  const { membership } = useAuth();
  const { slots } = useShopCapabilities(merchantId);
  const { data: khata } = useKhataSummary(merchantId);
  const { data: subscriptionOverview } = useSubscription(merchantId);
  const orderActions = useOrderActions(merchantId);
  const [newSubOpen, setNewSubOpen] = useState(false);
  const [toast, setToast] = useState<{ message: string } | null>(null);
  const canCashflow = hasPermission(membership, moneyPermissions.cashflowRead);
  const dayRange = useMemo(() => {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const end = new Date(start);
    end.setDate(end.getDate() + 1);
    return { dateFrom: start.toISOString(), dateTo: end.toISOString() };
  }, []);
  const { data: cashflow } = useCashflow(merchantId, canCashflow, dayRange);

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

  const filterCount = (key: string): number | undefined => {
    const counts = data?.counts;
    if (!counts) return undefined;
    if (key === "requested") return counts.requested;
    if (key === "accepted") return counts.accepted;
    if (key === "cancelled") return counts.cancelled;
    if (key === "unpaid") return counts.unpaid;
    return undefined;
  };

  const clearCustomer = () => update((next) => next.delete("customer"));

  const setNew = (open: boolean) =>
    update((next) => setParam(next, "new", open ? "1" : null));

  const showTodayOnly = () => {
    // Only the date axis changes; status/payment/search stay as the user set
    // them (the date pill below the toolbar shows and can clear this).
    const today = ymdShift(0);
    update((next) => {
      next.set("from", today);
      next.set("to", today);
      next.delete("range");
    });
  };
  const isTodayRange = fromParam === ymdShift(0) && effectiveTo === ymdShift(0);

  // Filters-button badge: axes that live in the sheet (Due is visible as a chip).
  const sheetFilterCount =
    (paymentFilter !== "all" && paymentFilter !== "due" ? 1 : 0) +
    (fromParam ? 1 : 0) +
    (sort !== "newest" ? 1 : 0) +
    (sourceFilter !== "all" ? 1 : 0);
  // Customer has its own banner in the toolbar, so it is not a pill here.
  const hasActivePills =
    Boolean(fromParam) ||
    (paymentFilter !== "all" && paymentFilter !== "due") ||
    sort !== "newest" ||
    sourceFilter !== "all";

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
      next.delete("pay");
      next.delete("unpaid");
      if (next.get("filter") === "unpaid") next.delete("filter");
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
              <span className="block text-xs font-medium text-danger-700">
                {formatPaise(due)} due
              </span>
            ) : null}
          </div>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <StatusBadge status={order.order_status} />
          <StatusBadge status={order.payment_status} />
          {sourceLabel ? (
            <span className="spatial-chip inline-flex items-center rounded-full border border-border-subtle bg-surface-subtle px-2.5 py-0.5 text-xs font-medium leading-tight text-ink-secondary">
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
      className="flex min-h-8 items-center gap-1 rounded-full bg-brand-50 px-2.5 text-[13px] font-medium text-brand-700 ring-1 ring-brand-200"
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
            ? "grid h-5 w-5 shrink-0 place-items-center rounded-full bg-brand-600 text-white"
            : "h-5 w-5 shrink-0 rounded-full border border-border-strong bg-surface"
        }
      >
        {active ? <Check className="h-3 w-3" /> : null}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] text-ink-primary">{label}</span>
        {hint ? <span className="block text-[13px] text-ink-secondary">{hint}</span> : null}
      </span>
    </button>
  );

  const sheetSection = (title: string, children: ReactNode, below?: ReactNode) => (
    <section>
      <h3 className="px-3 pb-1 text-[13px] font-semibold uppercase tracking-wide text-ink-secondary">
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
        actions={
          <>
            {slots ? (
              <Button
                variant="secondary"
                size="md"
                leading={<CalendarClock className="h-4 w-4" />}
                onClick={() => navigate("/app/appointments")}
              >
                Appointments
              </Button>
            ) : null}
            <Button size="md" leading={<Plus className="h-4 w-4" />} onClick={() => setNew(true)}>
              New Bill
            </Button>
          </>
        }
      />

      {/* Search + quick filters: first thing on the page, sticky on scroll. */}
      <div className="spatial-glass sticky top-[calc(3.5rem+env(safe-area-inset-top))] z-20 -mx-4 space-y-2 border-x-0 border-t-0 px-4 py-2 md:top-0">
        <SearchInput
          aria-label="Search orders and bills"
          value={searchText}
          onChange={(event) => setSearchText(event.target.value)}
          onClear={() => setSearchText("")}
          loading={isFetching || searchText.trim() !== query}
          placeholder="Search name, phone, bill no, item…"
        />

        <div className="flex items-center gap-2">
          <div
            className="no-scrollbar flex flex-1 gap-2 overflow-x-auto"
            role="group"
            aria-label="Filter by status"
          >
            {STATUS_CHIPS.map((chip) => {
              const count = chip.value === "all" ? undefined : filterCount(chip.value);
              const active = statusFilter === chip.value;
              return (
                <button
                  key={chip.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setStatusFilter(chip.value)}
                  className={
                    active
                      ? "spatial-chip min-h-11 shrink-0 rounded-full bg-brand-50 px-3.5 text-[13px] font-medium text-brand-700 ring-1 ring-brand-200"
                      : "spatial-chip min-h-11 shrink-0 rounded-full border border-border-subtle bg-surface px-3.5 text-[13px] text-ink-secondary"
                  }
                >
                  {chip.label}
                  {count ? ` (${count})` : ""}
                </button>
              );
            })}
            <button
              type="button"
              aria-pressed={dueOnly}
              onClick={() => setPaymentFilter(dueOnly ? "all" : "due")}
              className={
                dueOnly
                  ? "min-h-9 shrink-0 rounded-full bg-attention-50 px-3.5 text-[13px] font-medium text-attention-700 ring-1 ring-attention-200"
                  : "spatial-chip min-h-11 shrink-0 rounded-full border border-border-subtle bg-surface px-3.5 text-[13px] text-ink-secondary"
              }
            >
              Due{filterCount("unpaid") ? ` (${filterCount("unpaid")})` : ""}
            </button>
          </div>
        </div>

        {hasActivePills ? (
          <div className="flex flex-wrap items-center gap-1.5">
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

      {/* Count on the left, the Filters button on the same row. */}
      <div className="flex items-center justify-between gap-2 px-1">
        {data ? (
          <p className="text-[13px] text-ink-secondary" role="status">
            {data.total} {data.total === 1 ? "order" : "orders"}
            {query.trim() || hasActivePills || statusFilter !== "all" || dueOnly
              ? " found"
              : ""}
          </p>
        ) : (
          <span />
        )}
        <button
          type="button"
          onClick={openFilters}
          aria-label={
            sheetFilterCount > 0 ? `Filters, ${sheetFilterCount} active` : "Filters"
          }
          className="spatial-chip relative flex min-h-9 shrink-0 items-center gap-1.5 rounded-full border border-border-subtle bg-surface px-3 text-[13px] font-medium text-ink-secondary"
        >
          <SlidersHorizontal className="h-4 w-4" />
          Filters
          {sheetFilterCount > 0 ? (
            <span className="grid h-5 min-w-5 place-items-center rounded-full bg-brand-600 px-1 text-[11px] font-semibold text-white">
              {sheetFilterCount}
            </span>
          ) : null}
        </button>
      </div>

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
            className="shrink-0 px-3 text-xs"
          />
        </div>
      ) : null}
      <ShopSetupGuide key={merchantId} merchantId={merchantId} onShare={openShare} />
      {/* Non-filter attention actions only; status/due filtering lives in
          the toolbar chips above so there is one obvious place to change it. */}
      {today &&
      (today.counts.unverified_claims > 0 ||
        (today.counts.due_recurring ?? 0) > 0 ||
        (today.counts.open_tasks ?? 0) > 0 ||
        (khata?.total_receivable_paise ?? 0) > 0) ? (
        <div className="flex flex-wrap gap-2">
          {today.counts.unverified_claims > 0 ? (
            <button
              type="button"
              onClick={() => setPanel("claims")}
              className="min-h-9 rounded-full border border-attention-200 bg-attention-50 px-3 text-[13px] font-medium text-attention-700"
            >
              {today.counts.unverified_claims}{" "}
              {today.counts.unverified_claims === 1 ? "payment" : "payments"} to verify
            </button>
          ) : null}
          {(today.counts.due_recurring ?? 0) > 0 ? (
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
          {(khata?.total_receivable_paise ?? 0) > 0 ? (
            <button
              type="button"
              onClick={() => setPanel("credit")}
              className="flex min-h-9 items-center gap-1.5 rounded-full border border-attention-200 bg-attention-50 px-3 text-[13px] font-medium text-attention-700"
            >
              <UserRound className="h-3.5 w-3.5" />
              {formatPaise(khata?.total_receivable_paise ?? 0)} credit due
            </button>
          ) : null}
          {(today.counts.open_tasks ?? 0) > 0 ? (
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
        </div>
      ) : null}
      {today ? (
        <div className="grid grid-cols-3 divide-x divide-border-subtle spatial-card rounded-2xl shadow-e3">
          <button
            type="button"
            aria-pressed={isTodayRange}
            onClick={showTodayOnly}
            className="px-3 py-2.5 text-left"
          >
            <span className="block text-[11px] font-medium uppercase tracking-wide text-ink-muted">
              Today
            </span>
            <span className="block truncate text-[15px] font-semibold tabular-nums">
              {today.counts.orders_today} orders
            </span>
          </button>
          {canCashflow ? (
            <Link to="/app/money" className="px-3 py-2.5">
              <span className="block text-[11px] font-medium uppercase tracking-wide text-ink-muted">
                Collected
              </span>
              <MoneyAmount paise={cashflow?.total_cash_in_paise ?? 0} tone="positive" size="sm" />
            </Link>
          ) : (
            <button type="button" onClick={showTodayOnly} className="px-3 py-2.5 text-left">
              <span className="block text-[11px] font-medium uppercase tracking-wide text-ink-muted">
                Sales today
              </span>
              <span className="block truncate text-[15px] font-semibold tabular-nums">
                {formatPaise(today.counts.orders_today_sales_paise ?? 0)}
              </span>
            </button>
          )}
          <button
            type="button"
            aria-pressed={dueOnly}
            onClick={() => setPaymentFilter(dueOnly ? "all" : "due")}
            className="px-3 py-2.5 text-left"
          >
            <span className="block text-[11px] font-medium uppercase tracking-wide text-ink-muted">
              Due
            </span>
            <span className="block truncate text-[15px] font-semibold tabular-nums">
              {formatPaise(orderCounts?.unpaid_paise ?? 0)}
            </span>
          </button>
        </div>
      ) : null}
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
            <Button variant="secondary" className="mt-4" onClick={clearAllFilters}>
              Show all orders
            </Button>
          </div>
        ) : (
          <div className="spatial-card rounded-2xl p-6 text-center shadow-e3">
            <p className="text-base font-semibold">{copy.empty.orders.title}</p>
            <p className="mt-1 text-[15px] text-ink-secondary">{copy.empty.orders.body}</p>
            <Button className="mt-4" onClick={() => setNew(true)}>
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
        description="Changes apply instantly. Status and search stay in the toolbar."
        footer={
          <div className="flex gap-2">
            <Button
              variant="secondary"
              className="flex-1"
              onClick={clearSheetFilters}
              disabled={sheetFilterCount === 0 && paymentFilter === "all"}
            >
              Clear all
            </Button>
            <Button className="flex-1" onClick={() => setFiltersOpen(false)}>
              Done
            </Button>
          </div>
        }
      >
        <div className="space-y-5 pb-2">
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
                  <span className="mb-1 block text-[13px] font-medium text-ink-secondary">
                    From date
                  </span>
                  <input
                    type="date"
                    aria-label="From date"
                    value={customFrom}
                    onChange={(event) => setCustomFrom(event.target.value)}
                    className="spatial-field h-11 w-full rounded-lg border border-border-strong bg-surface px-2 text-[15px] outline-none"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-[13px] font-medium text-ink-secondary">
                    To date
                  </span>
                  <input
                    type="date"
                    aria-label="To date"
                    value={customTo}
                    onChange={(event) => setCustomTo(event.target.value)}
                    className="spatial-field h-11 w-full rounded-lg border border-border-strong bg-surface px-2 text-[15px] outline-none"
                  />
                </label>
                <Button
                  variant="secondary"
                  className="w-full"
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
      <OrderDetailSheet orderId={selected} onOpenChange={() => setSelected(null)} />

      <AdaptiveSheet
        open={panel === "bills"}
        onOpenChange={(open) => setPanel(open ? "bills" : null)}
        title="Bills due"
        description="Recurring plans whose next bill is due."
        footer={
          <Button
            className="w-full"
            size="lg"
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
            className="w-full"
            onClick={() => setNewSubOpen(true)}
          >
            + New subscription
          </Button>
          {plansQuery.isLoading ? (
            <p className="text-sm text-ink-muted">Loading…</p>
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
                    <span className="block truncate text-[15px]">
                      {plan.customer_name ?? "Customer"} · {plan.title}
                    </span>
                    <span className="block text-xs text-ink-muted">
                      {String(plan.recurring_interval ?? "")} ·{" "}
                      {formatDate(String(plan.next_due_date ?? ""))}
                    </span>
                  </span>
                  <MoneyAmount paise={Number(plan.unit_price_paise)} size="sm" />
                  <Button
                    className="h-8 min-h-8 shrink-0 px-2.5 text-xs"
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
          setPanel(null);
          setSelected(orderId);
        }}
      />
      <CreditDuesSheet
        open={panel === "credit"}
        onOpenChange={(open) => setPanel(open ? "credit" : null)}
        onNavigate={() => setPanel(null)}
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

      <UndoToast state={toast} onDismiss={() => setToast(null)} duration={2600} />
    </div>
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
function ClaimsSheet({
  open,
  onOpenChange,
  onOpenOrder,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onOpenOrder?: (orderId: string) => void;
}) {
  const { merchantId } = useWorkspace();
  const { data: today } = useToday(merchantId);
  const actions = useOrderActions(merchantId);
  const claims = today?.unverified_claims ?? [];

  return (
    <AdaptiveSheet
      open={open}
      onOpenChange={onOpenChange}
      title={copy.customerMarkedPaid}
      description={
        today
          ? `${today.counts.unverified_claims} ${
              today.counts.unverified_claims === 1 ? "payment" : "payments"
            } marked paid by customers — verify against your UPI/bank before confirming.`
          : undefined
      }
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
            <li key={String(claim.id)} className="spatial-card rounded-xl p-3">
              <button
                type="button"
                className="flex w-full items-center justify-between gap-2 text-left"
                onClick={() => onOpenOrder?.(String(claim.order_id))}
              >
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
                    {` · ${String(claim.order_number)}`}
                  </span>
                </span>
                <MoneyAmount paise={claimedPaise} />
              </button>
              <p className="mt-1 text-[12px] text-ink-muted">
                {titleCase(String(claim.payment_mode ?? "upi"))} claimed{" "}
                {claim.occurred_at ? formatDateTime(String(claim.occurred_at)) : ""}
                {claim.utr_reference ? ` · UTR ${String(claim.utr_reference)}` : ""}
                {" · "}
                {isFullPayment
                  ? "covers the full balance due"
                  : balancePaise > 0
                    ? `order due ${formatPaise(balancePaise)}`
                    : ""}
              </p>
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

/** Credit-due triage sheet: top debtors with call/open actions. */
function CreditDuesSheet({
  open,
  onOpenChange,
  onNavigate,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onNavigate: () => void;
}) {
  const { merchantId } = useWorkspace();
  const query = useQuery({
    queryKey: ["credit-dues", merchantId],
    enabled: open,
    queryFn: async () => {
      const { data, error } = await api.GET("/api/v1/m/{merchant_id}/customers", {
        params: {
          path: { merchant_id: merchantId },
          query: { has_dues: true, sort: "dues", limit: 20 },
        },
      });
      if (error) throw error;
      return data as unknown as { items: CustomerRow[] };
    },
  });
  const rows = query.data?.items ?? [];

  return (
    <AdaptiveSheet
      open={open}
      onOpenChange={onOpenChange}
      title="Credit due"
      description="Customers who owe you, biggest first. Tap a name for their khata."
    >
      <div className="space-y-2 pb-2">
        {query.isLoading ? (
          <p className="text-sm text-ink-muted">Loading…</p>
        ) : rows.length === 0 ? (
          <p className="text-[15px] text-ink-secondary">No dues. All clear!</p>
        ) : (
          <ul className="space-y-2">
            {rows.map((customer) => (
              <li
                key={customer.id}
                className="spatial-card flex items-center gap-2 rounded-xl px-3 py-2.5"
              >
                <Link
                  to={`/app/customers/${customer.id}?tab=ledger`}
                  onClick={onNavigate}
                  className="min-w-0 flex-1"
                >
                  <span className="block truncate text-[15px] font-medium">
                    {customer.name}
                  </span>
                  <span className="block truncate text-xs text-ink-secondary">
                    {customer.phone ?? "No phone"}
                  </span>
                </Link>
                <MoneyAmount paise={customer.balance_paise} tone="due" size="sm" />
                {customer.phone ? (
                  <a
                    aria-label={`Call ${customer.name}`}
                    href={telLink(customer.phone)}
                    className="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-border-strong text-ink-secondary"
                  >
                    <Phone className="h-4 w-4" />
                  </a>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        <Link
          to="/app/customers?tab=dues"
          onClick={onNavigate}
          className="spatial-key spatial-key-secondary flex h-11 w-full items-center justify-center rounded-xl border border-border-strong bg-surface text-[14px] font-medium"
        >
          Open Customers
        </Link>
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
          <p className="text-sm text-ink-muted">Loading…</p>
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
                  <span className="block text-xs text-ink-muted">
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
          className="spatial-key spatial-key-secondary flex h-11 w-full items-center justify-center rounded-xl border border-border-strong bg-surface text-[14px] font-medium"
        >
          Open Tasks
        </Link>
      </div>
    </AdaptiveSheet>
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
          accepted: true,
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
            label="Phone number"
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
          <p className="rounded-xl spatial-inset border border-dashed border-border-strong px-3 py-2 text-center text-[13px] text-ink-secondary">
            No items in your shop yet - create your first one here.
          </p>
        ) : null}
        {noItems ? (
          <div className="spatial-inset space-y-2 rounded-xl p-3">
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
          <div className="spatial-inset rounded-xl px-3 py-2 text-[13px]">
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
          <p className="spatial-banner rounded-xl bg-danger-50 border-danger-200 px-3 py-2 text-[13px] text-danger-700">{error}</p>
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
  return (
    <AsyncCombobox<CustomerRow>
      label="Find customer"
      hint="optional · links credit"
      placeholder="Type name or phone"
      cacheKey={`customers:${merchantId}`}
      emptyText="No matches - this bill saves as a new customer."
      value={
        value
          ? {
              id: value.id,
              primary: `Linked to ${value.name}`,
              secondary: value.phone ?? undefined,
              data: value,
            }
          : null
      }
      onChange={(option) => onPick(option?.data ?? null)}
      load={async (search) => {
        const { data, error } = await api.GET("/api/v1/m/{merchant_id}/customers", {
          params: {
            path: { merchant_id: merchantId },
            query: { q: search, limit: 8 },
          },
        });
        if (error || !data) return [];
        return ((data as unknown as { items: CustomerRow[] }).items ?? []).map(
          (customer) => ({
            id: customer.id,
            primary: customer.name,
            secondary: customer.phone ?? undefined,
            data: customer,
          }),
        );
      }}
    />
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
        <Button className="w-full" size="lg" loading={busy} onClick={() => void submit()}>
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
          placeholder="Monthly subscription · Morning tuition"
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

