import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  ArrowLeft,
  BarChart3,
  LayoutDashboard,
  PackageSearch,
  ScrollText,
  ShieldCheck,
  SlidersHorizontal,
  Store,
} from "lucide-react";
import { Component, type ErrorInfo, type ReactNode } from "react";
import { Link, NavLink, Outlet } from "react-router-dom";

import { useAuth } from "../../auth/AuthProvider";
import { Button } from "../../components/ui/Button";
import { ThemeToggleButton } from "../../components/ui/ThemeToggle";
import { APP_NAME } from "../../lib/brand";
import { cn } from "../../lib/utils";
import { AdminMfaGate } from "./AdminMfaGate";

// The admin console lives outside the workspace shell, so it brings its own
// client instead of borrowing WorkspaceShell's.
const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 30_000, retry: 1, refetchOnWindowFocus: true },
  },
});

const tabs: { to: string; label: string; icon: typeof LayoutDashboard; end?: boolean }[] = [
  { to: "/admin", label: "Overview", icon: LayoutDashboard, end: true },
  { to: "/admin/merchants", label: "Shops", icon: Store },
  { to: "/admin/items", label: "Items", icon: PackageSearch },
  { to: "/admin/reports", label: "Reports", icon: BarChart3 },
  { to: "/admin/controls", label: "Controls", icon: SlidersHorizontal },
  { to: "/admin/security", label: "Security", icon: ShieldCheck },
  { to: "/admin/audit", label: "Audit", icon: ScrollText },
];

class AdminErrorBoundary extends Component<
  { children: ReactNode },
  { error: Error | null }
> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Admin console crash", error, info);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="mx-auto max-w-md py-16 text-center">
          <h2 className="spatial-title text-lg font-semibold">This screen crashed</h2>
          <p className="mt-1 text-[14px] text-ink-secondary">
            {this.state.error.message || "Something went wrong in the console UI."}
          </p>
          <Button
            className="mt-4"
            variant="secondary"
            onClick={() => this.setState({ error: null })}
          >
            Try again
          </Button>
        </div>
      );
    }
    return this.props.children;
  }
}

/**
 * Shell for the founder console. Rendered only for platform admins on the
 * admin host; every request underneath is re-authorized by the API.
 */
export function AdminLayout() {
  const { user } = useAuth();
  return (
    <QueryClientProvider client={queryClient}>
      <AdminMfaGate>
        <div className="min-h-dvh bg-canvas">
          <header className="spatial-topbar">
            <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-3 px-4 pb-2 pt-3 md:px-8">
              <div className="min-w-0">
                <p className="text-[11px] font-medium uppercase tracking-wide text-ink-muted">
                  {APP_NAME}
                </p>
                <h1 className="spatial-title truncate text-lg font-semibold text-ink-primary">
                  Founder console
                </h1>
              </div>
              <div className="flex items-center gap-2">
                {user?.email ? (
                  <span className="hidden max-w-56 truncate text-[12px] text-ink-muted sm:inline">
                    {user.email}
                  </span>
                ) : null}
                <ThemeToggleButton />
                <Link
                  to="/app"
                  className="spatial-key spatial-key-secondary inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-border-strong bg-surface px-3 text-[13px] font-medium hover:bg-surface-subtle"
                >
                  <ArrowLeft className="h-4 w-4" />
                  Back to app
                </Link>
              </div>
            </div>
            <nav
              aria-label="Founder console sections"
              className="no-scrollbar mx-auto flex w-full max-w-6xl gap-1 overflow-x-auto px-4 md:px-8"
            >
              {tabs.map(({ to, label, icon: Icon, end }) => (
                <NavLink
                  key={to}
                  to={to}
                  end={end}
                  className={({ isActive }) =>
                    cn(
                      "flex min-h-11 items-center gap-1.5 border-b-2 px-3 text-[14px] font-medium transition-colors",
                      isActive
                        ? "border-brand-600 text-brand-700"
                        : "border-transparent text-ink-secondary hover:text-ink-primary",
                    )
                  }
                >
                  <Icon className="h-4 w-4" strokeWidth={1.75} />
                  {label}
                </NavLink>
              ))}
            </nav>
          </header>
          <main className="mx-auto w-full max-w-6xl px-4 pb-16 pt-4 md:px-8">
            <AdminErrorBoundary>
              <Outlet />
            </AdminErrorBoundary>
          </main>
        </div>
      </AdminMfaGate>
    </QueryClientProvider>
  );
}
