import { configValue } from "./runtime-config";

/**
 * Platform branding. The product name and public domain are not final, so
 * they come from runtime config (injected by the API) with the Vite
 * `VITE_APP_NAME` / `VITE_APP_BASE_URL` values as build-time fallbacks.
 * Never hardcode either in a component.
 */
const env = import.meta.env as unknown as Record<string, string | undefined>;

export const APP_NAME = configValue("appName", env.VITE_APP_NAME, "MyStore");

/** Public web origin. Falls back to the tab's own origin when unset. */
export const APP_BASE_URL = configValue(
  "appBaseUrl",
  env.VITE_APP_BASE_URL,
  typeof window !== "undefined" ? window.location.origin : "",
).replace(/\/+$/, "");

/** Host portion shown when displaying a public URL for copying or typing. */
export const APP_DOMAIN = (() => {
  try {
    return new URL(APP_BASE_URL).host;
  } catch {
    return APP_BASE_URL || (typeof window !== "undefined" ? window.location.host : "");
  }
})();

/** Lowercase identifier for filenames ("my-store"). */
export const APP_SLUG =
  APP_NAME.toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "app";
