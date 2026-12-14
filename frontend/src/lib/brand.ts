/**
 * Platform branding. The product name and public domain are not final, so
 * they come from Vite env (`VITE_APP_NAME`, `VITE_APP_BASE_URL`) with
 * development-safe fallbacks. Never hardcode either in a component.
 */
const env = import.meta.env as unknown as Record<string, string | undefined>;

function clean(value: string | undefined, fallback: string): string {
  return value?.trim() || fallback;
}

export const APP_NAME = clean(env.VITE_APP_NAME, "MyStore");

/** Public web origin, e.g. https://app.in. In dev it falls back to the tab's origin. */
export const APP_BASE_URL = clean(
  env.VITE_APP_BASE_URL,
  typeof window !== "undefined" ? window.location.origin : "",
).replace(/\/+$/, "");

/** Host shown in WhatsApp/SMS footers ("app.in"). */
export const APP_DOMAIN = (() => {
  try {
    return new URL(APP_BASE_URL).host;
  } catch {
    return APP_BASE_URL || "app.in";
  }
})();

/** Lowercase identifier for filenames ("my-store"). */
export const APP_SLUG =
  APP_NAME.toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "app";
