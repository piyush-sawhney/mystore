import {
  CalendarClock,
  CheckSquare,
  CloudUpload,
  Download,
  ListOrdered,
  LogOut,
  MessageSquareText,
  Package,
  Settings,
  Share2,
  ShieldCheck,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { useState } from "react";
import type { ReactNode } from "react";
import { NavLink } from "react-router-dom";

import { errorMessage } from "../api/client";
import { useAuth } from "../auth/AuthProvider";
import { useShopCapabilities, useToday } from "../features/workspace/hooks";
import { SettingsRow } from "../features/workspace/settings/controls";
import { downloadMerchantExport } from "../lib/export";
import { hasPermission } from "../lib/permissions";
import { cn } from "../lib/utils";
import { isStandalone, useInstallPrompt } from "../lib/install";
import { InstallAppAction } from "./InstallAppAction";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title}>
      <h3 className="spatial-caption px-1 pb-1.5 text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
        {title}
      </h3>
      {children}
    </section>
  );
}

function Badge({ count }: { count: number }) {
  if (!count) return null;
  return (
    <span className="spatial-badge ml-auto grid h-5 min-w-5 place-items-center rounded-full bg-attention-700 px-1 text-white">
      {count}
    </span>
  );
}

function NavRow({
  to,
  label,
  icon: Icon,
  badge,
  end,
  onNavigate,
}: {
  to: string;
  label: string;
  icon: LucideIcon;
  badge?: number;
  end?: boolean;
  onNavigate?: () => void;
}) {
  return (
    <NavLink
      to={to}
      end={end}
      onClick={onNavigate}
      className={({ isActive }) =>
        cn(
          "flex min-h-11 items-center gap-2.5 rounded-xl px-3 text-[15px] font-medium transition-colors",
          isActive
            ? "spatial-inset text-brand-700 outline-none focus-visible:ring-2 focus-visible:ring-brand-200"
            : "spatial-tab-item text-ink-secondary hover:text-ink-primary outline-none focus-visible:ring-2 focus-visible:ring-brand-200",
        )
      }
    >
      <Icon className="h-[18px] w-[18px] shrink-0" strokeWidth={1.75} />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {badge != null ? <Badge count={badge} /> : null}
    </NavLink>
  );
}

/**
 * The one navigation body behind the top-left logo (mobile drawer) and the
 * desktop rail. Primary destinations mirror the mobile bottom bar
 * (Customers · Items · Orders · Money · Tasks); Appointments lives in
 * quick settings under the shop-status toggles.
 */
export function WorkspaceNavContent({
  merchantId,
  adminConsoleUrl,
  statusControls,
  hasLocalData,
  onShare,
  onImportLocal,
  onNavigate,
  showPrimary = false,
}: {
  merchantId: string;
  adminConsoleUrl: string;
  statusControls?: ReactNode;
  hasLocalData: boolean;
  onShare: () => void;
  onImportLocal: () => void;
  onNavigate?: () => void;
  /** Desktop rail only: the mobile drawer must not repeat the bottom bar. */
  showPrimary?: boolean;
}) {
  const { user, membership, signOut } = useAuth();
  const { data: today } = useToday(merchantId);
  const { slots } = useShopCapabilities(merchantId);
  const { canInstall, install } = useInstallPrompt();
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  const showInstall = !isStandalone();
  const isLocalAdmin = adminConsoleUrl.startsWith("/");

  const exportData = async () => {
    setExporting(true);
    setExportError("");
    try {
      await downloadMerchantExport(merchantId, membership?.slug);
      onNavigate?.();
    } catch (err) {
      setExportError(errorMessage(err));
    } finally {
      setExporting(false);
    }
  };

  const ordersBadge =
    (today?.counts.pending_orders ?? 0) + (today?.counts.unverified_claims ?? 0);
  const tasksBadge = today?.counts.open_tasks ?? 0;

  return (
    <div className="space-y-4">
      {statusControls ? (
        <div className="spatial-inset rounded-xl">
          {statusControls}
        </div>
      ) : null}

      {showPrimary ? (
      <Section title="Shop">
        <nav className="space-y-0.5" aria-label="Primary">
          <NavRow
            to="/app/customers"
            label="Customers"
            icon={Users}
            onNavigate={onNavigate}
          />
          <NavRow to="/app/items" label="Items" icon={Package} onNavigate={onNavigate} />
          <NavRow
            to="/app/orders"
            label="Orders"
            icon={ListOrdered}
            badge={ordersBadge}
            onNavigate={onNavigate}
          />
          <NavRow to="/app/money" label="Money" icon={Wallet} onNavigate={onNavigate} />
          <NavRow
            to="/app/tasks"
            label="Tasks"
            icon={CheckSquare}
            badge={tasksBadge}
            onNavigate={onNavigate}
          />
        </nav>
      </Section>
      ) : null}

      <Section title="Quick settings">
        <div className="spatial-card divide-y divide-border-subtle overflow-hidden rounded-2xl">
          {slots ? (
            <SettingsRow
              to="/app/appointments"
              onClick={onNavigate}
              icon={<CalendarClock className="h-4 w-4" />}
              label="Appointments"
              description="Bookings and time slots"
            />
          ) : null}
          <SettingsRow
            to="/app/message-templates"
            onClick={onNavigate}
            icon={<MessageSquareText className="h-4 w-4" />}
            label="Message templates"
            description="Wording for chat and SMS messages"
          />
          <SettingsRow
            icon={<Download className="h-4 w-4" />}
            label={exporting ? "Preparing export…" : "Export data"}
            description="Download a CSV backup · free"
            disabled={exporting}
            onClick={() => void exportData()}
          />
          {hasPermission(membership, "subscription.manage") ? (
            <SettingsRow
              to="/app/billing"
              onClick={onNavigate}
              icon={<Wallet className="h-4 w-4" />}
              label="Plan & Billing"
              description="Your plan, invoices and payments"
            />
          ) : null}
          {hasPermission(membership, "team.staff.manage") ? (
            <SettingsRow
              to="/app/team"
              onClick={onNavigate}
              icon={<Users className="h-4 w-4" />}
              label="Helpers & Staff"
              description="Invite and manage your team"
            />
          ) : null}
        </div>
        {exportError ? (
          <p
            role="alert"
            className="spatial-banner mt-2 rounded-xl border-danger-200 bg-danger-50 px-3 py-2 text-[13px] text-danger-700"
          >
            {exportError}
          </p>
        ) : null}
      </Section>

      <Section title="Manage">
        <div className="spatial-card divide-y divide-border-subtle overflow-hidden rounded-2xl">
          <SettingsRow
            to="/app/settings"
            onClick={onNavigate}
            icon={<Settings className="h-4 w-4" />}
            label="Shop settings"
            description="Profile, shop page, hours and payments"
          />
        </div>
      </Section>

      <Section title="Share & actions">
        <div className="spatial-card divide-y divide-border-subtle overflow-hidden rounded-2xl">
          <SettingsRow
            icon={<Share2 className="h-4 w-4" />}
            label="Share & promote"
            description="WhatsApp, shop preview, items and shop card"
            onClick={() => {
              onNavigate?.();
              onShare();
            }}
          />
          {showInstall ? (
            <div className="flex items-center gap-2 px-3 py-2.5">
              <span className="spatial-icon-tile grid h-9 w-9 shrink-0 place-items-center rounded-xl text-ink-secondary">
                <Download className="h-4 w-4" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[14px] font-medium text-ink-primary">
                  Install app
                </span>
                <span className="block truncate text-[12px] text-ink-muted">
                  Quick access from your home screen
                </span>
              </span>
              <InstallAppAction
                canInstall={canInstall}
                install={install}
                className="shrink-0 px-3 text-xs"
              />
            </div>
          ) : null}
          {hasLocalData ? (
            <SettingsRow
              icon={<CloudUpload className="h-4 w-4" />}
              label="Bring your local shop?"
              description="Move saved browser data into this account"
              onClick={() => {
                onNavigate?.();
                onImportLocal();
              }}
            />
          ) : null}
        </div>
      </Section>

      <div>
        {user?.is_platform_admin ? (
          isLocalAdmin ? (
            <SettingsRow
              to={adminConsoleUrl}
              onClick={onNavigate}
              icon={<ShieldCheck className="h-4 w-4" />}
              label="Founder console"
              description="Platform-wide overview and audit log"
            />
          ) : (
            <SettingsRow
              icon={<ShieldCheck className="h-4 w-4" />}
              label="Founder console"
              description="Platform-wide overview and audit log"
              onClick={() => {
                onNavigate?.();
                window.location.assign(adminConsoleUrl);
              }}
            />
          )
        ) : null}
        <SettingsRow
          icon={<LogOut className="h-4 w-4" />}
          label="Sign out"
          description="Sign out of this device"
          tone="danger"
          onClick={() => {
            onNavigate?.();
            void signOut();
          }}
        />
      </div>
    </div>
  );
}
