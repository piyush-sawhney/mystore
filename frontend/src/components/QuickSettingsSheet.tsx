import {
  CheckSquare,
  CloudUpload,
  LogOut,
  Settings,
  Share2,
  ShieldCheck,
  Users,
  Wallet,
} from "lucide-react";
import type { ReactNode } from "react";

import { useAuth } from "../auth/AuthProvider";
import { hasPermission } from "../lib/permissions";
import { AdaptiveSheet } from "./ui/AdaptiveSheet";
import { SettingsRow } from "../features/workspace/settings/controls";

/**
 * Toggleable quick menu behind the header avatar and Settings icon. Every
 * workspace section is one tap away from any screen, and tapping the same
 * trigger again (or outside / Escape / Back) closes it.
 */
export function QuickSettingsSheet({
  open,
  onOpenChange,
  adminConsoleUrl,
  statusControls,
  hasLocalData,
  onShare,
  onImportLocal,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  adminConsoleUrl: string;
  statusControls?: ReactNode;
  hasLocalData: boolean;
  onShare: () => void;
  onImportLocal: () => void;
}) {
  const { user, membership, signOut } = useAuth();
  const close = () => onOpenChange(false);
  const isLocalAdmin = adminConsoleUrl.startsWith("/");

  return (
    <AdaptiveSheet
      open={open}
      onOpenChange={onOpenChange}
      title="Settings & more"
      description={membership?.display_name ?? "My Store"}
    >
      <div className="space-y-3">
        {statusControls ? (
          <div className="rounded-xl border border-border-subtle bg-surface-subtle/60">
            {statusControls}
          </div>
        ) : null}

        <div className="divide-y divide-border-subtle overflow-hidden rounded-2xl border border-border-subtle bg-surface shadow-card">
          <SettingsRow
            to="/app/settings"
            onClick={close}
            icon={<Settings className="h-4 w-4" />}
            label="Shop settings"
            description="Profile, shop page, hours and payments"
          />
          <SettingsRow
            to="/app/tasks"
            onClick={close}
            icon={<CheckSquare className="h-4 w-4" />}
            label="Tasks"
            description="Reminders and things to do"
          />
          {hasPermission(membership, "team.staff.manage") ? (
            <SettingsRow
              to="/app/team"
              onClick={close}
              icon={<Users className="h-4 w-4" />}
              label="Helpers & Staff"
              description="Invite and manage your team"
            />
          ) : null}
          {hasPermission(membership, "subscription.manage") ? (
            <SettingsRow
              to="/app/billing"
              onClick={close}
              icon={<Wallet className="h-4 w-4" />}
              label="Plan & Billing"
              description="Your plan, invoices and payments"
            />
          ) : null}
          <SettingsRow
            icon={<Share2 className="h-4 w-4" />}
            label="Share & promote"
            description="Shop link, items, Today’s Card and WhatsApp Status"
            onClick={() => {
              close();
              onShare();
            }}
          />
          {hasLocalData ? (
            <SettingsRow
              icon={<CloudUpload className="h-4 w-4" />}
              label="Bring your local shop?"
              description="Move saved browser data into this account"
              onClick={() => {
                close();
                onImportLocal();
              }}
            />
          ) : null}
          {user?.is_platform_admin ? (
            isLocalAdmin ? (
              <SettingsRow
                to={adminConsoleUrl}
                onClick={close}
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
                  close();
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
              close();
              void signOut();
            }}
          />
        </div>
      </div>
    </AdaptiveSheet>
  );
}
