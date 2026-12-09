import {
  Home,
  ListOrdered,
  Package,
  Share2,
  Users,
  Wallet,
  CheckSquare,
  Settings,
  WifiOff,
  ChevronDown,
} from "lucide-react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Navigate, NavLink, Outlet, useNavigate } from "react-router-dom";

import { useAuth } from "../auth/AuthProvider";
import { ImportLocalData } from "../local/ImportLocalData";
import { LocalWorkspace } from "../local/LocalWorkspace";
import { waShareLink } from "../lib/customerLinks";
import { cn, initials } from "../lib/utils";
import { outboxAll } from "../offline/db";
import { AdaptiveSheet } from "./ui/AdaptiveSheet";
import { Button } from "./ui/Button";

// Query is only needed inside the workspace; keeping it here lets the public
// storefront and Digital Parchi bundles stay under the 90 KB budget.
const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 30_000, retry: 1, refetchOnWindowFocus: true },
  },
});

const primaryNav = [
  { to: "/app", label: "Home", icon: Home, end: true },
  { to: "/app/orders", label: "Orders", icon: ListOrdered },
  { to: "/app/customers", label: "Customers", icon: Users },
  { to: "/app/items", label: "Items", icon: Package },
] as const;

const secondaryNav = [
  { to: "/app/money", label: "Money", icon: Wallet },
  { to: "/app/tasks", label: "Tasks", icon: CheckSquare },
] as const;

function FullPageSpinner() {
  return (
    <div className="grid min-h-dvh place-items-center bg-canvas">
      <div className="h-8 w-8 animate-spin rounded-full border-2 border-border-strong border-t-brand-600" />
    </div>
  );
}

function useOnline(): boolean {
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    return () => {
      window.removeEventListener("online", up);
      window.removeEventListener("offline", down);
    };
  }, []);
  return online;
}

function useOutboxCount(): number {
  const [count, setCount] = useState(0);
  useEffect(() => {
    let alive = true;
    const tick = async () => {
      try {
        const entries = await outboxAll();
        if (alive) setCount(entries.length);
      } catch {
        /* IndexedDB unavailable (private mode): ignore */
      }
    };
    void tick();
    const timer = window.setInterval(tick, 5000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, []);
  return count;
}

/**
 * One entry component for both worlds: guests get the browser-only counter
 * (no login wall), signed-in merchants get the server-backed workspace.
 */
export function WorkspaceShell({ title }: { title?: string }) {
  const { user, loading } = useAuth();
  if (loading) return <FullPageSpinner />;
  if (!user) return <LocalWorkspace />;
  return <ServerWorkspaceShell title={title} />;
}

function ServerWorkspaceShell({ title }: { title?: string }) {
  const { membership, merchantId } = useAuth();
  const navigate = useNavigate();
  const online = useOnline();
  const queued = useOutboxCount();
  const [shareOpen, setShareOpen] = useState(false);
  const shopUrl = membership ? `${window.location.origin}/${membership.slug}` : "";

  if (!merchantId) return <Navigate to="/onboarding" replace />;

  const navItem = (
    { to, label, icon: Icon, end }: { to: string; label: string; icon: typeof Home; end?: boolean },
    compact = false,
  ) => (
    <NavLink
      key={to}
      to={to}
      end={end}
      className={({ isActive }) =>
        cn(
          "flex min-h-11 items-center gap-2 rounded-xl text-[13px] font-medium transition-colors",
          compact
            ? "flex-1 flex-col justify-center gap-0.5 rounded-lg py-1"
            : "px-3 text-[15px]",
          isActive
            ? "bg-brand-50 text-brand-700"
            : "text-ink-secondary hover:bg-surface-subtle hover:text-ink-primary",
        )
      }
    >
      <Icon className={compact ? "h-5 w-5" : "h-[18px] w-[18px]"} strokeWidth={1.75} />
      <span>{label}</span>
    </NavLink>
  );

  return (
    <QueryClientProvider client={queryClient}>
    <div className="min-h-dvh bg-canvas">
      {/* Mobile top bar */}
      <header className="sticky top-0 z-30 safe-top md:hidden">
        <div className="flex h-14 items-center justify-between border-b border-border-subtle bg-surface px-4">
          <button
            className="flex min-h-11 min-w-11 items-center gap-1.5 text-left"
            onClick={() => navigate("/app/settings")}
          >
            <span className="grid h-8 w-8 place-items-center rounded-full bg-brand-50 text-xs font-semibold text-brand-700">
              {initials(membership?.display_name ?? "My Store")}
            </span>
            <span className="max-w-[9.5rem] truncate text-base font-semibold">
              {title ?? membership?.display_name ?? "My Store"}
            </span>
            <ChevronDown className="h-4 w-4 text-ink-muted" />
          </button>
          <div className="flex items-center gap-1">
            <Button
              variant="secondary"
              className="h-9 min-h-9 gap-1.5 rounded-full px-3 text-[13px]"
              leading={<Share2 className="h-4 w-4" />}
              onClick={() => setShareOpen(true)}
            >
              Share
            </Button>
            <button
              aria-label="Settings"
              className="grid h-11 w-11 place-items-center rounded-full text-ink-secondary hover:bg-surface-subtle"
              onClick={() => navigate("/app/settings")}
            >
              <Settings className="h-5 w-5" strokeWidth={1.75} />
            </button>
          </div>
        </div>
        {(!online || queued > 0) && (
          <div className="flex items-center gap-2 bg-attention-50 px-4 py-1.5 text-xs text-attention-700">
            <WifiOff className="h-3.5 w-3.5" />
            {!online ? "Offline" : "Online"}
            {queued > 0 ? ` • ${queued} ${queued === 1 ? "entry" : "entries"} waiting to sync` : ""}
          </div>
        )}
      </header>

      {/* Desktop rail */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 flex-col border-r border-border-subtle bg-surface md:flex">
        <div className="flex items-center gap-2 px-4 py-5">
          <span className="grid h-9 w-9 place-items-center rounded-full bg-brand-50 text-sm font-semibold text-brand-700">
            {initials(membership?.display_name ?? "My Store")}
          </span>
          <div className="min-w-0">
            <p className="truncate text-[15px] font-semibold">
              {membership?.display_name ?? "My Store"}
            </p>
            <p className="truncate text-xs capitalize text-ink-muted">
              {membership?.role ?? ""}
            </p>
          </div>
        </div>
        <div className="px-3 pb-3">
          <Button
            variant="secondary"
            className="w-full justify-start"
            leading={<Share2 className="h-4 w-4" />}
            onClick={() => setShareOpen(true)}
          >
            Share My Page
          </Button>
        </div>
        <nav className="flex flex-1 flex-col gap-1 px-3">
          {primaryNav.map((entry) => navItem(entry))}
          <div className="my-2 border-t border-border-subtle" />
          {secondaryNav.map((entry) => navItem(entry))}
        </nav>
        <div className="px-3 pb-4">
          {navItem({ to: "/app/settings", label: "Settings", icon: Settings })}
        </div>
      </aside>

      <main className="mx-auto w-full max-w-2xl px-4 pb-nav pt-3 md:ml-60 md:max-w-5xl md:px-8 md:pb-10">
        <Outlet context={{ merchantId }} />
      </main>

      {/* Mobile bottom nav */}
      <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-border-subtle bg-surface pb-[env(safe-area-inset-bottom)] md:hidden">
        <div className="flex h-16 items-stretch justify-around px-2">
          {primaryNav.map((entry) => navItem(entry, true))}
        </div>
      </nav>

      <ImportLocalData merchantId={merchantId} />

      <AdaptiveSheet
        open={shareOpen}
        onOpenChange={setShareOpen}
        title="Share your shop page"
        description="Customers can browse and send order requests without logging in."
        footer={
          <a
            href={waShareLink(`Order from ${membership?.display_name ?? "my shop"}: ${shopUrl}`)}
            target="_blank"
            rel="noreferrer"
            className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-whatsapp-600 font-medium text-white"
          >
            Share on WhatsApp
          </a>
        }
      >
        <div className="space-y-3">
          <p className="rounded-xl bg-surface-subtle p-3 text-[15px] break-all text-ink-secondary">
            {shopUrl}
          </p>
          <Button
            variant="secondary"
            className="w-full"
            onClick={() => void navigator.clipboard?.writeText(shopUrl)}
          >
            Copy link
          </Button>
          <a
            href={shopUrl}
            target="_blank"
            rel="noreferrer"
            className="block text-center text-[13px] text-brand-600 underline"
          >
            Open my page
          </a>
        </div>
      </AdaptiveSheet>
    </div>
    </QueryClientProvider>
  );
}
