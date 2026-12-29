import {
  CalendarClock,
  CalendarDays,
  CheckSquare,
  ChevronDown,
  CloudUpload,
  Download,
  ListOrdered,
  LogOut,
  MessageSquareText,
  Package,
  Settings,
  ShieldCheck,
  SunMoon,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { NavLink } from "react-router-dom";

import { useAuth } from "../auth/AuthProvider";
import { useShopCapabilities, useToday } from "../features/workspace/hooks";
import { SettingsRow } from "../features/workspace/settings/controls";
import { hasPermission } from "../lib/permissions";
import { cn } from "../lib/utils";
import { isStandalone, useInstallPrompt } from "../lib/install";
import { InstallAppAction } from "./InstallAppAction";
import { ThemeSegmented } from "./ui/ThemeToggle";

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
    <span className="spatial-badge ml-auto grid h-5 min-w-5 place-items-center rounded-full bg-attention-700 px-1 text-ink-inverse">
      {count}
    </span>
  );
}

function AppearanceNavRow() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <SettingsRow
        icon={<SunMoon className="h-4 w-4" />}
        label="Appearance"
        description="Light, dark or match your device"
        trailing={
          <ChevronDown
            className={cn(
              "h-4 w-4 shrink-0 text-ink-muted transition-transform",
              open && "rotate-180",
            )}
          />
        }
        onClick={() => setOpen((value) => !value)}
      />
      {open ? (
        <div className="px-4 py-3">
          <ThemeSegmented />
        </div>
      ) : null}
    </>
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
 * (Customers · Items · Orders · Money · Tasks); Appointments and its separate
 * settings page get their own section above Quick settings.
 */
export function WorkspaceNavContent({
  merchantId,
  adminConsoleUrl,
  statusControls,
  hasLocalData,
  onImportLocal,
  onNavigate,
  showPrimary = false,
}: {
  merchantId: string;
  adminConsoleUrl: string;
  statusControls?: ReactNode;
  hasLocalData: boolean;
  onImportLocal: () => void;
  onNavigate?: () => void;
  /** Desktop rail only: the mobile drawer must not repeat the bottom bar. */
  showPrimary?: boolean;
}) {
  const { user, membership, signOut } = useAuth();
  const { data: today } = useToday(merchantId);
  const { services, slots } = useShopCapabilities(merchantId);
  const { canInstall, install } = useInstallPrompt();
  const showInstall = !isStandalone();
  const isLocalAdmin = adminConsoleUrl.startsWith("/");

  const ordersBadge =
    (today?.counts.pending_orders ?? 0) + (today?.counts.unverified_claims ?? 0);
  const tasksBadge = today?.counts.open_tasks ?? 0;

  return (
    <div className="space-y-4">
      {statusControls}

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

      {services ? (
        <Section title="Appointments">
          <div className="spatial-card divide-y divide-border-subtle overflow-hidden rounded-2xl">
            <SettingsRow
              to="/app/appointments"
              onClick={onNavigate}
              icon={<CalendarDays className="h-4 w-4" />}
              label="Appointments"
              description={slots ? "Bookings, blocks and rescheduling" : "Appointments are off"}
            />
            <SettingsRow
              to="/app/appointments/settings"
              onClick={onNavigate}
              icon={<CalendarClock className="h-4 w-4" />}
              label="Appointment settings"
              description="Booking switch, hours and appointment books"
            />
          </div>
        </Section>
      ) : null}

      <Section title="Quick settings">
        <div className="spatial-card divide-y divide-border-subtle overflow-hidden rounded-2xl">
          <SettingsRow
            to="/app/settings"
            onClick={onNavigate}
            icon={<Settings className="h-4 w-4" />}
            label="Shop settings"
            description="Profile, shop page and payments"
          />
          <AppearanceNavRow />
          <SettingsRow
            to="/app/message-templates"
            onClick={onNavigate}
            icon={<MessageSquareText className="h-4 w-4" />}
            label="Message templates"
            description="Wording for chat and SMS messages"
          />
          <SettingsRow
            to="/app/export"
            onClick={onNavigate}
            icon={<Download className="h-4 w-4" />}
            label="Export data"
            description="Download your shop data by date range"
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
              label="Team"
              description="Invite and manage your team"
            />
          ) : null}
        </div>
      </Section>

      {showInstall || hasLocalData ? (
        <Section title="App">
          <div className="spatial-card divide-y divide-border-subtle overflow-hidden rounded-2xl">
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
      ) : null}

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
