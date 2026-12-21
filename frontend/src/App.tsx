import { lazy, Suspense } from "react";
import { Navigate, Route, Routes } from "react-router-dom";

import { ErrorBoundary } from "./components/ErrorBoundary";
import { RequirePermission } from "./components/RequirePermission";
import { PageSpinner } from "./components/ui/PageSpinner";

// Route-level code splitting isolates the 4 bundles:
// storefront, order tracking, workspace and auth/join.
const AuthLayout = lazy(() =>
  import("./auth/AuthLayout").then((m) => ({ default: m.AuthLayout })),
);
const AuthPage = lazy(() => import("./features/auth/AuthPage").then((m) => ({ default: m.AuthPage })));
const OnboardingPage = lazy(() =>
  import("./features/onboarding/OnboardingPage").then((m) => ({ default: m.OnboardingPage })),
);
const WorkspaceShell = lazy(() =>
  import("./components/WorkspaceShell").then((m) => ({ default: m.WorkspaceShell })),
);
const HomePage = lazy(() => import("./features/workspace/HomePage").then((m) => ({ default: m.HomePage })));
const OrdersPage = lazy(() =>
  import("./features/workspace/OrdersPage").then((m) => ({ default: m.OrdersPage })),
);
const CustomersPage = lazy(() =>
  import("./features/workspace/CustomersPage").then((m) => ({ default: m.CustomersPage })),
);
const ItemsPage = lazy(() => import("./features/workspace/ItemsPage").then((m) => ({ default: m.ItemsPage })));
const SchedulePage = lazy(() =>
  import("./features/workspace/SchedulePage").then((m) => ({ default: m.SchedulePage })),
);
const MoneyPage = lazy(() => import("./features/workspace/MoneyPage").then((m) => ({ default: m.MoneyPage })));
const TasksPage = lazy(() => import("./features/workspace/TasksPage").then((m) => ({ default: m.TasksPage })));
const SettingsPage = lazy(() =>
  import("./features/workspace/SettingsPage").then((m) => ({ default: m.SettingsPage })),
);
const TeamPage = lazy(() => import("./features/workspace/TeamPage").then((m) => ({ default: m.TeamPage })));
const BillingPage = lazy(() =>
  import("./features/workspace/BillingPage").then((m) => ({ default: m.BillingPage })),
);
const StorefrontPage = lazy(() =>
  import("./features/storefront/StorefrontPage").then((m) => ({ default: m.StorefrontPage })),
);
const TrackingPage = lazy(() =>
  import("./features/tracking/TrackingPage").then((m) => ({ default: m.TrackingPage })),
);
const BillPage = lazy(() => import("./features/tracking/BillPage").then((m) => ({ default: m.BillPage })));
const JoinPage = lazy(() => import("./features/invite/JoinPage").then((m) => ({ default: m.JoinPage })));

export function App() {
  return (
    <ErrorBoundary>
      <Suspense fallback={<PageSpinner />}>
        <Routes>
          {/* Lazily wrapped in <AuthProvider> only when these routes load. */}
          <Route element={<AuthLayout />}>
            <Route path="/login" element={<AuthPage />} />
            <Route path="/signup" element={<AuthPage />} />
            <Route path="/onboarding" element={<OnboardingPage />} />
            <Route path="/join/:token" element={<JoinPage />} />
            <Route path="/app" element={<WorkspaceShell />}>
              <Route index element={<HomePage />} />
              <Route path="orders" element={<OrdersPage />} />
              <Route path="customers" element={<CustomersPage />} />
              <Route path="items" element={<ItemsPage />} />
              <Route path="schedule" element={<SchedulePage />} />
              <Route path="money" element={<MoneyPage />} />
              <Route path="tasks" element={<TasksPage />} />
              <Route path="settings" element={<SettingsPage />} />
              <Route
                path="team"
                element={
                  <RequirePermission permission="team.staff.manage">
                    <TeamPage />
                  </RequirePermission>
                }
              />
              <Route
                path="billing"
                element={
                  <RequirePermission permission="subscription.manage">
                    <BillingPage />
                  </RequirePermission>
                }
              />
            </Route>
          </Route>

          {/* Public, zero-login surfaces. */}
          <Route path="/o/:token" element={<TrackingPage />} />
          <Route path="/o/:token/bill" element={<BillPage />} />
          <Route path="/:slug/i/:itemSlug" element={<StorefrontPage />} />
          <Route path="/:slug" element={<StorefrontPage />} />
          <Route path="*" element={<Navigate to="/app" replace />} />
        </Routes>
      </Suspense>
    </ErrorBoundary>
  );
}
