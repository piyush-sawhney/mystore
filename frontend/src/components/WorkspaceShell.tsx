import {
  CalendarClock,
  Check,
  ChevronDown,
  CloudUpload,
  Copy,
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
import { Navigate, NavLink, Outlet, useNavigate } from "react-router-dom";

import { useAuth } from "../auth/AuthProvider";
import { api } from "../api/client";
import { ImportLocalData } from "../local/ImportLocalData";
import { LocalWorkspace } from "../local/LocalWorkspace";
import { useShopCapabilities, useStoreStatus, useToday } from "../features/workspace/hooks";
import { waShareLink } from "../lib/customerLinks";
import { buildCustomerMessage } from "../lib/templates";
import { useAppBadge } from "../lib/useAppBadge";
import { useCopy } from "../lib/useCopy";
import { cn, initials } from "../lib/utils";
import { outboxAll } from "../offline/db";
import { AdaptiveSheet } from "./ui/AdaptiveSheet";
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
  const navigate = useNavigate();
  const online = useOnline();
  const queued = useOutboxCount();
  const { copied, copy } = useCopy();
  const { copied: bioCopied, copy: copyBio } = useCopy();
  const [shareOpen, setShareOpen] = useState(false);
  const shopUrl = membership ? `${window.location.origin}/${membership.slug}` : "";

  if (!merchantId) return <Navigate to="/onboarding" replace />;

  return (
    <QueryClientProvider client={queryClient}>
    <AppBadge merchantId={merchantId} queued={queued} />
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
            <StoreStatusToggle merchantId={merchantId} variant="pill" />
            <button
              aria-label="Share my shop page"
              title="Share my shop page"
              className="grid h-11 w-11 place-items-center rounded-full text-ink-secondary hover:bg-surface-subtle"
              onClick={() => setShareOpen(true)}
            >
              <Share2 className="h-5 w-5" strokeWidth={1.75} />
            </button>
            <button
              aria-label="Settings"
              title="Settings"
              className="grid h-11 w-11 place-items-center rounded-full text-ink-secondary hover:bg-surface-subtle"
              onClick={() => navigate("/app/settings")}
            >
              <Settings className="h-5 w-5" strokeWidth={1.75} />
            </button>
            {user?.is_platform_admin ? (
              <a
                aria-label="Founder console"
                title="Founder console"
                href={ADMIN_CONSOLE_URL}
                className="grid h-11 w-11 place-items-center rounded-full text-ink-secondary hover:bg-surface-subtle"
              >
                <ShieldCheck className="h-5 w-5" strokeWidth={1.75} />
              </a>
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
        <div className="px-3 pb-2">
          <StoreStatusToggle merchantId={merchantId} variant="switch" />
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
          <PrimaryNav merchantId={merchantId} />
          <div className="my-2 border-t border-border-subtle" />
          {secondaryNav.map((entry) => navItem(entry))}
        </nav>
        <div className="px-3 pb-4">
          {user?.is_platform_admin ? (
            <a
              href={ADMIN_CONSOLE_URL}
              className="flex min-h-11 items-center gap-2 rounded-xl px-3 text-[15px] font-medium text-ink-secondary transition-colors hover:bg-surface-subtle hover:text-ink-primary"
            >
              <ShieldCheck className="h-[18px] w-[18px]" strokeWidth={1.75} />
              Founder console
            </a>
          ) : null}
          {navItem({ to: "/app/settings", label: "Settings", icon: Settings })}
        </div>
      </aside>

      <main className="mx-auto w-full max-w-2xl px-4 pb-nav pt-3 md:ml-60 md:max-w-5xl md:px-8 md:pb-10">
        {user && !user.email_verified ? <EmailVerificationBanner /> : null}
        <Outlet context={{ merchantId }} />
      </main>

      {/* Mobile bottom nav */}
      <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-border-subtle bg-surface pb-[env(safe-area-inset-bottom)] md:hidden">
        <div className="flex h-16 items-stretch justify-around px-2">
          <PrimaryNav merchantId={merchantId} compact />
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
            href={waShareLink(
              buildCustomerMessage("storefront_share", "en", {
                shop_name: membership?.display_name ?? "my shop",
                store_url: shopUrl,
              }),
            )}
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
            leading={copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
            onClick={() => void copy(shopUrl)}
          >
            {copied ? "Copied!" : "Copy link"}
          </Button>
          <p className="rounded-xl bg-surface-subtle p-3 text-[13px] break-all text-ink-secondary">
            Order / Book directly: {shopUrl}
          </p>
          <Button
            variant="secondary"
            className="w-full"
            leading={bioCopied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
            onClick={() => void copyBio(`Order / Book directly: ${shopUrl}`)}
          >
            {bioCopied ? "Copied!" : "Copy bio link"}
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
 * Open/closed switch for the day. Rendered inside the QueryClientProvider
 * because it reads and patches the settings query.
 */
function StoreStatusToggle({
  merchantId,
  variant,
}: {
  merchantId: string;
  variant: "pill" | "switch";
}) {
  const { membership } = useAuth();
  const { accepting, toggle, busy } = useStoreStatus(merchantId);
  const canToggle = membership?.role === "owner" || membership?.role === "manager";
  if (!canToggle) return null;

  const label = accepting
    ? "Shop is open for orders. Tap to close."
    : "Shop is closed. Tap to open.";

  if (variant === "pill") {
    return (
      <button
        role="switch"
        aria-checked={accepting}
        aria-label={label}
        disabled={busy}
        onClick={() => void toggle()}
        className={cn(
          "flex h-9 shrink-0 items-center gap-1.5 rounded-full border px-3 text-[13px] font-medium disabled:opacity-60",
          accepting
            ? "border-positive-200 bg-positive-50 text-positive-700"
            : "border-danger-200 bg-danger-50 text-danger-700",
        )}
      >
        <span
          className={cn(
            "h-1.5 w-1.5 rounded-full",
            accepting ? "bg-positive-700" : "bg-danger-700",
          )}
        />
        {accepting ? "Open" : "Closed"}
      </button>
    );
  }

  return (
    <button
      role="switch"
      aria-checked={accepting}
      aria-label={label}
      disabled={busy}
      onClick={() => void toggle()}
      className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-[13px] text-ink-secondary hover:bg-surface-subtle disabled:opacity-60"
    >
      <span className="flex items-center gap-2">
        <span
          className={cn(
            "h-1.5 w-1.5 rounded-full",
            accepting ? "bg-positive-700" : "bg-danger-700",
          )}
        />
        {accepting ? "Open for orders" : "Closed for orders"}
      </span>
      <span
        className={cn(
          "relative h-5 w-9 rounded-full transition-colors",
          accepting ? "bg-positive-700" : "bg-border-strong",
        )}
      >
        <span
          className={cn(
            "absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-white transition-transform",
            accepting && "translate-x-4",
          )}
        />
      </span>
    </button>
  );
}
