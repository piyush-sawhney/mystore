import { useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight,
  BadgeCheck,
  CalendarClock,
  CheckSquare,
  ListOrdered,
  Plus,
  ReceiptText,
  Repeat,
  UserRound,
  Wallet,
} from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";

import { api, errorMessage } from "../../api/client";
import { useAuth } from "../../auth/AuthProvider";
import { PostActionNotifySheet, type NotifyMessage } from "../../components/PostActionNotifySheet";
import { Button } from "../../components/ui/Button";
import { MoneyAmount } from "../../components/ui/MoneyAmount";
import { StatusBadge } from "../../components/ui/StatusBadge";
import { copy } from "../../lib/copy";
import { formatDate, formatDateTime } from "../../lib/utils";
import { useCashflow, useCustomers, useOrders, useToday, useWorkspace } from "./hooks";

interface NotifyState {
  title: string;
  message: NotifyMessage;
  phone?: string | null;
}

export function HomePage() {
  const { merchantId } = useWorkspace();
  const { membership, user } = useAuth();
  const queryClient = useQueryClient();
  const { data: today } = useToday(merchantId);
  const { data: cashflow } = useCashflow(merchantId);
  const { data: customers } = useCustomers(merchantId, "", "dues");
  const { data: orders } = useOrders(merchantId);
  const [notify, setNotify] = useState<NotifyState | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");

  const refresh = () => queryClient.invalidateQueries();

  const act = async (orderId: string, action: "confirm" | "decline", reason?: string) => {
    setBusy(action);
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
          message: {
            en: copy.notify.orderConfirmed.en(number),
            hinglish: copy.notify.orderConfirmed.hinglish(number),
            hi: copy.notify.orderConfirmed.hi(number),
          },
          phone: order?.buyer_phone as string | null | undefined,
        });
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const firstName = user?.full_name.split(" ")[0] ?? "there";
  const counts = today?.counts;
  const recentOrders = (orders?.items ?? []).slice(0, 5);
  const dueCustomers = (customers?.items ?? [])
    .filter((customer) => customer.balance_paise > 0)
    .slice(0, 4);

  return (
    <div className="space-y-4">
      <header className="pt-2">
        <p className="text-[13px] text-ink-secondary">
          {membership?.display_name} · {formatDate(new Date())}
        </p>
        <h1 className="text-xl font-semibold tracking-tight">Namaste, {firstName}</h1>
      </header>

      <div className="grid grid-cols-2 gap-3">
        <Link
          to="/app/money"
          className="rounded-2xl border border-border-subtle bg-surface p-4 shadow-card"
        >
          <p className="text-[13px] text-ink-secondary">{copy.cashIn} today</p>
          <MoneyAmount paise={cashflow?.total_cash_in_paise} size="hero" className="mt-1 block" />
          <span className="mt-1 inline-flex items-center gap-1 text-xs text-brand-600">
            Money <ArrowRight className="h-3 w-3" />
          </span>
        </Link>
        <Link
          to="/app/customers"
          className="rounded-2xl border border-border-subtle bg-surface p-4 shadow-card"
        >
          <p className="text-[13px] text-ink-secondary">Pending Dues</p>
          <MoneyAmount
            paise={customers?.summary?.total_receivable_paise as number | undefined}
            tone="due"
            size="hero"
            className="mt-1 block"
          />
          <span className="mt-1 inline-flex items-center gap-1 text-xs text-brand-600">
            Customers <ArrowRight className="h-3 w-3" />
          </span>
        </Link>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <Link
          to="/app/orders?new=1"
          className="flex min-h-14 items-center justify-center gap-2 rounded-xl bg-brand-600 text-[15px] font-medium text-white"
        >
          <Plus className="h-5 w-5" /> New Bill
        </Link>
        <Link
          to="/app/money?new=1"
          className="flex min-h-14 items-center justify-center gap-2 rounded-xl border border-border-strong bg-surface text-[15px] font-medium"
        >
          <Plus className="h-5 w-5" /> Expense
        </Link>
        <Link
          to="/app/items?new=1"
          className="flex min-h-12 items-center justify-center gap-2 rounded-xl border border-border-strong bg-surface text-[15px] font-medium"
        >
          <Plus className="h-4 w-4" /> Item
        </Link>
        <Link
          to="/app/customers?new=1"
          className="flex min-h-12 items-center justify-center gap-2 rounded-xl border border-border-strong bg-surface text-[15px] font-medium"
        >
          <Plus className="h-4 w-4" /> Customer
        </Link>
      </div>

      {error ? (
        <p className="rounded-xl bg-danger-50 px-3 py-2 text-[13px] text-danger-700">{error}</p>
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
                  <div className="min-w-0">
                    <p className="truncate text-[15px] font-medium">
                      {String(order.order_number)} · {String(order.buyer_name ?? "Customer")}
                    </p>
                    <MoneyAmount paise={Number(order.grand_total_paise)} tone="muted" size="sm" />
                  </div>
                  <div className="flex shrink-0 gap-2">
                    <Button
                      variant="secondary"
                      className="h-9 min-h-9 px-3 text-[13px]"
                      loading={busy === "decline"}
                      onClick={() => void act(String(order.id), "decline", "Declined by shop")}
                    >
                      Decline
                    </Button>
                    <Button
                      className="h-9 min-h-9 px-3 text-[13px]"
                      loading={busy === "confirm"}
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
            <Link
              to="/app/orders?filter=claims"
              className="mt-2 flex items-center justify-between rounded-xl bg-surface px-3 py-2 text-[13px] text-attention-700"
            >
              <span className="flex items-center gap-1.5">
                <BadgeCheck className="h-4 w-4" />
                {counts.unverified_claims} {copy.customerMarkedPaid}
              </span>
              <ArrowRight className="h-4 w-4" />
            </Link>
          ) : null}
        </section>
      ) : null}

      <section className="rounded-2xl border border-border-subtle bg-surface shadow-card">
        <div className="flex items-center justify-between px-4 pt-3">
          <h2 className="flex items-center gap-2 text-base font-semibold">
            <ListOrdered className="h-4 w-4 text-ink-secondary" /> Recent orders
          </h2>
          <Link to="/app/orders" className="text-xs text-brand-600 underline">
            All orders
          </Link>
        </div>
        {recentOrders.length ? (
          <ul className="divide-y divide-border-subtle px-4 pb-1">
            {recentOrders.map((order) => (
              <li key={order.id}>
                <Link
                  to={`/app/orders?order=${order.id}`}
                  className="flex items-center justify-between gap-2 py-2"
                >
                  <span className="min-w-0">
                    <span className="block truncate text-[15px]">
                      {order.order_number} · {order.buyer_name || "Walk-in"}
                    </span>
                    <span className="block text-xs text-ink-muted">
                      {formatDateTime(order.created_at)}
                    </span>
                  </span>
                  <span className="flex shrink-0 items-center gap-2">
                    <MoneyAmount paise={order.grand_total_paise} size="sm" />
                    <StatusBadge status={order.order_status} />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="px-4 pb-3 pt-1 text-[15px] text-ink-secondary">
            No orders yet. Tap New Bill to make your first one.
          </p>
        )}
      </section>

      {dueCustomers.length ? (
        <section className="rounded-2xl border border-border-subtle bg-surface shadow-card">
          <div className="flex items-center justify-between px-4 pt-3">
            <h2 className="flex items-center gap-2 text-base font-semibold">
              <UserRound className="h-4 w-4 text-ink-secondary" /> Dues to collect
            </h2>
            <Link to="/app/customers" className="text-xs text-brand-600 underline">
              All customers
            </Link>
          </div>
          <ul className="divide-y divide-border-subtle px-4 pb-1">
            {dueCustomers.map((customer) => (
              <li key={customer.id} className="flex items-center justify-between gap-2 py-2">
                <span className="min-w-0">
                  <span className="block truncate text-[15px]">{customer.name}</span>
                  <span className="block text-xs text-ink-muted">
                    {customer.phone || "No phone"}
                  </span>
                </span>
                <MoneyAmount paise={customer.balance_paise} tone="due" size="sm" />
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-3">
        <SummaryCard
          icon={<CalendarClock className="h-4 w-4" />}
          label="Bookings today"
          value={String(counts?.today_bookings ?? 0)}
          to="/app/orders"
        />
        <SummaryCard
          icon={<Repeat className="h-4 w-4" />}
          label={copy.regularBills}
          value={String(counts?.due_recurring ?? 0)}
          to="/app/orders"
        />
        <SummaryCard
          icon={<CheckSquare className="h-4 w-4" />}
          label="Tasks due"
          value={String(counts?.open_tasks ?? 0)}
          to="/app/tasks"
        />
      </div>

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
              <li key={task.id} className="flex items-center justify-between gap-2 py-2">
                <span className="truncate text-[15px]">{task.title}</span>
                <span className="shrink-0 text-xs text-ink-muted">
                  {formatDate(task.due_date) || "Today"}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[15px] text-ink-secondary">{copy.empty.tasks.body}</p>
        )}
      </section>

      <section className="rounded-2xl border border-border-subtle bg-surface p-4 shadow-card">
        <h2 className="mb-2 flex items-center gap-2 text-base font-semibold">
          <Wallet className="h-4 w-4 text-ink-secondary" /> This month
        </h2>
        <div className="flex items-center justify-between py-1 text-[15px]">
          <span className="text-ink-secondary">Cash in</span>
          <MoneyAmount paise={cashflow?.total_cash_in_paise} tone="positive" />
        </div>
        <div className="flex items-center justify-between py-1 text-[15px]">
          <span className="text-ink-secondary">Cash out</span>
          <MoneyAmount paise={cashflow?.total_cash_out_paise} tone="due" />
        </div>
        <div className="mt-1 flex items-center justify-between border-t border-border-subtle pt-2 text-[15px] font-semibold">
          <span>Net</span>
          <MoneyAmount paise={cashflow?.net_cashflow_paise} />
        </div>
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
    </div>
  );
}

function SummaryCard({
  icon,
  label,
  value,
  to,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  to: string;
}) {
  return (
    <Link
      to={to}
      className="flex items-center gap-3 rounded-2xl border border-border-subtle bg-surface p-3 shadow-card"
    >
      <span className="grid h-9 w-9 place-items-center rounded-full bg-surface-subtle text-ink-secondary">
        {icon}
      </span>
      <span className="min-w-0">
        <span className="block truncate text-[13px] text-ink-secondary">{label}</span>
        <span className="block text-base font-semibold tabular-nums">{value}</span>
      </span>
    </Link>
  );
}
