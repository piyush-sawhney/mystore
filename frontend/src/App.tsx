import { lazy, Suspense } from "react";
import { Link, Navigate, Route, Routes, useLocation } from "react-router-dom";

import { ErrorBoundary } from "./components/ErrorBoundary";
import { RequirePermission } from "./components/RequirePermission";
import { RequirePlatformAdmin } from "./components/RequirePlatformAdmin";
import { PageSpinner } from "./components/ui/PageSpinner";

// Route-level code splitting isolates the 4 bundles:
// storefront, order tracking, workspace and auth/join. Marketing and legal
// pages are public and lazy too, so the workspace never downloads them.
const LandingPage = lazy(() =>
  import("./features/landing/LandingPage").then((m) => ({ default: m.LandingPage })),
);
const LegalPage = lazy(() =>
  import("./features/legal/LegalPage").then((m) => ({ default: m.LegalPage })),
);
const AuthLayout = lazy(() =>
  import("./auth/AuthLayout").then((m) => ({ default: m.AuthLayout })),
);
const AuthPage = lazy(() => import("./features/auth/AuthPage").then((m) => ({ default: m.AuthPage })));
const ForgotPasswordPage = lazy(() =>
  import("./features/auth/ForgotPasswordPage").then((m) => ({ default: m.ForgotPasswordPage })),
);
const ResetPasswordPage = lazy(() =>
  import("./features/auth/ResetPasswordPage").then((m) => ({ default: m.ResetPasswordPage })),
);
const VerifyEmailPage = lazy(() =>
  import("./features/auth/VerifyEmailPage").then((m) => ({ default: m.VerifyEmailPage })),
);
const CancelUpiChangePage = lazy(() =>
  import("./features/auth/CancelUpiChangePage").then((m) => ({
    default: m.CancelUpiChangePage,
  })),
);
const OnboardingPage = lazy(() =>
  import("./features/onboarding/OnboardingPage").then((m) => ({ default: m.OnboardingPage })),
);
const WorkspaceShell = lazy(() =>
  import("./components/WorkspaceShell").then((m) => ({ default: m.WorkspaceShell })),
);
/** Old deep links keep working: today → orders, schedule → appointments. */
function RedirectWithSearch({ to }: { to: string }) {
  const { search } = useLocation();
  return <Navigate to={`${to}${search}`} replace />;
}
const OrdersPage = lazy(() =>
  import("./features/workspace/OrdersPage").then((m) => ({ default: m.OrdersPage })),
);
const CustomersPage = lazy(() =>
  import("./features/workspace/CustomersPage").then((m) => ({ default: m.CustomersPage })),
);
const CustomerDetailPage = lazy(() =>
  import("./features/workspace/CustomersPage").then((m) => ({
    default: m.CustomerDetailPage,
  })),
);
const ItemsPage = lazy(() => import("./features/workspace/ItemsPage").then((m) => ({ default: m.ItemsPage })));
const SchedulePage = lazy(() =>
  import("./features/workspace/SchedulePage").then((m) => ({ default: m.SchedulePage })),
);
const AppointmentSettingsPage = lazy(() =>
  import("./features/workspace/AppointmentSettingsPage").then((m) => ({
    default: m.AppointmentSettingsPage,
  })),
);
const MoneyPage = lazy(() => import("./features/workspace/MoneyPage").then((m) => ({ default: m.MoneyPage })));
const MessageTemplatesPage = lazy(() =>
  import("./features/workspace/MessageTemplatesPage").then((m) => ({
    default: m.MessageTemplatesPage,
  })),
);
const TasksPage = lazy(() => import("./features/workspace/TasksPage").then((m) => ({ default: m.TasksPage })));
const SettingsPage = lazy(() =>
  import("./features/workspace/SettingsPage").then((m) => ({ default: m.SettingsPage })),
);
const ExportPage = lazy(() =>
  import("./features/workspace/ExportPage").then((m) => ({ default: m.ExportPage })),
);
const TeamPage = lazy(() =>
  import("./features/workspace/TeamPage").then((m) => ({ default: m.TeamPage })),
);
const BillingPage = lazy(() =>
  import("./features/workspace/BillingPage").then((m) => ({ default: m.BillingPage })),
);
const StorefrontPage = lazy(() =>
  import("./features/storefront/StorefrontPage").then((m) => ({ default: m.StorefrontPage })),
);
const BillPage = lazy(() => import("./features/tracking/BillPage").then((m) => ({ default: m.BillPage })));
const JoinPage = lazy(() => import("./features/invite/JoinPage").then((m) => ({ default: m.JoinPage })));
const UpiBillMaker = lazy(() =>
  import("./features/public_tools/UpiBillMaker").then((m) => ({ default: m.UpiBillMaker })),
);
const ShopQrPoster = lazy(() =>
  import("./features/public_tools/ShopQrPoster").then((m) => ({ default: m.ShopQrPoster })),
);
const ToolsIndex = lazy(() =>
  import("./features/public_tools/ToolsIndex").then((m) => ({ default: m.ToolsIndex })),
);

// Founder console: founder-only, and the API only answers on the admin host.
const AdminLayout = lazy(() =>
  import("./features/admin/AdminLayout").then((m) => ({ default: m.AdminLayout })),
);
const AdminOverviewPage = lazy(() =>
  import("./features/admin/AdminOverviewPage").then((m) => ({ default: m.AdminOverviewPage })),
);
const AdminMerchantsPage = lazy(() =>
  import("./features/admin/AdminMerchantsPage").then((m) => ({ default: m.AdminMerchantsPage })),
);
const AdminMerchantDetailPage = lazy(() =>
  import("./features/admin/AdminMerchantDetailPage").then((m) => ({
    default: m.AdminMerchantDetailPage,
  })),
);
const AdminAuditPage = lazy(() =>
  import("./features/admin/AdminAuditPage").then((m) => ({ default: m.AdminAuditPage })),
);
const AdminItemsPage = lazy(() =>
  import("./features/admin/AdminItemsPage").then((m) => ({ default: m.AdminItemsPage })),
);
const AdminReportsPage = lazy(() =>
  import("./features/admin/AdminReportsPage").then((m) => ({ default: m.AdminReportsPage })),
);
const AdminControlsPage = lazy(() =>
  import("./features/admin/AdminControlsPage").then((m) => ({ default: m.AdminControlsPage })),
);
const AdminSecurityPage = lazy(() =>
  import("./features/admin/AdminSecurityPage").then((m) => ({
    default: m.AdminSecurityPage,
  })),
);

function NotFoundPage() {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-3 bg-canvas px-6 text-center">
      <p className="spatial-title text-5xl font-semibold">404</p>
      <p className="text-[15px] text-ink-secondary">
        This page does not exist, or the link has changed.
      </p>
      <div className="mt-2 flex gap-2">
        <Link
          to="/"
          className="spatial-key spatial-key-secondary inline-flex min-h-11 items-center rounded-xl border border-border-strong bg-surface px-4 text-[15px] font-medium hover:bg-surface-subtle"
        >
          Go home
        </Link>
        <Link
          to="/app"
          className="inline-flex min-h-11 items-center spatial-key spatial-key-primary rounded-xl px-4 text-[15px] font-medium text-ink-inverse hover:bg-brand-700"
        >
          Open the app
        </Link>
      </div>
    </div>
  );
}

export function App() {
  return (
    <ErrorBoundary>
      <Suspense fallback={<PageSpinner />}>
        <Routes>
          {/* Public marketing and legal pages. */}
          <Route path="/" element={<LandingPage />} />
          <Route path="/start" element={<LandingPage />} />
          <Route path="/pricing" element={<LandingPage />} />
          <Route path="/faq" element={<LandingPage />} />
          <Route path="/privacy" element={<LegalPage kind="privacy" />} />
          <Route path="/terms" element={<LegalPage kind="terms" />} />
          <Route path="/refund-policy" element={<LegalPage kind="refund" />} />
          <Route path="/shipping-policy" element={<LegalPage kind="shipping" />} />
          <Route path="/contact" element={<LegalPage kind="contact" />} />
          <Route path="/tools" element={<ToolsIndex />} />
          <Route path="/tools/upi-bill-maker" element={<UpiBillMaker />} />
          <Route path="/tools/shop-qr-poster" element={<ShopQrPoster />} />
          <Route path="/verify-email" element={<VerifyEmailPage />} />
          <Route path="/cancel-upi-change" element={<CancelUpiChangePage />} />

          {/* Lazily wrapped in <AuthProvider> only when these routes load. */}
          <Route element={<AuthLayout />}>
            <Route path="/login" element={<AuthPage />} />
            <Route path="/signup" element={<AuthPage />} />
            <Route path="/forgot-password" element={<ForgotPasswordPage />} />
            <Route path="/reset-password" element={<ResetPasswordPage />} />
            <Route path="/onboarding" element={<OnboardingPage />} />
            <Route path="/join/:token" element={<JoinPage />} />
            <Route path="/app" element={<WorkspaceShell />}>
              {/* Orders is the home screen; the old Today page folded into it. */}
              <Route index element={<Navigate to="/app/orders" replace />} />
              <Route path="today" element={<RedirectWithSearch to="/app/orders" />} />
              <Route path="orders" element={<OrdersPage />} />
              <Route path="customers" element={<CustomersPage />} />
              <Route path="customers/:customerId" element={<CustomerDetailPage />} />
              <Route path="items" element={<ItemsPage />} />
              <Route path="appointments" element={<SchedulePage />} />
              <Route path="appointments/settings" element={<AppointmentSettingsPage />} />
              <Route path="schedule" element={<RedirectWithSearch to="/app/appointments" />} />
              <Route path="money" element={<MoneyPage />} />
              <Route path="message-templates" element={<MessageTemplatesPage />} />
              <Route path="tasks" element={<TasksPage />} />
              <Route path="settings" element={<SettingsPage />} />
              <Route
                path="export"
                element={
                  <RequirePermission permission="subscription.manage">
                    <ExportPage />
                  </RequirePermission>
                }
              />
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

            {/* Founder admin console. The backend re-checks the admin flag and
                only answers admin API calls on the configured admin host. */}
            <Route
              path="/admin"
              element={
                <RequirePlatformAdmin>
                  <AdminLayout />
                </RequirePlatformAdmin>
              }
            >
              <Route index element={<AdminOverviewPage />} />
              <Route path="merchants" element={<AdminMerchantsPage />} />
              <Route path="merchants/:merchantId" element={<AdminMerchantDetailPage />} />
              <Route path="items" element={<AdminItemsPage />} />
              <Route path="reports" element={<AdminReportsPage />} />
              <Route path="controls" element={<AdminControlsPage />} />
              <Route path="security" element={<AdminSecurityPage />} />
              <Route path="audit" element={<AdminAuditPage />} />
            </Route>
          </Route>

          {/* Public, zero-login surfaces. */}
          {/* Tracking opens the bill itself — status, pay, claim, files, PDF. */}
          <Route path="/o/:token" element={<BillPage />} />
          <Route path="/o/:token/bill" element={<BillPage />} />
          <Route path="/:slug/i/:itemSlug" element={<StorefrontPage />} />
          <Route path="/:slug" element={<StorefrontPage />} />
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </Suspense>
    </ErrorBoundary>
  );
}
