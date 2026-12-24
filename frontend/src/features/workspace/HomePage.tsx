import { useQueryClient } from "@tanstack/react-query";
import {
  BadgeCheck,
  CalendarClock,
  CheckSquare,
  ChevronRight,
  Download,
  ListOrdered,
  Package,
  ReceiptText,
  Repeat,
  Smartphone,
  UserRound,
  Wallet,
} from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";

import { api, errorMessage } from "../../api/client";
import { useAuth } from "../../auth/AuthProvider";
import { PostActionNotifySheet, type NotifyMessage } from "../../components/PostActionNotifySheet";
import { TrialMilestoneBar } from "../growth/TrialMilestoneBar";
import { Button } from "../../components/ui/Button";
import { MoneyAmount } from "../../components/ui/MoneyAmount";
import { StatusBadge } from "../../components/ui/StatusBadge";
import { UndoToast } from "../../components/ui/UndoToast";
import { OrderDetailSheet } from "./OrderDetailSheet";
import { ShopSetupGuide } from "./ShopSetupGuide";
import { copy } from "../../lib/copy";
import { formatPaise } from "../../lib/money";
import { notifyMessage } from "../../lib/templates";
import { cn, formatDate, formatTime, timeAgo, titleCase } from "../../lib/utils";
import { isIosSafari, isStandalone, useInstallPrompt } from "../../lib/install";
import {
  useCustomers,
  useOrderActivity,
  useOrders,
  useSubscription,
  useToday,
  useWorkspace,
  type OrderRow,
} from "./hooks";
import { toLocalIso } from "./schedule/DateStripBar";

function timeLabel(ms: number): string {
  return formatTime(ms);
}

interface NotifyState {
  title: string;
  message: NotifyMessage;
  phone?: string | null;
}

/** One at-a-glance counter on the home dashboard; links to the work it counts. */
function SummaryTile({
  icon,
  label,
  value,
  to,
  href,
  tone = "default",
}: {
  icon: ReactNode;
  label: string;
  value: number;
  to?: string;
  /** Same-page anchor (e.g. scroll to a section on this screen). */
  href?: string;
  tone?: "default" | "attention";
}) {
  const body = (
    <>
      <span className="flex min-w-0 items-center gap-1.5 text-[11px] leading-tight text-ink-secondary">
        <span className="shrink-0">{icon}</span>
        <span>{label}</span>
      </span>
      <span className="mt-1 block text-xl font-semibold tabular-nums">{value}</span>
    </>
  );
  const className = cn(
    "rounded-xl border p-3 text-left shadow-card transition-colors",
    tone === "attention"
      ? "border-attention-200 bg-attention-50 text-attention-700"
      : "border-border-subtle bg-surface text-ink-primary",
  );
  if (to) {
    return (
      <Link to={to} className={className}>
        {body}
      </Link>
    );
  }
  if (href) {
    return (
      <a href={href} className={className}>
        {body}
      </a>
    );
  }
  return <div className={className}>{body}</div>;
}

export function HomePage() {
  const { merchantId, openShare } = useWorkspace();
  const { membership, user } = useAuth();
  const { canInstall, install } = useInstallPrompt();
  const installed = isStandalone();
  const iosSafari = isIosSafari();
  const showInstallCard = !installed;
  const { data: subscriptionOverview } = useSubscription(merchantId);
  const queryClient = useQueryClient();
  const { data: today } = useToday(merchantId);
  const { data: customers } = useCustomers(merchantId, "", "dues");
  const ordersQuery = useOrders(merchantId);
  const { data: orders } = ordersQuery;
  const orderActivity = useOrderActivity(
    merchantId,
    orders?.items.find((order) => order.source === "storefront")?.id ?? null,
    Boolean(orders),
  );
  const [notify, setNotify] = useState<NotifyState | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [claimBusy, setClaimBusy] = useState<string | null>(null);
  const [toast, setToast] = useState<{ message: string } | null>(null);
  const [selectedOrder, setSelectedOrder] = useState<string | null>(null);
  const [error, setError] = useState("");

  const refresh = () => queryClient.invalidateQueries();

  const act = async (orderId: string, action: "confirm" | "decline", reason?: string) => {
    setBusy(`${action}:${orderId}`);
    setError("");
    try {
      const { error: apiError } = await api.POST(
        "/api/v1/m/{merchant_id}/orders/{order_id}/actions/{action}",
        {
          params: { path: { merchant_id: merchantId, order_id: orderId, action } },
          body: { reason: reason ?? null },
        },
      );
      if (apiError) throw apiError;
      await refresh();
      if (action === "confirm") {
        const order = today?.pending_orders.find((row) => row.id === orderId);
        const number = String(order?.order_number ?? "");
        setNotify({
          title: `Order ${number} confirmed`,
          message: notifyMessage("order_confirmed", {
            customer_name: String(order?.buyer_name ?? ""),
            shop_name: membership?.display_name ?? "",
            order_no: number,
            total: formatPaise(Number(order?.grand_total_paise ?? 0)),
          }),
          phone: order?.buyer_phone as string | null | undefined,
        });
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const progress = async (orderId: string, action: "start" | "complete") => {
    setBusy(`${action}:${orderId}`);
    setError("");
    try {
      const { error: apiError } = await api.POST(
        "/api/v1/m/{merchant_id}/orders/{order_id}/actions/{action}",
        {
          params: { path: { merchant_id: merchantId, order_id: orderId, action } },
          body: { reason: null },
        },
      );
      if (apiError) throw apiError;
      setToast({ message: action === "start" ? "Order started" : "Order marked done" });
      await refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const decideClaim = async (
    orderId: string,
    paymentId: string,
    action: "verify" | "reject",
  ) => {
    setClaimBusy(`${paymentId}:${action}`);
    setError("");
    try {
      const path = { merchant_id: merchantId, order_id: orderId, payment_id: paymentId };
      const { error: apiError } =
        action === "verify"
          ? await api.POST(
              "/api/v1/m/{merchant_id}/orders/{order_id}/payments/{payment_id}/verify",
              { params: { path }, body: {} },
            )
          : await api.POST(
              "/api/v1/m/{merchant_id}/orders/{order_id}/payments/{payment_id}/reject",
              { params: { path }, body: { reason: "Could not find this payment" } },
            );
      if (apiError) throw apiError;
      setToast({ message: action === "verify" ? "Payment verified" : "Payment rejected" });
      await refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setClaimBusy(null);
    }
  };

  const billNow = async (planId: string) => {
    setBusy(`bill:${planId}`);
    setError("");
    try {
      const { error: apiError } = await api.POST(
        "/api/v1/m/{merchant_id}/recurring-plans/{plan_id}/bill-now",
        { params: { path: { merchant_id: merchantId, plan_id: planId } } },
      );
      if (apiError) throw apiError;
      setToast({ message: "Bill created" });
      await refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const billAllDue = async () => {
    setBusy("bill:all");
    setError("");
    try {
      const { data, error: apiError } = await api.POST(
        "/api/v1/m/{merchant_id}/recurring-plans/bill-due",
        { params: { path: { merchant_id: merchantId } } },
      );
      if (apiError) throw apiError;
      const result = data as unknown as {
        due: number;
        billed: unknown[];
        failed: unknown[];
      };
      setToast({
        message:
          result.billed.length === 0
            ? "No bills generated"
            : `${result.billed.length} bill${result.billed.length === 1 ? "" : "s"} generated`,
      });
      await refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const bookingTimeline = useMemo(() => {
    const rows = [...(today?.today_bookings ?? [])]
      .map((booking) => ({
        booking,
        start: booking.starts_at ? new Date(String(booking.starts_at)).getTime() : NaN,
        end: booking.ends_at ? new Date(String(booking.ends_at)).getTime() : NaN,
      }))
      .filter((row) => Number.isFinite(row.start))
      .sort((left, right) => left.start - right.start);
    const entries: Array<
      | { kind: "booking"; booking: Record<string, unknown>; start: number }
      | { kind: "gap"; start: number; mins: number }
    > = [];
    rows.forEach((row, index) => {
      const previous = rows[index - 1];
      if (
        previous &&
        Number.isFinite(previous.end) &&
        row.start - previous.end >= 15 * 60_000
      ) {
        entries.push({
          kind: "gap",
          start: previous.end,
          mins: Math.round((row.start - previous.end) / 60_000),
        });
      }
      entries.push({ kind: "booking", booking: row.booking, start: row.start });
    });
    return entries;
  }, [today]);

  const firstName = user?.full_name.split(" ")[0] ?? "there";
  const counts = today?.counts;
  const isActiveOrder = (status: string) =>
    ["requested", "confirmed", "in_progress"].includes(status);
  const recentOrders = [...(orders?.items ?? [])]
    .sort(
      (a, b) =>
        Number(isActiveOrder(b.order_status)) - Number(isActiveOrder(a.order_status)) ||
        new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
    )
    .slice(0, 5);
  const dueCustomers = (customers?.items ?? [])
    .filter((customer) => customer.balance_paise > 0)
    .slice(0, 4);

  const orderQuickAction = (order: OrderRow) => {
    if (order.order_status === "confirmed") {
      return (
        <Button
          className="h-8 min-h-8 px-2.5 text-xs"
          loading={busy === `start:${order.id}`}
          onClick={() => void progress(order.id, "start")}
        >
          Start
        </Button>
      );
    }
    if (order.order_status === "in_progress") {
      return (
        <Button
          className="h-8 min-h-8 px-2.5 text-xs"
          loading={busy === `complete:${order.id}`}
          onClick={() => void progress(order.id, "complete")}
        >
          Done
        </Button>
      );
    }
    if (order.order_status === "completed" && order.payment_status !== "paid") {
      return (
        <Button
          variant="secondary"
          className="h-8 min-h-8 px-2.5 text-xs"
          onClick={() => setSelectedOrder(order.id)}
        >
          Collect
        </Button>
      );
    }
    return null;
  };

  return (
    <div className="space-y-4">
      <header className="pt-2">
        <p className="text-[13px] text-ink-secondary">
          {membership?.display_name} · {formatDate(new Date())}
        </p>
        <h1 className="text-xl font-semibold tracking-tight">Namaste, {firstName}</h1>
      </header>

      {showInstallCard ? (
        <section className="flex items-center justify-between gap-3 rounded-2xl border border-brand-200 bg-brand-50 p-3">
          <div className="flex min-w-0 items-center gap-2">
            <Smartphone className="h-5 w-5 shrink-0 text-brand-700" />
            <div className="min-w-0">
              <p className="text-[13px] font-medium text-brand-800">Install app</p>
              {canInstall ? (
                <p className="text-xs text-brand-700">Add it to your home screen</p>
              ) : iosSafari ? (
                <p className="text-xs text-brand-700">
                  In Safari, tap Share, then “Add to Home Screen”.
                </p>
              ) : (
                <p className="text-xs text-brand-700">
                  Open this page in Chrome or Edge to install the app.
                </p>
              )}
            </div>
          </div>
          {canInstall ? (
            <Button
              variant="secondary"
              className="shrink-0"
              leading={<Download className="h-4 w-4" />}
              onClick={() => void install()}
            >
              Install
            </Button>
          ) : null}
        </section>
      ) : null}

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
        <div className="flex items-center justify-between">
          <h2 className="text-[13px] font-medium text-ink-secondary">Today at a glance</h2>
          <Link to="/app/orders" className="text-xs text-brand-600 underline">
            Open orders
          </Link>
        </div>
        <div className="grid grid-cols-3 gap-2">
          <SummaryTile
            icon={<ReceiptText className="h-3.5 w-3.5" />}
            label="Pending requests"
            value={counts?.pending_orders ?? 0}
            to="/app/orders?filter=requested"
            tone={(counts?.pending_orders ?? 0) > 0 ? "attention" : "default"}
          />
          <SummaryTile
            icon={<Wallet className="h-3.5 w-3.5" />}
            label="Unpaid orders"
            value={orders?.counts?.unpaid ?? 0}
            to="/app/orders?filter=unpaid"
            tone={(orders?.counts?.unpaid ?? 0) > 0 ? "attention" : "default"}
          />
          <SummaryTile
            icon={<CheckSquare className="h-3.5 w-3.5" />}
            label="Open tasks"
            value={counts?.open_tasks ?? 0}
            to="/app/tasks"
          />
        </div>
      </section>

      <div className="grid grid-cols-4 gap-2">
        <Link
          to="/app/orders?new=1"
          className="flex min-h-[4.5rem] flex-col items-center justify-center gap-1 rounded-xl bg-brand-600 px-1 text-[11px] font-medium text-white sm:min-h-12 sm:flex-row sm:gap-2 sm:px-2 sm:text-[13px]"
        >
          <ReceiptText className="h-5 w-5 shrink-0" /> New Bill
        </Link>
        <Link
          to="/app/money?new=1"
          className="flex min-h-[4.5rem] flex-col items-center justify-center gap-1 rounded-xl border border-border-strong bg-surface px-1 text-[11px] font-medium sm:min-h-12 sm:flex-row sm:gap-2 sm:px-2 sm:text-[13px]"
        >
          <Wallet className="h-5 w-5 shrink-0" /> Expense
        </Link>
        <Link
          to="/app/items?new=1"
          className="flex min-h-[4.5rem] flex-col items-center justify-center gap-1 rounded-xl border border-border-strong bg-surface px-1 text-[11px] font-medium sm:min-h-12 sm:flex-row sm:gap-2 sm:px-2 sm:text-[13px]"
        >
          <Package className="h-5 w-5 shrink-0" /> Item
        </Link>
        <Link
          to="/app/customers?new=1"
          className="flex min-h-[4.5rem] flex-col items-center justify-center gap-1 rounded-xl border border-border-strong bg-surface px-1 text-[11px] font-medium sm:min-h-12 sm:flex-row sm:gap-2 sm:px-2 sm:text-[13px]"
        >
          <UserRound className="h-5 w-5 shrink-0" /> Customer
        </Link>
      </div>

      {error ? (
        <p className="rounded-xl bg-danger-50 px-3 py-2 text-[13px] text-danger-700">{error}</p>
      ) : null}
      {orderActivity.isError ? (
        <p
          role="status"
          className="rounded-xl bg-attention-50 px-3 py-2 text-[13px] text-attention-700"
        >
          Automatic new-order checks failed. The dashboard will retry; updates may be delayed.
        </p>
      ) : null}

      {counts && counts.pending_orders + counts.unverified_claims > 0 ? (
        <section className="rounded-2xl border border-attention-200 bg-attention-50 p-4">
          <div className="mb-2 flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-base font-semibold text-attention-700">
              <ReceiptText className="h-4 w-4" /> {copy.newRequests}
            </h2>
            <Link to="/app/orders" className="text-xs font-medium text-attention-700 underline">
              View all
            </Link>
          </div>
          <ul className="space-y-2">
            {today?.pending_orders.map((order) => (
              <li key={String(order.id)} className="rounded-xl bg-surface p-3 shadow-card">
                <div className="flex items-center justify-between gap-2">
                  <button
                    className="flex min-w-0 flex-1 items-center gap-2 text-left"
                    onClick={() => setSelectedOrder(String(order.id))}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px] font-medium">
                        {String(order.order_number)} · {String(order.buyer_name ?? "Customer")}
                      </span>
                      <span className="flex items-center gap-1.5">
                        <MoneyAmount paise={Number(order.grand_total_paise)} tone="muted" size="sm" />
                        <span className="text-xs text-ink-muted">
                          {timeAgo(String(order.created_at))}
                        </span>
                      </span>
                      {order.customer_note ? (
                        <span className="mt-1 line-clamp-2 block rounded-lg bg-attention-50 px-2 py-1 text-[13px] text-attention-700">
                          {String(order.customer_note)}
                        </span>
                      ) : null}
                    </span>
                    <ChevronRight className="h-4 w-4 shrink-0 text-ink-muted" />
                  </button>
                  <div className="flex shrink-0 gap-2">
                    <Button
                      variant="secondary"
                      className="h-9 min-h-9 px-3 text-[13px]"
                      loading={busy === `decline:${String(order.id)}`}
                      onClick={() => void act(String(order.id), "decline", "Declined by shop")}
                    >
                      Decline
                    </Button>
                    <Button
                      className="h-9 min-h-9 px-3 text-[13px]"
                      loading={busy === `confirm:${String(order.id)}`}
                      onClick={() => void act(String(order.id), "confirm")}
                    >
                      Confirm
                    </Button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
          {today?.unverified_claims.length ? (
            <div className="mt-2 space-y-2">
              <p className="flex items-center gap-1.5 text-[13px] font-medium text-attention-700">
                <BadgeCheck className="h-4 w-4" /> {copy.customerMarkedPaid}
              </p>
              {today.unverified_claims.map((claim) => (
                <div key={String(claim.id)} className="rounded-xl bg-surface p-3 shadow-card">
                  <div className="flex items-center justify-between gap-2">
                    <button
                      className="min-w-0 flex-1 text-left"
                      onClick={() => setSelectedOrder(String(claim.order_id))}
                    >
                      <p className="truncate text-[15px] font-medium">
                        {String(claim.order_number)}
                      </p>
                      <p className="text-[13px] text-ink-secondary">
                        {titleCase(String(claim.payment_mode))}
                        {claim.utr_reference ? ` · UTR ${String(claim.utr_reference)}` : ""}
                      </p>
                    </button>
                    <MoneyAmount paise={Number(claim.amount_paise)} />
                  </div>
                  <div className="mt-2 flex gap-2">
                    <Button
                      variant="secondary"
                      className="h-9 min-h-9 flex-1 text-[13px]"
                      loading={claimBusy === `${String(claim.id)}:reject`}
                      onClick={() => void decideClaim(String(claim.order_id), String(claim.id), "reject")}
                    >
                      Not received
                    </Button>
                    <Button
                      className="h-9 min-h-9 flex-1 text-[13px]"
                      loading={claimBusy === `${String(claim.id)}:verify`}
                      onClick={() => void decideClaim(String(claim.order_id), String(claim.id), "verify")}
                    >
                      Verify received
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          ) : null}
        </section>
      ) : null}

      {today?.today_bookings.length ? (
        <section className="rounded-2xl border border-border-subtle bg-surface p-4 shadow-card">
          <div className="mb-1 flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-base font-semibold">
              <CalendarClock className="h-4 w-4 text-ink-secondary" /> Today's timeline
            </h2>
            <Link
              to={`/app/schedule?date=${toLocalIso(new Date())}`}
              className="shrink-0 text-xs text-brand-600 underline"
            >
              Block time
            </Link>
          </div>
          <ul className="space-y-1">
            {bookingTimeline.map((entry, index) =>
              entry.kind === "gap" ? (
                <li key={`gap-${index}`}>
                  <Link
                    to={`/app/schedule?date=${toLocalIso(new Date(entry.start))}`}
                    className="flex min-h-9 items-center gap-2 rounded-lg border border-dashed border-border-subtle px-2 text-[12px] text-ink-muted hover:bg-surface-subtle"
                  >
                    <span className="w-12 shrink-0 text-right tabular-nums">
                      {timeLabel(entry.start)}
                    </span>
                    Free · {entry.mins} min
                    <span className="ml-auto font-medium text-brand-600">+ Book</span>
                  </Link>
                </li>
              ) : (
                <li key={String(entry.booking.id)} className="flex gap-2">
                  <span className="w-12 shrink-0 pt-2 text-right text-[11px] font-medium tabular-nums text-ink-muted">
                    {timeLabel(entry.start)}
                  </span>
                  <button
                    onClick={() => setSelectedOrder(String(entry.booking.order_id))}
                    className="min-w-0 flex-1 rounded-xl border border-border-subtle px-3 py-2 text-left hover:border-border-strong"
                  >
                    <span className="block truncate text-[14px] font-medium">
                      {String(entry.booking.order_number)} ·{" "}
                      {String(entry.booking.schedule_label ?? "Booking")}
                    </span>
                    {entry.booking.ends_at ? (
                      <span className="block text-[11px] text-ink-muted">
                        until {timeLabel(new Date(String(entry.booking.ends_at)).getTime())}
                      </span>
                    ) : null}
                  </button>
                </li>
              ),
            )}
          </ul>
        </section>
      ) : null}

      {today?.due_recurring.length ? (
        <section id="bills-due" className="scroll-mt-16 rounded-2xl border border-border-subtle bg-surface p-4 shadow-card">
          <div className="mb-1 flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-base font-semibold">
              <Repeat className="h-4 w-4 text-ink-secondary" /> Bills due
            </h2>
            <Button
              variant="secondary"
              className="h-8 min-h-8 px-2.5 text-xs"
              loading={busy === "bill:all"}
              onClick={() => void billAllDue()}
            >
              Generate all
            </Button>
          </div>
          <ul className="divide-y divide-border-subtle">
            {today.due_recurring.map((plan) => (
              <li key={String(plan.id)} className="flex items-center gap-2 py-2">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px]">
                    {String(plan.customer_name)} · {String(plan.title)}
                  </span>
                  <span className="block text-xs text-ink-muted">
                    {String(plan.recurring_interval)} · {formatDate(String(plan.next_due_date))}
                  </span>
                </span>
                <MoneyAmount paise={Number(plan.unit_price_paise)} size="sm" />
                <Button
                  className="h-8 min-h-8 px-2.5 text-xs"
                  loading={busy === `bill:${String(plan.id)}`}
                  onClick={() => void billNow(String(plan.id))}
                >
                  Bill now
                </Button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="rounded-2xl border border-border-subtle bg-surface shadow-card">
        <div className="flex items-center justify-between px-4 pt-3">
          <h2 className="flex items-center gap-2 text-base font-semibold">
            <ListOrdered className="h-4 w-4 text-ink-secondary" /> Recent orders & bills
          </h2>
          <Link to="/app/orders" className="text-xs text-brand-600 underline">
            All orders
          </Link>
        </div>
        {recentOrders.length ? (
          <ul className="divide-y divide-border-subtle px-4 pb-1">
            {recentOrders.map((order) => (
              <li key={order.id} className="flex items-center gap-2 py-2">
                <button className="min-w-0 flex-1 text-left" onClick={() => setSelectedOrder(order.id)}>
                  <span className="block truncate text-[15px]">
                    {order.order_number} · {order.buyer_name || "Walk-in"}
                  </span>
                  <span className="flex items-center gap-1.5 text-xs text-ink-muted">
                    {timeAgo(order.created_at)}
                    <StatusBadge status={order.order_status} />
                  </span>
                </button>
                <MoneyAmount paise={order.grand_total_paise} size="sm" />
                {orderQuickAction(order)}
              </li>
            ))}
          </ul>
        ) : (
          <p className="px-4 pb-3 pt-1 text-[15px] text-ink-secondary">
            {copy.empty.orders.body}
          </p>
        )}
      </section>

      {dueCustomers.length ? (
        <section className="rounded-2xl border border-border-subtle bg-surface shadow-card">
          <div className="flex items-center justify-between px-4 pt-3">
            <h2 className="flex items-center gap-2 text-base font-semibold">
              <UserRound className="h-4 w-4 text-ink-secondary" /> Dues to collect
            </h2>
            <Link to="/app/customers?tab=dues" className="text-xs text-brand-600 underline">
              All customers
            </Link>
          </div>
          <ul className="divide-y divide-border-subtle px-4 pb-1">
            {dueCustomers.map((customer) => (
              <li key={customer.id}>
                <Link
                  to={`/app/customers?customer=${customer.id}`}
                  className="flex items-center justify-between gap-2 py-2"
                >
                  <span className="min-w-0">
                    <span className="block truncate text-[15px]">{customer.name}</span>
                    <span className="block text-xs text-ink-muted">
                      {customer.phone || "No phone"}
                    </span>
                  </span>
                  <MoneyAmount paise={customer.balance_paise} tone="due" size="sm" />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="rounded-2xl border border-border-subtle bg-surface p-4 shadow-card">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-base font-semibold">
            <CheckSquare className="h-4 w-4 text-ink-secondary" /> Up next
          </h2>
          <Link to="/app/tasks" className="text-xs text-brand-600 underline">
            All tasks
          </Link>
        </div>
        {today?.open_tasks.length ? (
          <ul className="divide-y divide-border-subtle">
            {today.open_tasks.map((task) => (
              <li key={task.id}>
                <Link
                  to="/app/tasks"
                  className="flex items-center justify-between gap-2 py-2"
                >
                  <span className="truncate text-[15px]">{task.title}</span>
                  <span className="shrink-0 text-xs text-ink-muted">
                    {formatDate(task.due_date) || "Today"}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[15px] text-ink-secondary">{copy.empty.tasks.body}</p>
        )}
      </section>

      <PostActionNotifySheet
        open={notify !== null}
        onOpenChange={(open) => {
          if (!open) setNotify(null);
        }}
        title={notify?.title ?? ""}
        message={notify?.message ?? null}
        phone={notify?.phone}
      />
      <UndoToast state={toast} onDismiss={() => setToast(null)} duration={2600} />
      <OrderDetailSheet
        orderId={selectedOrder}
        onOpenChange={() => setSelectedOrder(null)}
      />
    </div>
  );
}

