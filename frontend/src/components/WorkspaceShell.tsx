import {
  CalendarClock,
  ChevronDown,
  CloudUpload,
  Home,
  ListOrdered,
  MailWarning,
  Package,
  Share2,
  ShieldCheck,
  Users,
  Wallet,
  CheckSquare,
  Settings,
  WifiOff,
} from "lucide-react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link, Navigate, NavLink, Outlet, useLocation } from "react-router-dom";

import { useAuth } from "../auth/AuthProvider";
import { api } from "../api/client";
import { ImportLocalData, useLocalImportSummary } from "../local/ImportLocalData";
import { QuickSettingsSheet } from "./QuickSettingsSheet";
import { LocalWorkspace } from "../local/LocalWorkspace";
import {
  useShopCapabilities,
  useShopSetupSummary,
  useStoreStatus,
  useToday,
} from "../features/workspace/hooks";
import { WorkspaceShareHub } from "./WorkspaceShareHub";
import { useAppBadge } from "../lib/useAppBadge";
import { cn, initials } from "../lib/utils";
import { outboxAll } from "../offline/db";
import { Button } from "./ui/Button";
import { PageSpinner } from "./ui/PageSpinner";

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
  { to: "/app/schedule", label: "Schedule", icon: CalendarClock },
  { to: "/app/customers", label: "Customers", icon: Users },
  { to: "/app/items", label: "Items", icon: Package },
  { to: "/app/money", label: "Money", icon: Wallet },
] as const;

const secondaryNav = [{ to: "/app/tasks", label: "Tasks", icon: CheckSquare }] as const;

// The backend injects <meta name="mystore-admin-host"> from ADMIN_HOST, so
// the founder-console link is right in every deployment without a rebuild.
// Locally the meta tag is absent and the console is simply /admin.
const ADMIN_CONSOLE_URL = (() => {
  const host = document
    .querySelector('meta[name="mystore-admin-host"]')
    ?.getAttribute("content");
  if (!host || host === window.location.hostname) return "/admin";
  return `${window.location.protocol}//${host}/admin`;
})();

function navItem(
  {
    to,
    label,
    shortLabel,
    icon: Icon,
    end,
  }: { to: string; label: string; shortLabel?: string; icon: typeof Home; end?: boolean },
  compact = false,
) {
  return (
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
      <span>{compact ? (shortLabel ?? label) : label}</span>
    </NavLink>
  );
}

/** Primary nav with capability gating (Schedule only when bookings are on). */
function PrimaryNav({ merchantId, compact = false }: { merchantId: string; compact?: boolean }) {
  const { slots } = useShopCapabilities(merchantId);
  return (
    <>
      {primaryNav
        .filter((entry) => entry.to !== "/app/schedule" || slots)
        .map((entry) => navItem(entry, compact))}
    </>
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
  if (loading) return <PageSpinner />;
  if (!user) return <LocalWorkspace />;
  return <ServerWorkspaceShell title={title} />;
}

function ServerWorkspaceShell({ title }: { title?: string }) {
  const { membership, merchantId, user } = useAuth();
  const location = useLocation();
  const online = useOnline();
  const queued = useOutboxCount();
  const [menuOpen, setMenuOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [localSummary, refreshLocalSummary] = useLocalImportSummary();
  const shopUrl = membership ? `${window.location.origin}/${membership.slug}` : "";
  const localAdminConsole = ADMIN_CONSOLE_URL.startsWith("/");
  const shopTitle = title ?? membership?.display_name ?? "My Store";
  const shopTitleFontSize = Math.max(
    12,
    16 - Math.max(0, Array.from(shopTitle).length - 20) * 0.25,
  );

  useEffect(() => {
    if (!new URLSearchParams(window.location.search).has("section")) window.scrollTo(0, 0);
  }, [location.pathname]);

  if (!merchantId) return <Navigate to="/onboarding" replace />;

  return (
    <QueryClientProvider client={queryClient}>
    <AppBadge merchantId={merchantId} queued={queued} />
    <div className="min-h-dvh bg-canvas">
      {/* Mobile top bar */}
      <header className="sticky top-0 z-30 safe-top md:hidden">
        <div className="flex h-14 items-center justify-between border-b border-border-subtle bg-surface px-4">
          <button
            aria-label="Settings menu"
            aria-expanded={menuOpen}
            className="flex min-h-11 min-w-11 items-center gap-1.5 text-left"
            onClick={() => setMenuOpen((open) => !open)}
          >
            <span className="grid h-8 w-8 place-items-center rounded-full bg-brand-50 text-xs font-semibold text-brand-700">
              {initials(membership?.display_name ?? "My Store")}
            </span>
            <span
              className="line-clamp-2 min-w-0 max-w-[9.5rem] break-words leading-tight font-semibold"
              style={{ fontSize: `${shopTitleFontSize}px` }}
            >
              {shopTitle}
            </span>
            <ChevronDown className="h-4 w-4 text-ink-muted" />
          </button>
          <div className="flex items-center gap-1">
            <ShopStatusLight merchantId={merchantId} />
            <button
              aria-label="Share my shop page"
              title="Share my shop page"
              className="grid h-11 w-11 place-items-center rounded-full text-ink-secondary hover:bg-surface-subtle"
              onClick={() => setShareOpen(true)}
            >
              <Share2 className="h-5 w-5" strokeWidth={1.75} />
            </button>
            <button
              aria-label="Settings menu"
              aria-expanded={menuOpen}
              title="Settings"
              className="grid h-11 w-11 place-items-center rounded-full text-ink-secondary hover:bg-surface-subtle"
              onClick={() => setMenuOpen((open) => !open)}
            >
              <Settings className="h-5 w-5" strokeWidth={1.75} />
            </button>
            {user?.is_platform_admin ? (
              localAdminConsole ? (
                <Link
                  aria-label="Founder console"
                  title="Founder console"
                  to={ADMIN_CONSOLE_URL}
                  className="grid h-11 w-11 place-items-center rounded-full text-ink-secondary hover:bg-surface-subtle"
                >
                  <ShieldCheck className="h-5 w-5" strokeWidth={1.75} />
                </Link>
              ) : (
                <a
                  aria-label="Founder console"
                  title="Founder console"
                  href={ADMIN_CONSOLE_URL}
                  className="grid h-11 w-11 place-items-center rounded-full text-ink-secondary hover:bg-surface-subtle"
                >
                  <ShieldCheck className="h-5 w-5" strokeWidth={1.75} />
                </a>
              )
            ) : null}
          </div>
        </div>
        {(!online || queued > 0) && (
          <div
            aria-live="polite"
            className="flex items-center gap-2 bg-attention-50 px-4 py-1.5 text-xs text-attention-700"
          >
            {online ? (
              <CloudUpload className="h-3.5 w-3.5" />
            ) : (
              <WifiOff className="h-3.5 w-3.5" />
            )}
            {!online ? "You're offline" : "Back online"}
            {queued > 0
              ? ` · ${queued} ${queued === 1 ? "entry" : "entries"} waiting to sync`
              : ""}
          </div>
        )}
      </header>

      {/* Desktop rail */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 flex-col border-r border-border-subtle bg-surface md:flex">
        <button
          aria-label="Settings menu"
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen((open) => !open)}
          className="flex items-center gap-2 px-4 py-5 text-left hover:bg-surface-subtle"
        >
          <span className="grid h-9 w-9 place-items-center rounded-full bg-brand-50 text-sm font-semibold text-brand-700">
            {initials(membership?.display_name ?? "My Store")}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[15px] font-semibold">
              {membership?.display_name ?? "My Store"}
            </p>
            <p className="truncate text-xs capitalize text-ink-muted">
              {membership?.role ?? ""}
            </p>
          </div>
          <ChevronDown className={cn("h-4 w-4 text-ink-muted transition-transform", menuOpen && "rotate-180")} />
        </button>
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
          <PrimaryNav merchantId={merchantId} />
          <div className="my-2 border-t border-border-subtle" />
          {secondaryNav.map((entry) => navItem(entry))}
        </nav>
        <div className="px-3 pb-4">
          {user?.is_platform_admin ? (
            localAdminConsole ? (
              <Link
                to={ADMIN_CONSOLE_URL}
                className="flex min-h-11 items-center gap-2 rounded-xl px-3 text-[15px] font-medium text-ink-secondary transition-colors hover:bg-surface-subtle hover:text-ink-primary"
              >
                <ShieldCheck className="h-[18px] w-[18px]" strokeWidth={1.75} />
                Founder console
              </Link>
            ) : (
              <a
                href={ADMIN_CONSOLE_URL}
                className="flex min-h-11 items-center gap-2 rounded-xl px-3 text-[15px] font-medium text-ink-secondary transition-colors hover:bg-surface-subtle hover:text-ink-primary"
              >
                <ShieldCheck className="h-[18px] w-[18px]" strokeWidth={1.75} />
                Founder console
              </a>
            )
          ) : null}
          <button
            type="button"
            aria-label="Settings menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((open) => !open)}
            className={cn(
              "flex min-h-11 w-full items-center gap-2 rounded-xl px-3 text-[15px] font-medium transition-colors",
              menuOpen || location.pathname === "/app/settings"
                ? "bg-brand-50 text-brand-700"
                : "text-ink-secondary hover:bg-surface-subtle hover:text-ink-primary",
            )}
          >
            <Settings className="h-[18px] w-[18px]" strokeWidth={1.75} />
            Settings
          </button>
        </div>
      </aside>

      <main className="mx-auto w-full max-w-2xl px-4 pb-nav pt-3 md:ml-60 md:max-w-5xl md:px-8 md:pb-10">
        {user && !user.email_verified ? <EmailVerificationBanner /> : null}
        {user ? <UpiChangeBanner merchantId={merchantId} /> : null}
        <Outlet context={{ merchantId, openShare: () => setShareOpen(true) }} />
      </main>

      {/* Mobile bottom nav */}
      <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-border-subtle bg-surface pb-[env(safe-area-inset-bottom)] md:hidden">
        <div className="flex h-16 items-stretch justify-around px-2">
          <PrimaryNav merchantId={merchantId} compact />
        </div>
      </nav>

      <QuickSettingsSheet
        open={menuOpen}
        onOpenChange={setMenuOpen}
        adminConsoleUrl={ADMIN_CONSOLE_URL}
        statusControls={<StoreStatusControls merchantId={merchantId} />}
        hasLocalData={localSummary !== null}
        onShare={() => window.setTimeout(() => setShareOpen(true), 0)}
        onImportLocal={() => window.setTimeout(() => setImportOpen(true), 0)}
      />
      <WorkspaceShareHub
        open={shareOpen}
        onOpenChange={setShareOpen}
        merchantId={merchantId}
        shopName={membership?.display_name ?? "My shop"}
        shopSlug={membership?.slug ?? ""}
        shopUrl={shopUrl}
      />
      <ImportLocalData
        merchantId={merchantId}
        open={importOpen}
        onOpenChange={setImportOpen}
        summary={localSummary}
        onImported={refreshLocalSummary}
      />

    </div>
    </QueryClientProvider>
  );
}

/**
 * Soft verification nudge: the workspace stays usable, but checkout and team
 * invites return EMAIL_NOT_VERIFIED until the link is confirmed.
 */
function EmailVerificationBanner() {
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const resend = async () => {
    setBusy(true);
    try {
      await api.POST("/api/v1/auth/email/verify/resend");
      setSent(true);
    } catch {
      /* keep the banner; the user can retry */
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mb-3 flex items-start gap-2 rounded-xl border border-attention-200 bg-attention-50 px-3 py-2 text-[13px] text-attention-700">
      <MailWarning className="mt-0.5 h-4 w-4 shrink-0" />
      <div className="flex-1">
        Verify your email to take payments or invite team members.
        <button
          type="button"
          onClick={() => void resend()}
          disabled={busy || sent}
          className="ml-1 font-medium underline disabled:opacity-60"
        >
          {sent ? "Link sent" : busy ? "Sending…" : "Resend link"}
        </button>
      </div>
    </div>
  );
}

/**
 * Payout-UPI guardrails banner: visible during the 24-hour cooling-off of a
 * staged change and for 7 days after any activation, so a hijacked session
 * cannot quietly move customer money. The workspace stays fully usable.
 */
function UpiChangeBanner({ merchantId }: { merchantId: string }) {
  const { data } = useShopSetupSummary(merchantId, Boolean(merchantId));
  const finance = data?.finance;
  const [busy, setBusy] = useState(false);
  if (!finance) return null;

  const pendingAt = finance.upi_pending_activates_at
    ? new Date(finance.upi_pending_activates_at)
    : null;
  const changedAt = finance.upi_changed_at ? new Date(finance.upi_changed_at) : null;
  const recentlyChanged =
    changedAt && Date.now() - changedAt.getTime() < 7 * 24 * 3600_000;

  if (!pendingAt && !recentlyChanged && !finance.upi_qr_paused) return null;

  const cancel = async () => {
    setBusy(true);
    try {
      await api.POST("/api/v1/m/{merchant_id}/finance/upi/cancel-pending", {
        params: { path: { merchant_id: merchantId } },
      });
    } catch {
      /* the settings page shows the outcome */
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mb-3 rounded-xl border border-attention-200 bg-attention-50 px-3 py-2 text-[13px] text-attention-700">
      {finance.upi_qr_paused ? (
        <p>
          UPI QR is paused by a safety check.{" "}
          <Link to="/app/settings?section=payments-gst" className="font-medium underline">
            Review in Payments settings
          </Link>
          .
        </p>
      ) : pendingAt ? (
        <p>
          UPI change pending: <strong>{finance.upi_pending_masked}</strong>{" "}
          activates {pendingAt.toLocaleString()}. Payments still go to{" "}
          <strong>{finance.upi_id}</strong>.{" "}
          <button
            type="button"
            onClick={() => void cancel()}
            disabled={busy}
            className="font-medium underline disabled:opacity-60"
          >
            {busy ? "Cancelling…" : "Cancel & lock this change"}
          </button>
        </p>
      ) : (
        <p>
          Payments are going to <strong>{finance.upi_id}</strong> — changed{" "}
          {changedAt?.toLocaleDateString()}. Not you?{" "}
          <Link to="/app/settings?section=payments-gst" className="font-medium underline">
            Lock your UPI in Settings
          </Link>
          .
        </p>
      )}
    </div>
  );
}

/**
 * App-icon badge for pending work. Lives inside the QueryClientProvider so it
 * can reuse the dashboard's `today` query.
 */
function AppBadge({ merchantId, queued }: { merchantId: string; queued: number }) {
  const { data: today } = useToday(merchantId);
  const pending =
    (today?.counts.pending_orders ?? 0) + (today?.counts.unverified_claims ?? 0);
  useAppBadge(pending + queued);
  return null;
}

/**
 * Shop visibility and order availability controls for quick settings.
 */
function StoreStatusControls({ merchantId }: { merchantId: string }) {
  const { membership } = useAuth();
  const {
    shopLive,
    acceptingOrders,
    toggleShopLive,
    toggleAcceptingOrders,
    busy,
  } = useStoreStatus(merchantId);
  const canToggle = membership?.role === "owner" || membership?.role === "manager";
  if (!canToggle) return null;

  return (
    <div className="space-y-3 p-3">
      <p className="text-[13px] font-semibold text-ink-primary">Shop status</p>
      <div className="space-y-2">
        <StoreStatusSwitch
          label="Shop is open"
          hint="Customers can open your shop page."
          checked={shopLive}
          disabled={busy}
          onChange={() => void toggleShopLive()}
        />
        <StoreStatusSwitch
          label="Accepting orders"
          hint={
            shopLive
              ? "Customers can send order requests."
              : "Make the shop open first."
          }
          checked={acceptingOrders}
          disabled={busy || !shopLive}
          onChange={() => void toggleAcceptingOrders()}
        />
      </div>
    </div>
  );
}

function StoreStatusSwitch({
  label,
  hint,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  hint: string;
  checked: boolean;
  disabled: boolean;
  onChange: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={onChange}
      className="flex min-h-11 w-full items-center justify-between gap-3 text-left disabled:opacity-60"
    >
      <span>
        <span className="block text-[13px] text-ink-primary">{label}</span>
        <span className="block text-[12px] text-ink-muted">{hint}</span>
      </span>
      <span
        className={cn(
          "relative h-5 w-9 shrink-0 rounded-full transition-colors",
          checked ? "bg-positive-700" : "bg-border-strong",
        )}
      >
        <span
          className={cn(
            "absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-white transition-transform",
            checked && "translate-x-4",
          )}
        />
      </span>
    </button>
  );
}

function ShopStatusLight({ merchantId }: { merchantId: string }) {
  const { shopLive, acceptingOrders } = useStoreStatus(merchantId);
  const closed = !shopLive;
  const color = closed
    ? "bg-danger-700 ring-danger-200"
    : acceptingOrders
      ? "bg-positive-700 ring-positive-200"
      : "bg-attention-600 ring-attention-200";
  const label = closed
    ? "Shop closed"
    : acceptingOrders
      ? "Shop open and taking orders"
      : "Shop open but not taking orders";

  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className="grid h-11 w-7 shrink-0 place-items-center"
    >
      <span aria-hidden="true" className={cn("h-3 w-3 rounded-full ring-2 ring-offset-2 ring-offset-surface", color)} />
    </span>
  );
}
