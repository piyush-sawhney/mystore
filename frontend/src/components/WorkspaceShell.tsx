import {
  CheckSquare,
  ChevronDown,
  CloudUpload,
  ListOrdered,
  MailWarning,
  Package,
  Pencil,
  Share2,
  ShieldCheck,
  Users,
  Wallet,
  WifiOff,
  type LucideIcon,
} from "lucide-react";
import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Link, Navigate, NavLink, Outlet, useLocation } from "react-router-dom";

import { useAuth } from "../auth/AuthProvider";
import { api, errorMessage } from "../api/client";
import { ImportLocalData, useLocalImportSummary } from "../local/ImportLocalData";
import { AdaptiveSheet } from "./ui/AdaptiveSheet";
import { Banner } from "./ui/Banner";
import { Button } from "./ui/Button";
import { TextInput } from "./ui/Field";
import { StatusLight, StatusLightPill } from "./ui/StatusLight";
import { BottomTabBar } from "./ui/BottomTabBar";
import { WorkspaceNavContent } from "./WorkspaceNavContent";
import { ShopLogo, ShopName } from "./ShopIdentity";
import { StoreStatusControls } from "./StoreStatusControls";
import { LocalWorkspace } from "../local/LocalWorkspace";
import {
  useShopSetupSummary,
  useStoreStatus,
  useToday,
} from "../features/workspace/hooks";
import { WorkspaceShareHub } from "./WorkspaceShareHub";
import { adminConsoleUrl } from "../lib/adminHost";
import { hasPermission } from "../lib/permissions";
import { useAppBadge } from "../lib/useAppBadge";
import { cn, formatDate, formatDateTime } from "../lib/utils";
import { outboxAll } from "../offline/db";
import { PageSpinner } from "./ui/PageSpinner";

// Query is only needed inside the workspace; keeping it here lets the public
// storefront and Digital Parchi bundles stay under the 90 KB budget.
const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 30_000, retry: 1, refetchOnWindowFocus: true },
  },
});

/** Mobile bottom-bar tabs around the raised centre Orders button:
 * Customers · Items · [Orders] · Money · Tasks. */
const tabNav = [
  { to: "/app/customers", label: "Customers", icon: Users },
  { to: "/app/items", label: "Items", icon: Package },
  { to: "/app/money", label: "Money", icon: Wallet },
  { to: "/app/tasks", label: "Tasks", icon: CheckSquare },
] as const;

// The backend injects <meta name="mystore-admin-host"> from ADMIN_HOST, so
// the founder-console link is right in every deployment without a rebuild.
// Locally the meta tag is absent and the console is simply /admin.
const ADMIN_CONSOLE_URL = adminConsoleUrl();

function navItem(
  {
    to,
    label,
    shortLabel,
    icon: Icon,
    end,
  }: { to: string; label: string; shortLabel?: string; icon: LucideIcon; end?: boolean },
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
            ? "spatial-inset text-brand-700 outline-none focus-visible:ring-2 focus-visible:ring-brand-200"
            : "spatial-tab-item text-ink-secondary hover:text-ink-primary outline-none focus-visible:ring-2 focus-visible:ring-brand-200",
        )
      }
    >
      <Icon className={compact ? "h-5 w-5" : "h-[18px] w-[18px]"} strokeWidth={1.75} />
      <span>{compact ? (shortLabel ?? label) : label}</span>
    </NavLink>
  );
}

/** Mobile bottom bar: Customers · Items · [Orders, raised centre] · Money · Tasks. */
function BottomNav({ merchantId }: { merchantId: string }) {
  const { data: today } = useToday(merchantId);
  const ordersBadge =
    (today?.counts.pending_orders ?? 0) + (today?.counts.unverified_claims ?? 0);
  return (
    <BottomTabBar>
        {tabNav.slice(0, 2).map((entry) => navItem(entry, true))}
        <div className="relative flex flex-1 flex-col items-center justify-end pb-1.5">
          <NavLink
            to="/app/orders"
            aria-label={ordersBadge ? `Orders, ${ordersBadge} needing attention` : "Orders"}
            className="spatial-orb absolute -top-6 grid h-14 w-14 place-items-center rounded-full ring-4 ring-canvas/80 outline-none focus-visible:ring-2 focus-visible:ring-brand-200"
          >
            <ListOrdered className="h-6 w-6" strokeWidth={1.75} />
            {ordersBadge ? (
              <span className="absolute -right-1 -top-1 grid h-5 min-w-5 place-items-center rounded-full bg-attention-700 px-1 text-[11px] font-semibold text-ink-inverse ring-2 ring-surface">
                {ordersBadge}
              </span>
            ) : null}
          </NavLink>
          <span className="text-[11px] font-medium text-ink-secondary">Orders</span>
        </div>
        {tabNav.slice(2).map((entry) => navItem(entry, true))}
    </BottomTabBar>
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
      if (document.visibilityState !== "visible") return;
      try {
        const entries = await outboxAll();
        if (alive) setCount(entries.length);
      } catch {
        /* IndexedDB unavailable (private mode): ignore */
      }
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") void tick();
    };
    void tick();
    const timer = window.setInterval(tick, 5000);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);
  return count;
}

function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() =>
    typeof window === "undefined" ? false : window.matchMedia(query).matches,
  );
  useEffect(() => {
    const media = window.matchMedia(query);
    const update = () => setMatches(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, [query]);
  return matches;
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
  const isDesktop = useMediaQuery("(min-width: 768px)");
  const topbarRef = useRef<HTMLDivElement | null>(null);
  const scrolledRef = useRef(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [localSummary, refreshLocalSummary] = useLocalImportSummary();
  const shopUrl = membership ? `${window.location.origin}/${membership.slug}` : "";
  const localAdminConsole = ADMIN_CONSOLE_URL.startsWith("/");
  const shopTitle = title ?? membership?.display_name ?? "My Store";

  useEffect(() => {
    if (!new URLSearchParams(window.location.search).has("section")) window.scrollTo(0, 0);
  }, [location.pathname]);

  useEffect(() => {
    if (isDesktop) return;
    let frame: number | null = null;
    const update = () => {
      frame = null;
      const next = window.scrollY > 4;
      if (next === scrolledRef.current) return;
      scrolledRef.current = next;
      topbarRef.current?.toggleAttribute("data-scrolled", next);
    };
    const onScroll = () => {
      if (frame === null) frame = requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      if (frame !== null) cancelAnimationFrame(frame);
    };
  }, [isDesktop]);

  if (!merchantId) return <Navigate to="/onboarding" replace />;

  return (
    <QueryClientProvider client={queryClient}>
    <AppBadge merchantId={merchantId} queued={queued} />
    <div className="min-h-dvh bg-canvas">
      {/* Mobile top bar */}
      <header className="sticky top-0 z-30 safe-top md:hidden">
        <div
          ref={topbarRef}
          className="spatial-topbar flex min-h-14 items-center justify-between gap-2 px-4 py-1"
        >
          <button
            aria-label="Open menu"
            aria-expanded={menuOpen}
            className="flex min-h-11 min-w-0 flex-1 items-center gap-1.5 text-left"
            onClick={() => setMenuOpen((open) => !open)}
          >
            <ShopLogo merchantId={merchantId} name={shopTitle} className="h-8 w-8" />
            <ShopName name={shopTitle} baseSize={16} minSize={11} className="flex-1" />
            <ChevronDown className="h-4 w-4 shrink-0 text-ink-muted" />
          </button>
          <div className="flex shrink-0 items-center gap-1">
            <ShopStatusLight merchantId={merchantId} withLabel />
            <button
              aria-label="Share my shop page"
              title="Share my shop page"
              className="spatial-icon-key grid h-11 w-11 place-items-center rounded-full text-ink-secondary outline-none focus-visible:ring-2 focus-visible:ring-brand-200"
              onClick={() => setShareOpen(true)}
            >
              <Share2 className="h-5 w-5" strokeWidth={1.75} />
            </button>
            {user?.is_platform_admin ? (
              localAdminConsole ? (
                <Link
                  aria-label="Founder console"
                  title="Founder console"
                  to={ADMIN_CONSOLE_URL}
                  className="spatial-icon-key grid h-11 w-11 place-items-center rounded-full text-ink-secondary outline-none focus-visible:ring-2 focus-visible:ring-brand-200"
                >
                  <ShieldCheck className="h-5 w-5" strokeWidth={1.75} />
                </Link>
              ) : (
                <a
                  aria-label="Founder console"
                  title="Founder console"
                  href={ADMIN_CONSOLE_URL}
                  className="spatial-icon-key grid h-11 w-11 place-items-center rounded-full text-ink-secondary outline-none focus-visible:ring-2 focus-visible:ring-brand-200"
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
            className="spatial-banner flex items-center gap-2 rounded-none border-x-0 bg-attention-50 px-4 py-1.5 text-xs text-attention-700"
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

      {/* Desktop rail: same nav content as the mobile drawer, mounted only at
          desktop widths so phones do not pay for its hooks and queries. */}
      {isDesktop ? (
      <aside className="spatial-sheet spatial-rail fixed inset-y-3 left-3 z-30 hidden w-60 flex-col rounded-[var(--radius-sheet)] md:flex">
        <div className="flex items-start gap-2 px-4 py-5">
          <ShopLogo
            merchantId={merchantId}
            name={membership?.display_name ?? "My Store"}
            className="h-9 w-9"
          />
          <div className="min-w-0 flex-1">
            <ShopName
              name={membership?.display_name ?? "My Store"}
              baseSize={15}
              minSize={11}
            />
            <div className="mt-0.5 flex items-center gap-1.5">
              <ShopStatusLight merchantId={merchantId} />
              <p className="truncate text-xs capitalize text-ink-muted">
                {membership?.role ?? ""}
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Share my shop page"
            title="Share my shop page"
            className="spatial-icon-key grid h-11 w-11 shrink-0 place-items-center rounded-full text-ink-secondary outline-none focus-visible:ring-2 focus-visible:ring-brand-200"
            onClick={() => setShareOpen(true)}
          >
            <Share2 className="h-5 w-5" strokeWidth={1.75} />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-4">
          <WorkspaceNavContent
            merchantId={merchantId}
            adminConsoleUrl={ADMIN_CONSOLE_URL}
            statusControls={<StoreStatusControls merchantId={merchantId} />}
            hasLocalData={localSummary !== null}
            onImportLocal={() => setImportOpen(true)}
            showPrimary
          />
        </div>
      </aside>
      ) : null}

      <main className="mx-auto w-full max-w-2xl px-4 pb-nav pt-3 md:ml-64 md:w-auto md:max-w-5xl md:px-8 md:pb-10">
        {user && !user.email_verified ? <EmailVerificationBanner /> : null}
        {user ? <UpiChangeBanner merchantId={merchantId} /> : null}
        <Outlet context={{ merchantId, openShare: () => setShareOpen(true) }} />
      </main>

      {/* Mobile bottom nav: Customers · Items · [Orders] · Money · Tasks */}
      <BottomNav merchantId={merchantId} />

      {/* Sidebar behind the top-left logo (mobile). Desktop sees the rail. */}
      <QuickSettingsSheet
        open={menuOpen}
        onOpenChange={setMenuOpen}
        merchantId={merchantId}
        hasLocalData={localSummary !== null}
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
 * Mobile Quick settings sheet. The shop logo, full shop name, name-edit
 * action and close cross share one header line; the same body is used in the
 * desktop rail.
 */
function QuickSettingsSheet({
  open,
  onOpenChange,
  merchantId,
  hasLocalData,
  onImportLocal,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  merchantId: string;
  hasLocalData: boolean;
  onImportLocal: () => void;
}) {
  const { membership, reload } = useAuth();
  const queryClient = useQueryClient();
  const displayName = membership?.display_name ?? "My Store";
  const canEditName = hasPermission(membership, "merchant.core.write");
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState(displayName);
  const [nameBusy, setNameBusy] = useState(false);
  const [nameError, setNameError] = useState("");

  useEffect(() => {
    if (!open) {
      setEditingName(false);
      setNameError("");
    }
  }, [open]);

  const startEditingName = () => {
    setNameDraft(displayName);
    setNameError("");
    setEditingName(true);
  };

  const saveName = async () => {
    const trimmed = nameDraft.trim();
    if (!trimmed) {
      setNameError("Enter a shop name.");
      return;
    }
    if (trimmed === displayName) {
      setEditingName(false);
      return;
    }
    setNameBusy(true);
    setNameError("");
    try {
      const { error } = await api.PATCH("/api/v1/m/{merchant_id}/settings", {
        params: { path: { merchant_id: merchantId } },
        body: { merchant: { display_name: trimmed } },
      });
      if (error) throw error;
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["settings", merchantId] }),
        reload(),
      ]);
      setEditingName(false);
    } catch (err) {
      setNameError(errorMessage(err));
    } finally {
      setNameBusy(false);
    }
  };

  return (
    <AdaptiveSheet
      side="left"
      open={open}
      onOpenChange={onOpenChange}
      title="Quick settings"
      headerClassName="items-center"
      headerContent={
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <ShopLogo merchantId={merchantId} name={displayName} className="h-9 w-9" />
          <ShopName
            name={displayName}
            baseSize={16}
            minSize={11}
            className="flex-1"
          />
          {canEditName ? (
            <button
              type="button"
              aria-label="Edit shop name"
              title="Edit shop name"
              onClick={startEditingName}
              className="spatial-icon-key grid h-11 w-11 shrink-0 place-items-center rounded-full text-ink-secondary outline-none focus-visible:ring-2 focus-visible:ring-brand-200"
            >
              <Pencil className="h-4 w-4" />
            </button>
          ) : null}
        </div>
      }
    >
      <div className="space-y-4">
        {editingName ? (
          <div className="spatial-card space-y-2 rounded-2xl p-3">
            <TextInput
              label="Shop name"
              autoFocus
              maxLength={120}
              value={nameDraft}
              onChange={(event) => setNameDraft(event.target.value)}
            />
            {nameError ? (
              <p role="alert" className="text-[12px] text-danger-700">
                {nameError}
              </p>
            ) : null}
            <div className="flex gap-2">
              <Button
                variant="secondary"
                className="flex-1"
                disabled={nameBusy}
                onClick={() => {
                  setEditingName(false);
                  setNameError("");
                }}
              >
                Cancel
              </Button>
              <Button
                className="flex-1"
                loading={nameBusy}
                onClick={() => void saveName()}
              >
                Save name
              </Button>
            </div>
          </div>
        ) : null}
        <WorkspaceNavContent
          merchantId={merchantId}
          adminConsoleUrl={ADMIN_CONSOLE_URL}
          statusControls={<StoreStatusControls merchantId={merchantId} />}
          hasLocalData={hasLocalData}
          onImportLocal={onImportLocal}
          onNavigate={() => {
            setEditingName(false);
            onOpenChange(false);
          }}
        />
      </div>
    </AdaptiveSheet>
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
    <Banner tone="attention" className="mb-3 flex items-start gap-2">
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
    </Banner>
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
    <Banner tone="attention" className="mb-3">
      {finance.upi_qr_paused ? (
        <p>
          UPI QR is paused by a safety check.{" "}
          <Link to="/app/settings?section=payments-gst" className="font-medium underline">
            Review in Payment setup
          </Link>
          .
        </p>
      ) : pendingAt ? (
        <p>
          UPI change pending: <strong>{finance.upi_pending_masked}</strong>{" "}
          activates {formatDateTime(pendingAt)}. Payments still go to{" "}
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
          {formatDate(changedAt)}. Not you?{" "}
          <Link to="/app/settings?section=payments-gst" className="font-medium underline">
            Lock your UPI in Settings
          </Link>
          .
        </p>
      )}
    </Banner>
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

function ShopStatusLight({
  merchantId,
  withLabel = false,
}: {
  merchantId: string;
  /** Mobile header shows a short Open / Closed label; the rail uses the lamp only. */
  withLabel?: boolean;
}) {
  // Two lights only: open (green) or closed (red) — the one shop toggle.
  const { shopOpen } = useStoreStatus(merchantId);
  const closed = !shopOpen;
  const label = closed ? "Shop closed" : "Shop open";
  if (!withLabel) {
    return <StatusLight tone={closed ? "danger" : "positive"} label={label} pulse={closed} />;
  }
  return (
    <StatusLightPill
      tone={closed ? "danger" : "positive"}
      label={label}
      text={closed ? "Closed" : "Open"}
      pulse={closed}
    />
  );
}
