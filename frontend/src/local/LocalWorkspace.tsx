import {
  ChevronRight,
  Home,
  Info,
  ListOrdered,
  LogIn,
  Package,
  Settings,
  Users,
  WifiOff,
} from "lucide-react";
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";

import { AdaptiveSheet } from "../components/ui/AdaptiveSheet";
import { Button } from "../components/ui/Button";
import { ConfirmButton } from "../components/ui/ConfirmButton";
import { TextInput } from "../components/ui/Field";
import { APP_NAME } from "../lib/brand";
import { cn, initials } from "../lib/utils";
import { LocalProvider, useLocal } from "./LocalProvider";
import { LocalCustomersPage } from "./pages/LocalCustomersPage";
import { LocalHomePage } from "./pages/LocalHomePage";
import { LocalItemsPage } from "./pages/LocalItemsPage";
import { LocalOrdersPage } from "./pages/LocalOrdersPage";

type LocalTab = "home" | "orders" | "customers" | "items";

const navItems = [
  { key: "home", label: "Today", icon: Home },
  { key: "orders", label: "Orders", icon: ListOrdered },
  { key: "items", label: "Items", icon: Package },
  { key: "customers", label: "Customers", icon: Users },
] as const;

/** No account needed: a full counter that lives in this browser. */
export function LocalWorkspace() {
  return (
    <LocalProvider>
      <LocalShell />
    </LocalProvider>
  );
}

function LocalShell() {
  const navigate = useNavigate();
  const { shop, saveShop, clearAll, items, customers, orders } = useLocal();
  const [tab, setTab] = useState<LocalTab>("home");
  const [intent, setIntent] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [shopOpen, setShopOpen] = useState(false);
  const [shopForm, setShopForm] = useState({
    name: shop.name,
    whatsapp: shop.whatsapp,
    customerAddress: shop.customerAddress !== false,
  });

  const openOrders = orders.filter((order) =>
    ["requested", "confirmed"].includes(order.status),
  ).length;
  const dueCustomers = customers.filter((customer) => customer.balancePaise > 0).length;

  const badge: Partial<Record<LocalTab, number>> = {
    orders: openOrders,
    customers: dueCustomers,
  };

  const go = (next: LocalTab, nextIntent: string | null = null) => {
    setTab(next);
    setIntent(nextIntent);
  };

  const openShop = () => {
    setShopForm({
      name: shop.name,
      whatsapp: shop.whatsapp,
      customerAddress: shop.customerAddress !== false,
    });
    setShopOpen(true);
  };

  const navButton = (
    { key, label, icon: Icon }: (typeof navItems)[number],
    compact = false,
  ) => (
    <button
      key={key}
      onClick={() => go(key)}
      className={cn(
        "relative flex min-h-11 items-center gap-2 rounded-xl text-[13px] font-medium transition-colors",
        compact ? "flex-1 flex-col justify-center gap-0.5 rounded-lg py-1" : "px-3 text-[15px]",
        tab === key
          ? "bg-brand-50 text-brand-700"
          : "text-ink-secondary hover:bg-surface-subtle hover:text-ink-primary",
      )}
    >
      <Icon className={compact ? "h-5 w-5" : "h-[18px] w-[18px]"} strokeWidth={1.75} />
      <span>{label}</span>
      {badge[key] ? (
        <span className="absolute right-1.5 top-1 grid h-4 min-w-4 place-items-center rounded-full bg-attention-700 px-1 text-[11px] font-semibold text-white">
          {badge[key]}
        </span>
      ) : null}
    </button>
  );

  return (
    <div className="min-h-dvh bg-canvas">
      <header className="sticky top-0 z-30 safe-top md:hidden">
        <div className="flex h-14 items-center justify-between border-b border-border-subtle bg-surface px-4">
          <button
            aria-label="Open menu"
            aria-expanded={menuOpen}
            className="flex min-h-11 min-w-11 items-center gap-1.5 text-left"
            onClick={() => setMenuOpen(true)}
          >
            <span className="grid h-8 w-8 place-items-center rounded-full bg-brand-50 text-xs font-semibold text-brand-700">
              {initials(shop.name)}
            </span>
            <span className="max-w-[9rem] truncate text-base font-semibold">{shop.name}</span>
            <span className="rounded-full bg-surface-subtle px-2 py-0.5 text-[11px] font-medium uppercase tracking-wide text-ink-muted">
              Local
            </span>
          </button>
          <div className="flex items-center gap-1">
            <Button
              variant="secondary"
              className="h-9 min-h-9 rounded-full px-3 text-[13px]"
              onClick={() => navigate("/login")}
            >
              Sign in
            </Button>
            <button
              aria-label="About the app and free tools"
              className="grid h-11 w-11 place-items-center rounded-full text-ink-secondary hover:bg-surface-subtle"
              onClick={() => navigate("/tools")}
            >
              <Info className="h-5 w-5" strokeWidth={1.75} />
            </button>
          </div>
        </div>
        <div className="flex items-center justify-center gap-1.5 bg-surface-subtle px-4 py-1 text-[11px] text-ink-muted">
          <WifiOff className="h-3 w-3" /> Saved in this browser · Sign in only when you want to sync
        </div>
      </header>

      <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 flex-col border-r border-border-subtle bg-surface md:flex">
        <div className="flex items-center gap-2 px-4 py-5">
          <span className="grid h-9 w-9 place-items-center rounded-full bg-brand-50 text-sm font-semibold text-brand-700">
            {initials(shop.name)}
          </span>
          <div className="min-w-0">
            <p className="truncate text-[15px] font-semibold">{shop.name}</p>
            <p className="text-xs text-ink-muted">Local · this device</p>
          </div>
        </div>
        <nav className="flex flex-1 flex-col gap-1 px-3">
          {navItems.map((entry) => navButton(entry))}
          <div className="my-2 border-t border-border-subtle" />
          <button
            onClick={() => navigate("/login")}
            className="flex min-h-11 items-center gap-2 rounded-xl px-3 text-[15px] text-ink-secondary hover:bg-surface-subtle hover:text-ink-primary"
          >
            Sign in to sync
          </button>
        </nav>
        <div className="px-3 pb-4">
          <button
            onClick={openShop}
            className="flex min-h-11 w-full items-center gap-2 rounded-xl px-3 text-[15px] text-ink-secondary hover:bg-surface-subtle hover:text-ink-primary"
          >
            <Settings className="h-[18px] w-[18px]" strokeWidth={1.75} /> Shop settings
          </button>
          <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 px-3 text-xs text-ink-muted">
            <Link to="/" className="hover:text-ink-secondary">About</Link>
            <Link to="/tools" className="hover:text-ink-secondary">Tools</Link>
            <Link to="/privacy" className="hover:text-ink-secondary">Privacy</Link>
            <Link to="/terms" className="hover:text-ink-secondary">Terms</Link>
          </div>
        </div>
      </aside>

      <main className="mx-auto w-full max-w-2xl px-4 pb-nav pt-3 md:ml-60 md:max-w-5xl md:px-8 md:pb-10">
        {tab === "home" ? (
          <LocalHomePage
            onAddItem={() => go("items", "add")}
            onAddCustomer={() => go("customers", "add")}
            onNewOrder={() => go("orders", "create")}
            onOpenOrders={() => go("orders")}
            onEditShop={openShop}
            onSignIn={() => navigate("/login")}
          />
        ) : null}
        {tab === "orders" ? <LocalOrdersPage intent={intent} onIntentDone={() => setIntent(null)} /> : null}
        {tab === "customers" ? (
          <LocalCustomersPage intent={intent} onIntentDone={() => setIntent(null)} />
        ) : null}
        {tab === "items" ? (
          <LocalItemsPage intent={intent} onIntentDone={() => setIntent(null)} />
        ) : null}
      </main>

      <footer className="mx-auto w-full max-w-2xl px-4 pb-24 pt-4 text-center text-[13px] text-ink-muted md:ml-60 md:max-w-5xl md:px-8 md:pb-8">
        <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2">
          <Link to="/" className="hover:text-ink-secondary">
            About {APP_NAME}
          </Link>
          <Link to="/tools" className="hover:text-ink-secondary">
            Free tools
          </Link>
          <Link to="/privacy" className="hover:text-ink-secondary">
            Privacy
          </Link>
          <Link to="/terms" className="hover:text-ink-secondary">
            Terms
          </Link>
          <Link to="/contact" className="hover:text-ink-secondary">
            Contact
          </Link>
        </div>
        <button
          onClick={() => navigate("/signup")}
          className="mt-2 font-medium text-brand-600 underline"
        >
          Create a shop
        </button>
      </footer>

      <nav
        aria-label="Primary"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-border-subtle bg-surface pb-[env(safe-area-inset-bottom)] md:hidden"
      >
        <div className="relative flex h-16 items-stretch justify-around px-2">
          {navButton(navItems[0], true)}
          {navButton(navItems[2], true)}
          <div className="relative flex flex-1 flex-col items-center justify-end pb-1.5">
            <button
              aria-label="Orders"
              onClick={() => go("orders")}
              className={cn(
                "absolute -top-6 grid h-14 w-14 place-items-center rounded-full text-white shadow-sheet ring-4 ring-surface transition-colors",
                tab === "orders" ? "bg-brand-700" : "bg-brand-600 hover:bg-brand-700",
              )}
            >
              <ListOrdered className="h-6 w-6" strokeWidth={1.75} />
              {badge.orders ? (
                <span className="absolute -right-1 -top-1 grid h-5 min-w-5 place-items-center rounded-full bg-attention-700 px-1 text-[11px] font-semibold text-white ring-2 ring-surface">
                  {badge.orders}
                </span>
              ) : null}
            </button>
            <span className="text-[11px] font-medium text-ink-secondary">Orders</span>
          </div>
          {navButton(navItems[3], true)}
        </div>
      </nav>

      {/* Sidebar behind the top-left logo (mobile). Desktop sees the rail. */}
      <AdaptiveSheet
        side="left"
        open={menuOpen}
        onOpenChange={setMenuOpen}
        title="Menu"
        description={shop.name}
      >
        <div className="space-y-4">
          <nav className="space-y-0.5" aria-label="Primary">
            {navItems.map((entry) => (
              <button
                key={entry.key}
                onClick={() => {
                  go(entry.key);
                  setMenuOpen(false);
                }}
                className={cn(
                  "flex min-h-11 w-full items-center gap-2.5 rounded-xl px-3 text-[15px] font-medium transition-colors",
                  tab === entry.key
                    ? "bg-brand-50 text-brand-700"
                    : "text-ink-secondary hover:bg-surface-subtle hover:text-ink-primary",
                )}
              >
                <entry.icon className="h-[18px] w-[18px] shrink-0" strokeWidth={1.75} />
                <span className="flex-1 text-left">{entry.label}</span>
                {badge[entry.key] ? (
                  <span className="grid h-5 min-w-5 place-items-center rounded-full bg-attention-700 px-1 text-[11px] font-semibold text-white">
                    {badge[entry.key]}
                  </span>
                ) : null}
              </button>
            ))}
          </nav>

          <div className="divide-y divide-border-subtle overflow-hidden rounded-2xl border border-border-subtle bg-surface shadow-card">
            <button
              className="flex min-h-11 w-full items-center gap-2.5 px-3 py-2 text-left hover:bg-surface-subtle"
              onClick={() => {
                setMenuOpen(false);
                window.setTimeout(openShop, 0);
              }}
            >
              <Settings className="h-4 w-4 shrink-0 text-ink-secondary" strokeWidth={1.75} />
              <span className="min-w-0 flex-1">
                <span className="block text-[14px] font-medium text-ink-primary">
                  Shop settings
                </span>
                <span className="block truncate text-[12px] text-ink-muted">
                  Name, WhatsApp and address options
                </span>
              </span>
              <ChevronRight className="h-4 w-4 shrink-0 text-ink-muted" />
            </button>
            <button
              className="flex min-h-11 w-full items-center gap-2.5 px-3 py-2 text-left hover:bg-surface-subtle"
              onClick={() => {
                setMenuOpen(false);
                navigate("/login");
              }}
            >
              <LogIn className="h-4 w-4 shrink-0 text-ink-secondary" strokeWidth={1.75} />
              <span className="min-w-0 flex-1">
                <span className="block text-[14px] font-medium text-ink-primary">
                  Sign in to sync
                </span>
                <span className="block truncate text-[12px] text-ink-muted">
                  Share your shop page and back up this device's data
                </span>
              </span>
              <ChevronRight className="h-4 w-4 shrink-0 text-ink-muted" />
            </button>
          </div>

          <p className="px-1 text-[13px] text-ink-secondary">
            {items.length} items · {customers.length} customers · {orders.length} orders
            saved in this browser.
          </p>
        </div>
      </AdaptiveSheet>

      <AdaptiveSheet
        open={shopOpen}
        onOpenChange={setShopOpen}
        title="Shop settings"
        description="Only stored in this browser until you sign in."
        footer={
          <Button
            className="w-full"
            size="lg"
            onClick={() => {
              void saveShop(shopForm).then(() => setShopOpen(false));
            }}
          >
            Save
          </Button>
        }
      >
        <div className="space-y-3">
          <TextInput
            label="Shop name"
            autoFocus
            placeholder="Sharma Kirana"
            value={shopForm.name}
            onChange={(event) =>
              setShopForm((current) => ({ ...current, name: event.target.value }))
            }
          />
          <TextInput
            label="WhatsApp number"
            type="tel"
            inputMode="tel"
            placeholder="+91 98111 22334"
            value={shopForm.whatsapp}
            onChange={(event) =>
              setShopForm((current) => ({ ...current, whatsapp: event.target.value }))
            }
          />
          <label className="flex min-h-11 items-center justify-between gap-3 rounded-xl border border-border-subtle px-3">
            <span>
              <span className="block text-[15px]">Save customer addresses</span>
              <span className="block text-[12px] text-ink-muted">
                Off hides address fields for customers
              </span>
            </span>
            <input
              type="checkbox"
              className="h-5 w-5 shrink-0 accent-[var(--color-brand-600)]"
              checked={shopForm.customerAddress}
              onChange={(event) =>
                setShopForm((current) => ({
                  ...current,
                  customerAddress: event.target.checked,
                }))
              }
            />
          </label>
          <div className="rounded-xl bg-surface-subtle p-3 text-[13px] text-ink-secondary">
            {items.length} items · {customers.length} customers · {orders.length} orders saved
            here.
          </div>
          <ConfirmButton
            variant="danger"
            className="w-full"
            confirmLabel="Tap again to delete everything"
            onConfirm={() => {
              void clearAll().then(() => setShopOpen(false));
            }}
          >
            Clear this device's data
          </ConfirmButton>
        </div>
      </AdaptiveSheet>
    </div>
  );
}
