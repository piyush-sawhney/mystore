import { useQuery } from "@tanstack/react-query";
import {
  BadgeCheck,
  Ban,
  CalendarClock,
  CheckSquare,
  ClipboardList,
  ListOrdered,
  ReceiptText,
  Repeat,
  UserRound,
  Wallet,
} from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";

import { api } from "../../api/client";
import { useAuth } from "../../auth/AuthProvider";
import { AdaptiveSheet } from "../../components/ui/AdaptiveSheet";
import { Button } from "../../components/ui/Button";
import { MoneyAmount } from "../../components/ui/MoneyAmount";
import { UndoToast } from "../../components/ui/UndoToast";
import { TrialMilestoneBar } from "../growth/TrialMilestoneBar";
import { formatPaise } from "../../lib/money";
import { hasPermission, moneyPermissions } from "../../lib/permissions";
import { cn, formatDate, formatTime } from "../../lib/utils";
import {
  useCashflow,
  useKhataSummary,
  useOrderActivity,
  useOrders,
  useShopCapabilities,
  useSubscription,
  useToday,
  useWorkspace,
} from "./hooks";
import { useOrderActions } from "./orderActions";
import { ShopSetupGuide } from "./ShopSetupGuide";
import { toLocalIso } from "./schedule/DateStripBar";

/**
 * Today is a summary page only: big tappable counts that deep-link to the
 * screen where the work happens. No lists and no inline actions here —
 * confirm/verify/collect live in Orders, billing in the bills sheet below.
 */
function SummaryCard({
  icon,
  label,
  value,
  sub,
  to,
  onClick,
  tone = "default",
}: {
  icon: ReactNode;
  label: string;
  value: ReactNode;
  sub?: string;
  to?: string;
  onClick?: () => void;
  tone?: "default" | "attention" | "muted";
}) {
  const body = (
    <>
      <span className="flex min-w-0 items-center gap-1.5 text-[12px] leading-tight font-medium">
        <span className="shrink-0">{icon}</span>
        <span className="truncate">{label}</span>
      </span>
      <span className="mt-1.5 block text-[26px] leading-none font-semibold tabular-nums">
        {value}
      </span>
      {sub ? (
        <span className="mt-1 block truncate text-[12px] opacity-75">{sub}</span>
      ) : null}
    </>
  );
  const className = cn(
    "block h-full rounded-2xl border p-3.5 text-left shadow-card transition-colors",
    tone === "attention"
      ? "border-attention-200 bg-attention-50 text-attention-700"
      : tone === "muted"
        ? "border-border-subtle bg-surface text-ink-muted"
        : "border-border-subtle bg-surface text-ink-primary hover:border-border-strong",
  );
  if (to) {
    return (
      <Link to={to} className={className}>
        {body}
      </Link>
    );
  }
  return (
    <button type="button" onClick={onClick} className={cn(className, "w-full")}>
      {body}
    </button>
  );
}

function SectionLabel({ children }: { children: ReactNode }) {
  return (
    <h2 className="text-[13px] font-medium text-ink-secondary">{children}</h2>
  );
}

interface RecurringPlanRow {
  id: string;
  title: string;
  customer_name?: string | null;
  next_due_date?: string | null;
  recurring_interval?: string | null;
  unit_price_paise: number;
}

export function TodayPage() {
  const { merchantId, openShare } = useWorkspace();
  const { membership, user } = useAuth();
  const { data: today } = useToday(merchantId);
  const { data: ordersData } = useOrders(merchantId);
  const { slots } = useShopCapabilities(merchantId);
  const { data: khata } = useKhataSummary(merchantId);
  const { data: subscriptionOverview } = useSubscription(merchantId);
  const actions = useOrderActions(merchantId);
  const [billsOpen, setBillsOpen] = useState(false);
  const [toast, setToast] = useState<{ message: string } | null>(null);

  // Keep counts fresh when a storefront order lands (marker poll invalidates
  // the today query); the page itself renders no lists.
  useOrderActivity(merchantId, null, true);

  const canCashflow = hasPermission(membership, moneyPermissions.cashflowRead);
  const dayRange = useMemo(() => {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const end = new Date(start);
    end.setDate(end.getDate() + 1);
    return { dateFrom: start.toISOString(), dateTo: end.toISOString() };
  }, []);
  const { data: cashflow } = useCashflow(merchantId, canCashflow, dayRange);

  const plansQuery = useQuery({
    queryKey: ["recurring-plans", merchantId],
    enabled: billsOpen,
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
    if (await actions.billNow(planId)) {
      setToast({ message: "Bill created" });
      void plansQuery.refetch();
    }
  };
  const billAllDue = async () => {
    const billed = await actions.billAllDue();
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

  const counts = today?.counts;
  const orderCounts = ordersData?.counts;
  const firstName = user?.full_name.split(" ")[0] ?? "there";
  const nextBooking = today?.today_bookings[0];
  const scheduleDate = today?.date ?? toLocalIso(new Date());

  return (
    <div className="space-y-4">
      <header className="pt-2">
        <p className="text-[13px] text-ink-secondary">
          {membership?.display_name} · {formatDate(new Date())}
        </p>
        <h1 className="text-xl font-semibold tracking-tight">Namaste, {firstName}</h1>
      </header>

      <ShopSetupGuide key={merchantId} merchantId={merchantId} onShare={openShare} />

      {subscriptionOverview?.entitlements.effective_plan === "trial_90_plus_90" ? (
        <TrialMilestoneBar
          confirmedOrders={subscriptionOverview.confirmed_orders_total ?? 0}
          bonusGranted={Boolean(
            (subscriptionOverview.subscription as Record<string, unknown>)
              .trial_bonus_granted_at,
          )}
        />
      ) : null}

      <section className="space-y-2">
        <SectionLabel>Needs attention</SectionLabel>
        <div className="grid grid-cols-2 gap-2">
          <SummaryCard
            icon={<ReceiptText className="h-4 w-4" />}
            label="Pending requests"
            value={counts?.pending_orders ?? 0}
            sub={(counts?.pending_orders ?? 0) > 0 ? "waiting to confirm" : "All clear"}
            to="/app/orders?filter=requested"
            tone={(counts?.pending_orders ?? 0) > 0 ? "attention" : "default"}
          />
          <SummaryCard
            icon={<BadgeCheck className="h-4 w-4" />}
            label="Verify payments"
            value={counts?.unverified_claims ?? 0}
            sub={
              (counts?.unverified_claims ?? 0) > 0 ? "customer marked paid" : "All clear"
            }
            to="/app/orders?claims=1"
            tone={(counts?.unverified_claims ?? 0) > 0 ? "attention" : "default"}
          />
        </div>
      </section>

      <section className="space-y-2">
        <SectionLabel>Today at the shop</SectionLabel>
        <div className="grid grid-cols-2 gap-2">
          <SummaryCard
            icon={<ListOrdered className="h-4 w-4" />}
            label="Today's orders"
            value={counts?.orders_today ?? 0}
            sub={`sales ${formatPaise(counts?.orders_today_sales_paise ?? 0)}`}
            to="/app/orders?range=today"
          />
          {slots ? (
            <SummaryCard
              icon={<CalendarClock className="h-4 w-4" />}
              label="Meetings today"
              value={counts?.today_bookings ?? 0}
              sub={
                nextBooking?.starts_at
                  ? `next ${formatTime(new Date(String(nextBooking.starts_at)).getTime())}`
                  : "No meetings today"
              }
              to={`/app/schedule?date=${scheduleDate}`}
            />
          ) : (
            <SummaryCard
              icon={<Repeat className="h-4 w-4" />}
              label="Bills due"
              value={counts?.due_recurring ?? 0}
              sub={
                (counts?.due_recurring ?? 0) > 0
                  ? "recurring bills waiting"
                  : "nothing recurring due"
              }
              onClick={() => setBillsOpen(true)}
              tone={(counts?.due_recurring ?? 0) > 0 ? "attention" : "default"}
            />
          )}
          <SummaryCard
            icon={<ClipboardList className="h-4 w-4" />}
            label="Active orders"
            value={orderCounts?.active ?? 0}
            sub="confirmed + in progress"
            to="/app/orders?filter=confirmed"
          />
          <SummaryCard
            icon={<Wallet className="h-4 w-4" />}
            label="Unpaid orders"
            value={orderCounts?.unpaid ?? 0}
            sub={
              (orderCounts?.unpaid ?? 0) > 0 ? "money still to collect" : "nothing owed"
            }
            to="/app/orders?unpaid=1"
            tone={(orderCounts?.unpaid ?? 0) > 0 ? "attention" : "default"}
          />
        </div>
      </section>

      {(counts?.orders_today_closed ?? 0) > 0 ? (
        <Link
          to="/app/orders?filter=closed"
          className="flex items-center gap-2 rounded-2xl border border-border-subtle bg-surface px-3.5 py-3 text-[14px] text-ink-secondary shadow-card"
        >
          <Ban className="h-4 w-4 shrink-0" />
          <span className="min-w-0 flex-1 truncate">
            {counts?.orders_today_closed} cancelled today
          </span>
          <span className="text-xs font-medium text-brand-600 underline">View</span>
        </Link>
      ) : null}

      {canCashflow ? (
        <Link
          to="/app/money"
          className="block rounded-2xl border border-border-subtle bg-surface px-3.5 py-3 shadow-card"
        >
          <span className="flex items-center justify-between gap-2">
            <span className="text-[13px] font-medium text-ink-secondary">
              Collected today
            </span>
            <span className="text-xs font-medium text-brand-600 underline">Money</span>
          </span>
          <MoneyAmount
            paise={cashflow?.total_cash_in_paise ?? 0}
            tone="positive"
            size="hero"
            className="mt-1 block"
          />
          <span className="mt-0.5 block text-[12px] text-ink-muted">
            Sales today {formatPaise(counts?.orders_today_sales_paise ?? 0)}
          </span>
        </Link>
      ) : null}

      {khata && khata.total_receivable_paise > 0 ? (
        <Link
          to="/app/customers?tab=dues"
          className="flex items-center gap-2 rounded-2xl border border-border-subtle bg-surface px-3.5 py-3 shadow-card"
        >
          <UserRound className="h-4 w-4 shrink-0 text-ink-secondary" />
          <span className="min-w-0 flex-1 truncate text-[14px]">
            <MoneyAmount paise={khata.total_receivable_paise} tone="due" size="sm" /> due
            from {khata.customers_with_dues_count}{" "}
            {khata.customers_with_dues_count === 1 ? "customer" : "customers"}
          </span>
          <span className="text-xs font-medium text-brand-600 underline">Collect</span>
        </Link>
      ) : null}

      {(counts?.due_recurring ?? 0) > 0 || (counts?.open_tasks ?? 0) > 0 ? (
        <div className="grid grid-cols-2 gap-2">
          {slots && (counts?.due_recurring ?? 0) > 0 ? (
            <button
              type="button"
              onClick={() => setBillsOpen(true)}
              className="flex min-h-11 items-center gap-2 rounded-xl border border-border-subtle bg-surface px-3 text-left text-[13px] font-medium shadow-card"
            >
              <Repeat className="h-4 w-4 shrink-0 text-ink-secondary" />
              Bills due · {counts?.due_recurring}
            </button>
          ) : null}
          {(counts?.open_tasks ?? 0) > 0 ? (
            <Link
              to="/app/tasks"
              className="flex min-h-11 items-center gap-2 rounded-xl border border-border-subtle bg-surface px-3 text-[13px] font-medium shadow-card"
            >
              <CheckSquare className="h-4 w-4 shrink-0 text-ink-secondary" />
              Tasks due · {counts?.open_tasks}
            </Link>
          ) : null}
        </div>
      ) : null}

      <AdaptiveSheet
        open={billsOpen}
        onOpenChange={setBillsOpen}
        title="Bills due"
        description="Recurring plans whose next bill is due."
        footer={
          <Button
            className="w-full"
            size="lg"
            loading={actions.busy === "bill:all"}
            onClick={() => void billAllDue()}
          >
            Generate all due bills
          </Button>
        }
      >
        <div className="space-y-2 pb-2">
          {plansQuery.isLoading ? (
            <p className="text-sm text-ink-muted">Loading…</p>
          ) : duePlans.length === 0 ? (
            <p className="text-[15px] text-ink-secondary">Nothing due right now.</p>
          ) : (
            <ul className="space-y-2">
              {duePlans.map((plan) => (
                <li
                  key={plan.id}
                  className="flex items-center gap-2 rounded-xl border border-border-subtle px-3 py-2.5"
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
                    loading={actions.busy === `bill:${plan.id}`}
                    onClick={() => void billNow(plan.id)}
                  >
                    Bill now
                  </Button>
                </li>
              ))}
            </ul>
          )}
          {actions.error ? (
            <p className="rounded-xl bg-danger-50 px-3 py-2 text-[13px] text-danger-700">
              {actions.error}
            </p>
          ) : null}
        </div>
      </AdaptiveSheet>

      <UndoToast state={toast} onDismiss={() => setToast(null)} duration={2600} />
    </div>
  );
}
