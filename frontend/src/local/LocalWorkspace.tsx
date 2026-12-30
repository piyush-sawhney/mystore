import {
  ChevronRight,
  Home,
  Info,
  ListOrdered,
  LogIn,
  Menu,
  Package,
  Settings,
  Users,
  WifiOff,
} from "lucide-react";
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";

import { ShopName } from "../components/ShopIdentity";
import { AdaptiveSheet } from "../components/ui/AdaptiveSheet";
import { BottomTabBar } from "../components/ui/BottomTabBar";
import { Button } from "../components/ui/Button";
import { ConfirmButton } from "../components/ui/ConfirmButton";
import { PhoneInput, TextInput } from "../components/ui/Field";
import { SwitchRow } from "../components/ui/Switches";
import { ThemeSegmented, ThemeToggleButton } from "../components/ui/ThemeToggle";
import { APP_NAME } from "../lib/brand";
import { cn, initials } from "../lib/utils";
import { LocalProvider, useLocal } from "./LocalProvider";
import { LocalCustomersPage } from "./pages/LocalCustomersPage";
import { LocalTodayPage } from "./pages/LocalTodayPage";
import { LocalItemsPage } from "./pages/LocalItemsPage";
import { LocalOrdersPage } from "./pages/LocalOrdersPage";

type LocalTab = "today" | "orders" | "customers" | "items";

const navItems = [
  { key: "today", label: "Today", icon: Home },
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
  const [tab, setTab] = useState<LocalTab>("orders");
  const [intent, setIntent] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [shopOpen, setShopOpen] = useState(false);
  const [shopForm, setShopForm] = useState({
    name: shop.name,
    whatsapp: shop.whatsapp,
    customerAddress: shop.customerAddress !== false,
  });

  const openOrders = orders.filter((order) =>
    ["requested", "accepted"].includes(order.status),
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
        compact ? "flex-1 flex-col justify-center gap-0.5 rounded-full py-1" : "px-3 text-[15px]",
        tab === key
          ? "spatial-inset text-brand-700 outline-none focus-visible:ring-2 focus-visible:ring-brand-200"
          : "spatial-tab-item text-ink-secondary hover:text-ink-primary outline-none focus-visible:ring-2 focus-visible:ring-brand-200",
      )}
    >
      <Icon className={compact ? "h-5 w-5" : "h-[18px] w-[18px]"} strokeWidth={1.75} />
      <span>{label}</span>
      {badge[key] ? (
        <span className="spatial-badge absolute right-1.5 top-1 grid h-4 min-w-4 place-items-center rounded-full bg-attention-700 px-1 text-ink-inverse">
          {badge[key]}
        </span>
      ) : null}
    </button>
  );

  return (
    <div className="min-h-dvh bg-canvas">
      <header className="sticky top-0 z-30 safe-top md:hidden">
        <div className="spatial-topbar flex h-14 items-center justify-between px-4">
          <button
            aria-label="Open menu"
            aria-expanded={menuOpen}
            className="flex min-h-11 min-w-0 items-center gap-1.5 text-left"
            onClick={() => setMenuOpen(true)}
          >
            <span className="spatial-inset grid h-8 w-8 place-items-center rounded-full text-xs font-semibold text-brand-700">
              {initials(shop.name)}
            </span>
            <ShopName name={shop.name} baseSize={16} minSize={11} className="text-ink-primary" />
            <span className="spatial-badge shrink-0 rounded-full bg-surface-subtle px-2 py-0.5 text-ink-muted">
              Local
            </span>
          </button>
          <div className="flex shrink-0 items-center gap-1">
            <Button
              variant="secondary"
              className="h-9 min-h-9 rounded-full px-3 text-[13px]"
              onClick={() => navigate("/login")}
            >
              Sign in
            </Button>
            <button
              aria-label="About the app and free tools"
              className="spatial-icon-key grid h-11 w-11 place-items-center rounded-full text-ink-secondary"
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

      <aside className="spatial-sheet spatial-rail fixed inset-y-3 left-3 z-30 hidden w-60 flex-col rounded-[var(--radius-sheet)] md:flex">
        <div className="flex items-center gap-2 px-4 py-5">
          <span className="spatial-inset grid h-9 w-9 place-items-center rounded-full text-sm font-semibold text-brand-700">
            {initials(shop.name)}
          </span>
          <div className="min-w-0 flex-1">
            <ShopName name={shop.name} baseSize={15} minSize={11} />
            <p className="text-xs text-ink-muted">Local · this device</p>
          </div>
          <ThemeToggleButton />
        </div>
        <nav className="flex flex-1 flex-col gap-1 px-3">
          {navItems.map((entry) => navButton(entry))}
          <div className="my-2 border-t border-border-subtle" />
          <button
            onClick={() => navigate("/login")}
            className="spatial-tab-item flex min-h-11 items-center gap-2 rounded-xl px-3 text-[15px] text-ink-secondary outline-none hover:text-ink-primary focus-visible:ring-2 focus-visible:ring-brand-200"
          >
            Sign in to sync
          </button>
        </nav>
        <div className="px-3 pb-4">
          <button
            onClick={openShop}
            className="spatial-tab-item flex min-h-11 w-full items-center gap-2 rounded-xl px-3 text-[15px] text-ink-secondary outline-none hover:text-ink-primary focus-visible:ring-2 focus-visible:ring-brand-200"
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

      <main className="mx-auto w-full max-w-2xl px-4 pb-nav pt-3 md:ml-64 md:max-w-5xl md:px-8 md:pb-10">
        {tab === "today" ? (
          <LocalTodayPage
            onOpenOrders={() => go("orders")}
            onOpenCustomers={() => go("customers")}
            onOpenItems={() => go("items")}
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

      <footer className="mx-auto w-full max-w-2xl px-4 pb-24 pt-4 text-center text-[13px] text-ink-muted md:ml-64 md:max-w-5xl md:px-8 md:pb-8">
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

      <BottomTabBar>
          {navButton(navItems[0], true)}
          {navButton(navItems[2], true)}
          <div className="relative flex flex-1 flex-col items-center justify-end pb-1.5">
            <button
              aria-label="Orders"
              onClick={() => go("orders")}
              data-active={tab === "orders" || undefined}
              className="spatial-orb absolute -top-3.5 grid h-14 w-14 place-items-center rounded-full ring-4 ring-surface outline-none focus-visible:ring-2 focus-visible:ring-brand-200"
            >
              <ListOrdered className="h-6 w-6" strokeWidth={1.75} />
              {badge.orders ? (
                <span className="spatial-badge absolute -right-1 -top-1 grid h-5 min-w-5 place-items-center rounded-full bg-attention-700 px-1 text-ink-inverse ring-2 ring-surface">
                  {badge.orders}
                </span>
              ) : null}
            </button>
            <span className="text-[11px] font-medium text-ink-secondary">Orders</span>
          </div>
          {navButton(navItems[3], true)}
          <button
            type="button"
            aria-label="Menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen(true)}
            className={cn(
              "relative flex min-h-11 flex-1 flex-col items-center justify-center gap-0.5 rounded-full py-1 text-[13px] font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-brand-200",
              menuOpen
                ? "spatial-inset text-brand-700"
                : "spatial-tab-item text-ink-secondary hover:text-ink-primary",
            )}
          >
            <Menu className="h-5 w-5" strokeWidth={1.75} />
            <span>Menu</span>
          </button>
      </BottomTabBar>

      {/* Sidebar behind the top-left logo (mobile). Desktop sees the rail. */}
      <AdaptiveSheet
        side="left"
        open={menuOpen}
        onOpenChange={setMenuOpen}
        title="Menu"
        description={shop.name}
      >
        <div className="space-y-4">
          <div className="divide-y divide-border-subtle overflow-hidden spatial-card rounded-2xl shadow-e3">
            <button
              className="spatial-row flex min-h-11 w-full items-center gap-2.5 px-3 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-brand-200 focus-visible:ring-inset"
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
                  Name, phone and address options
                </span>
              </span>
              <ChevronRight className="h-4 w-4 shrink-0 text-ink-muted" />
            </button>
            <button
              className="spatial-row flex min-h-11 w-full items-center gap-2.5 px-3 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-brand-200 focus-visible:ring-inset"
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

          <div className="spatial-card rounded-2xl px-4 py-4">
            <ThemeSegmented />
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
            placeholder="Enter shop name"
            value={shopForm.name}
            onChange={(event) =>
              setShopForm((current) => ({ ...current, name: event.target.value }))
            }
          />
          <PhoneInput
            label="Phone number"
            value={shopForm.whatsapp}
            onChange={(event) =>
              setShopForm((current) => ({ ...current, whatsapp: event.target.value }))
            }
          />
          <div className="spatial-card rounded-xl px-3">
            <SwitchRow
              label="Save customer addresses"
              hint="Off hides address fields for customers"
              checked={shopForm.customerAddress}
              onChange={(checked) =>
                setShopForm((current) => ({ ...current, customerAddress: checked }))
              }
            />
          </div>
          <div className="spatial-inset rounded-xl p-3 text-[13px] text-ink-secondary">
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
