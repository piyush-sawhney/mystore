/**
 * Runtime branding. The frontend image is built once and deployed to many
 * stages, so the API injects `window.__APP_CONFIG__` into index.html before
 * the SPA loads. Vite's build-time `VITE_*` values stay as the fallback for
 * local development and for deployments that still bake them in.
 *
 * The last injected config is kept in localStorage so an installed PWA still
 * shows the right branding when it starts offline (the precached shell has no
 * inline config).
 */
export type RuntimeConfig = Record<string, string | undefined>;

declare global {
  interface Window {
    __APP_CONFIG__?: RuntimeConfig;
  }
}

const STORAGE_KEY = "mystore.runtime_config";

function readStored(): RuntimeConfig {
  // The service worker imports this module too; it has no localStorage.
  if (typeof localStorage === "undefined") return {};
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object"
      ? (parsed as RuntimeConfig)
      : {};
  } catch {
    return {};
  }
}

function store(config: RuntimeConfig): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Private mode or a full quota: runtime config still works online.
  }
}

const injected: RuntimeConfig =
  (typeof window !== "undefined" && window.__APP_CONFIG__) || {};

if (Object.keys(injected).length > 0) {
  store(injected);
}

// A fresh injection replaces the stored copy (values may have been removed);
// the stored copy is only used when the page shell carried no config.
const runtime: RuntimeConfig =
  Object.keys(injected).length > 0 ? injected : readStored();

/**
 * Precedence: runtime config > build-time Vite value > hardcoded default.
 * Empty strings count as unset, so an unconfigured stage keeps the default.
 */
export function configValue(
  key: string,
  buildValue?: string,
  fallback = "",
): string {
  return runtime[key]?.trim() || buildValue?.trim() || fallback;
}
