import { ShieldAlert } from "lucide-react";
import type { ReactNode } from "react";
import { Link, Navigate } from "react-router-dom";

import { useAuth } from "../auth/AuthProvider";
import { adminConsoleUrl, isWrongAdminHost } from "../lib/adminHost";
import { PageSpinner } from "./ui/PageSpinner";

/**
 * UX guard for the founder admin console. The backend still re-checks
 * `is_platform_admin` from the database on every request (and only on the
 * admin host) - this only avoids showing a screen that would 403.
 *
 * On the app host (meta tag names a different admin host) the shell would
 * load but every admin API call is refused, so hand off to the console
 * host explicitly instead of rendering a broken console.
 */
export function RequirePlatformAdmin({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) return <PageSpinner />;
  if (!user) return <Navigate to="/login" replace />;
  if (user.is_platform_admin && isWrongAdminHost()) {
    return (
      <div className="mx-auto max-w-md py-10 text-center">
        <span className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-surface-subtle text-ink-secondary">
          <ShieldAlert className="h-5 w-5" />
        </span>
        <h1 className="spatial-title mt-3 text-xl font-semibold">
          Founder console lives on its own host
        </h1>
        <p className="mt-1 text-[15px] text-ink-secondary">
          This app host never serves admin data. Open the console on its
          own subdomain — install it from there to keep it as a separate
          app on your phone.
        </p>
        <a
          href={adminConsoleUrl()}
          className="mt-4 inline-flex min-h-11 items-center justify-center spatial-key spatial-key-primary rounded-xl px-4 text-[15px] font-medium text-ink-inverse"
        >
          Open founder console
        </a>
        <Link
          to="/app"
          className="mt-2 inline-flex min-h-11 items-center justify-center px-4 text-[15px] font-medium text-ink-secondary underline"
        >
          Back to the app
        </Link>
      </div>
    );
  }
  if (user.is_platform_admin) return <>{children}</>;

  return (
    <div className="mx-auto max-w-md py-10 text-center">
      <span className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-surface-subtle text-ink-secondary">
        <ShieldAlert className="h-5 w-5" />
      </span>
      <h1 className="spatial-title mt-3 text-xl font-semibold">
        Founder access only
      </h1>
      <p className="mt-1 text-[15px] text-ink-secondary">
        This console manages every shop on the platform. Your account doesn't
        have the platform-admin flag.
      </p>
      <Link
        to="/app"
        className="mt-4 inline-flex min-h-11 items-center justify-center spatial-key spatial-key-primary rounded-xl px-4 text-[15px] font-medium text-ink-inverse"
      >
        Back to the app
      </Link>
    </div>
  );
}
