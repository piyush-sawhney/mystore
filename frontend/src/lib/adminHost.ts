/**
 * Founder-console host resolution. The backend injects
 * <meta name="mystore-admin-host"> from ADMIN_HOST (og_injector), so the
 * console link is correct in every deployment without a rebuild. Locally
 * the meta tag is absent and the console is simply same-origin /admin.
 */
export function adminHost(): string | null {
  const host = document
    .querySelector('meta[name="mystore-admin-host"]')
    ?.getAttribute("content");
  return host && host !== window.location.hostname ? host : null;
}

/** Absolute console URL on the admin host, or same-origin "/admin". */
export function adminConsoleUrl(): string {
  const host = adminHost();
  if (!host) return "/admin";
  return `${window.location.protocol}//${host}/admin`;
}

/**
 * True when this page was opened on the app host while a separate admin
 * host is configured: the SPA shell loads, but every /api/v1/admin/* call
 * is refused (ADMIN_HOST_MISMATCH), so the console must hand off instead.
 */
export function isWrongAdminHost(): boolean {
  return adminHost() !== null;
}
