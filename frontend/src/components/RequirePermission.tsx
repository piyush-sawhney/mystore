import { ShieldAlert } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";

import { useAuth } from "../auth/AuthProvider";
import { hasPermission } from "../lib/permissions";

/**
 * UX guard for workspace routes. The backend still checks the same permission
 * on every request - this only avoids showing a screen that would 403.
 */
export function RequirePermission({
  permission,
  children,
}: {
  permission: string;
  children: ReactNode;
}) {
  const { membership } = useAuth();
  if (hasPermission(membership, permission)) return <>{children}</>;

  return (
    <div className="mx-auto max-w-md py-10 text-center">
      <span className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-surface-subtle text-ink-secondary">
        <ShieldAlert className="h-5 w-5" />
      </span>
      <h1 className="spatial-title mt-3 text-xl font-semibold">
        You don't have access to this screen
      </h1>
      <p className="mt-1 text-[15px] text-ink-secondary">
        Your role doesn't include it. Ask the shop owner if you need access.
      </p>
      <Link
        to="/app"
        className="mt-4 inline-flex min-h-11 items-center justify-center spatial-key spatial-key-primary rounded-xl px-4 text-[15px] font-medium text-ink-inverse"
      >
        Back to Home
      </Link>
    </div>
  );
}
