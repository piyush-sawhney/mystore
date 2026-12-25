import { ArrowRight, Package, ReceiptText, UserRound, Wallet, WifiOff } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "../../components/ui/Button";
import { MoneyAmount } from "../../components/ui/MoneyAmount";
import { formatPaise } from "../../lib/money";
import { cn } from "../../lib/utils";
import { useLocal } from "../LocalProvider";

/** Summary-only landing for the local counter: tappable counts, no lists. */
function SummaryCard({
  icon,
  label,
  value,
  sub,
  onClick,
  tone = "default",
}: {
  icon: ReactNode;
  label: string;
  value: ReactNode;
  sub?: string;
  onClick: () => void;
  tone?: "default" | "attention";
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "spatial-card h-full rounded-2xl border p-3.5 text-left transition-transform active:translate-y-px",
        tone === "attention"
          ? "border-attention-200 bg-attention-50 text-attention-700"
          : "border-border-subtle bg-surface text-ink-primary hover:border-border-strong",
      )}
    >
      <span className="spatial-caption flex min-w-0 items-center gap-1.5 text-[12px] font-semibold leading-tight text-ink-secondary">
        <span className="shrink-0">{icon}</span>
        <span className="truncate">{label}</span>
      </span>
      <span className="spatial-title mt-1.5 block text-[26px] font-semibold leading-none tabular-nums">
        {value}
      </span>
      {sub ? (
        <span className="mt-1 block truncate text-[12px] opacity-75">{sub}</span>
      ) : null}
    </button>
  );
}

export function LocalTodayPage({
  onOpenOrders,
  onOpenCustomers,
  onOpenItems,
  onEditShop,
  onSignIn,
}: {
  onOpenOrders: () => void;
  onOpenCustomers: () => void;
  onOpenItems: () => void;
  onEditShop: () => void;
  onSignIn: () => void;
}) {
  const { shop, items, customers, orders } = useLocal();

  const cashInPaise = orders.reduce((sum, order) => sum + order.paidPaise, 0);
  const pendingDuesPaise = customers.reduce(
    (sum, customer) => sum + Math.max(0, customer.balancePaise),
    0,
  );
  const customersWithDues = customers.filter((c) => c.balancePaise > 0).length;
  const openOrders = orders.filter((order) =>
    ["requested", "accepted"].includes(order.status),
  ).length;

  return (
    <div className="space-y-4">
      <header className="pt-1">
        <p className="spatial-caption text-[13px] font-medium text-ink-secondary">{shop.name}</p>
        <h1 className="spatial-title text-xl font-semibold">Namaste! Your counter is ready.</h1>
      </header>

      {!shop.whatsapp ? (
        <button
          className="spatial-card flex w-full items-center justify-between rounded-2xl border border-brand-200 bg-brand-50 p-4 text-left transition-transform active:translate-y-px"
          onClick={onEditShop}
        >
          <span>
            <span className="block text-[15px] font-medium text-brand-700">
              Set up your shop
            </span>
            <span className="block text-[13px] text-ink-secondary">
              Add your name and phone number - it stays in this browser.
            </span>
          </span>
          <ArrowRight className="h-4 w-4 shrink-0 text-brand-700" />
        </button>
      ) : null}

      <section className="space-y-2">
        <h2 className="spatial-label">Needs attention</h2>
        <div className="grid grid-cols-2 gap-2">
          <SummaryCard
            icon={<ReceiptText className="h-4 w-4" />}
            label="Open orders"
            value={openOrders}
            sub={openOrders > 0 ? "requested + accepted" : "All clear"}
            onClick={onOpenOrders}
            tone={openOrders > 0 ? "attention" : "default"}
          />
          <SummaryCard
            icon={<UserRound className="h-4 w-4" />}
            label="Pending dues"
            value={formatPaise(pendingDuesPaise)}
            sub={
              customersWithDues > 0
                ? `from ${customersWithDues} ${customersWithDues === 1 ? "customer" : "customers"}`
                : "nothing owed"
            }
            onClick={onOpenCustomers}
            tone={pendingDuesPaise > 0 ? "attention" : "default"}
          />
        </div>
      </section>

      <section className="space-y-2">
        <h2 className="spatial-label">Today at the shop</h2>
        <div className="grid grid-cols-2 gap-2">
          <SummaryCard
            icon={<Wallet className="h-4 w-4" />}
            label="Cash collected"
            value={<MoneyAmount paise={cashInPaise} size="sm" />}
            sub="across all orders"
            onClick={onOpenOrders}
          />
          <SummaryCard
            icon={<Package className="h-4 w-4" />}
            label="Items"
            value={items.length}
            sub="in your shop"
            onClick={onOpenItems}
          />
        </div>
      </section>

      <section className="spatial-card rounded-2xl-subtle/60 p-4">
        <p className="flex items-center gap-2 text-[13px] font-medium text-ink-secondary">
          <WifiOff className="h-4 w-4" /> Saved on this device
        </p>
        <p className="mt-1 text-[13px] text-ink-secondary">
          {items.length} items · {customers.length} customers · {orders.length} orders.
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
