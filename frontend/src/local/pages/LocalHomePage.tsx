import { ArrowRight, Plus, ReceiptText, UserRound, WifiOff } from "lucide-react";

import { Button } from "../../components/ui/Button";
import { MoneyAmount } from "../../components/ui/MoneyAmount";
import { StatusBadge } from "../../components/ui/StatusBadge";
import { copy } from "../../lib/copy";
import { formatDateTime } from "../../lib/utils";
import { useLocal } from "../LocalProvider";

export function LocalHomePage({
  onAddItem,
  onAddCustomer,
  onNewOrder,
  onOpenOrders,
  onEditShop,
  onSignIn,
}: {
  onAddItem: () => void;
  onAddCustomer: () => void;
  onNewOrder: () => void;
  onOpenOrders: () => void;
  onEditShop: () => void;
  onSignIn: () => void;
}) {
  const { shop, items, customers, orders } = useLocal();

  const cashInPaise = orders.reduce((sum, order) => sum + order.paidPaise, 0);
  const pendingDuesPaise = customers.reduce(
    (sum, customer) => sum + Math.max(0, customer.balancePaise),
    0,
  );
  const openOrders = orders.filter((order) =>
    ["requested", "confirmed"].includes(order.status),
  ).length;

  return (
    <div className="space-y-4">
      <header className="pt-1">
        <p className="text-[13px] text-ink-secondary">{shop.name}</p>
        <h1 className="text-xl font-semibold tracking-tight">Namaste! Your counter is ready.</h1>
      </header>

      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-2xl border border-border-subtle bg-surface p-4 shadow-card">
          <p className="text-[13px] text-ink-secondary">Cash In</p>
          <MoneyAmount paise={cashInPaise} size="hero" className="mt-1 block" />
          <span className="mt-1 inline-flex items-center gap-1 text-xs text-brand-600">
            Collected <ArrowRight className="h-3 w-3" />
          </span>
        </div>
        <div className="rounded-2xl border border-border-subtle bg-surface p-4 shadow-card">
          <p className="text-[13px] text-ink-secondary">Pending Dues</p>
          <MoneyAmount paise={pendingDuesPaise} tone="due" size="hero" className="mt-1 block" />
          <span className="mt-1 inline-flex items-center gap-1 text-xs text-brand-600">
            Customers <ArrowRight className="h-3 w-3" />
          </span>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-2">
        <Button variant="secondary" className="h-14 flex-col gap-0.5 text-[13px]" onClick={onNewOrder}>
          <Plus className="h-4 w-4" /> New Bill
        </Button>
        <Button variant="secondary" className="h-14 flex-col gap-0.5 text-[13px]" onClick={onAddItem}>
          <ReceiptText className="h-4 w-4" /> Add Item
        </Button>
        <Button
          variant="secondary"
          className="h-14 flex-col gap-0.5 text-[13px]"
          onClick={onAddCustomer}
        >
          <UserRound className="h-4 w-4" /> Customer
        </Button>
      </div>

      {!shop.whatsapp ? (
        <button
          className="flex w-full items-center justify-between rounded-2xl border border-brand-200 bg-brand-50 p-4 text-left"
          onClick={onEditShop}
        >
          <span>
            <span className="block text-[15px] font-medium text-brand-700">
              Set up your shop
            </span>
            <span className="block text-[13px] text-ink-secondary">
              Add your name and WhatsApp number - it stays in this browser.
            </span>
          </span>
          <ArrowRight className="h-4 w-4 shrink-0 text-brand-700" />
        </button>
      ) : null}

      <section className="rounded-2xl border border-border-subtle bg-surface p-4 shadow-card">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-base font-semibold">Recent orders & bills</h2>
          {orders.length > 0 ? (
            <button className="text-xs text-brand-600 underline" onClick={onOpenOrders}>
              View all
            </button>
          ) : null}
        </div>
        {orders.length === 0 ? (
          <p className="text-[15px] text-ink-secondary">
            {copy.empty.orders.body}
          </p>
        ) : (
          <ul className="divide-y divide-border-subtle">
            {orders.slice(0, 4).map((order) => (
              <li key={order.id} className="flex items-center justify-between gap-2 py-2">
                <div className="min-w-0">
                  <p className="truncate text-[15px]">
                    {order.orderNumber}
                    {order.customerName ? ` · ${order.customerName}` : ""}
                  </p>
                  <p className="text-xs text-ink-muted">{formatDateTime(order.createdAt)}</p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <MoneyAmount paise={order.grandTotalPaise} size="sm" />
                  <StatusBadge status={order.status} />
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="rounded-2xl border border-border-subtle bg-surface-subtle/60 p-4">
        <p className="flex items-center gap-2 text-[13px] font-medium text-ink-secondary">
          <WifiOff className="h-4 w-4" /> Saved on this device
        </p>
        <p className="mt-1 text-[13px] text-ink-secondary">
          {items.length} items · {customers.length} customers · {openOrders} open orders.
          Nothing leaves this browser. Sign in whenever you want to sync or share your shop
          page.
        </p>
        <Button variant="secondary" className="mt-2" onClick={onSignIn}>
          Sign in to sync
        </Button>
      </section>
    </div>
  );
}
