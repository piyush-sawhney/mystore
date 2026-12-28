import { useSyncExternalStore } from "react";

/**
 * Per-device appearance preference. Nothing is stored on the server: a
 * merchant's workspace and a customer's storefront each follow the choice on
 * that device (defaulting to the system setting).
 */

export type ThemePreference = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";

/** Must match the key read by public/theme-init.js (pre-paint, CSP-safe). */
export const THEME_STORAGE_KEY = "mystore:theme";

const LIGHT_THEME_COLOR = "#ffffff";
const DARK_THEME_COLOR = "#0b0f17";

const listeners = new Set<() => void>();

function isPreference(value: unknown): value is ThemePreference {
  return value === "light" || value === "dark" || value === "system";
}

function prefersDark(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

export function readThemePreference(): ThemePreference {
  try {
    if (typeof localStorage === "undefined") return "system";
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    return isPreference(raw) ? raw : "system";
  } catch {
    // Private mode / storage disabled: fall back to the device setting.
    return "system";
  }
}

export function resolveTheme(preference: ThemePreference): ResolvedTheme {
  if (preference === "light" || preference === "dark") return preference;
  return prefersDark() ? "dark" : "light";
}

function updateThemeColor(theme: ResolvedTheme): void {
  if (typeof document === "undefined") return;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute("content", theme === "dark" ? DARK_THEME_COLOR : LIGHT_THEME_COLOR);
  }
}

function computeSnapshot(): string {
  const preference = readThemePreference();
  return `${preference}:${resolveTheme(preference)}`;
}

let snapshot = computeSnapshot();

export function applyTheme(preference: ThemePreference = readThemePreference()): ResolvedTheme {
  const theme = resolveTheme(preference);
  if (typeof document !== "undefined") {
    const root = document.documentElement;
    root.dataset.theme = theme;
    root.style.colorScheme = theme;
    updateThemeColor(theme);
  }
  snapshot = `${preference}:${theme}`;
  return theme;
}

function emit(): void {
  for (const listener of listeners) listener();
}

export function setThemePreference(preference: ThemePreference): void {
  if (!isPreference(preference)) return;
  try {
    localStorage.setItem(THEME_STORAGE_KEY, preference);
  } catch {
    // Storage unavailable: the choice still applies for this page view.
  }
  applyTheme(preference);
  emit();
}

function subscribeTheme(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getThemeSnapshot(): string {
  return snapshot;
}

let initialized = false;

/**
 * Applies the saved/system theme and keeps it in sync with OS preference
 * changes (while on "system") and with other tabs. Idempotent.
 */
export function initTheme(): void {
  if (initialized) return;
  initialized = true;
  applyTheme();
  if (typeof window === "undefined") return;
  if (typeof window.matchMedia === "function") {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    media.addEventListener?.("change", () => {
      if (readThemePreference() === "system") {
        applyTheme("system");
        emit();
      }
    });
  }
  window.addEventListener("storage", (event) => {
    if (event.key !== null && event.key !== THEME_STORAGE_KEY) return;
    applyTheme();
    emit();
  });
}

export function useTheme(): {
  preference: ThemePreference;
  resolved: ResolvedTheme;
  setPreference: (preference: ThemePreference) => void;
} {
  const value = useSyncExternalStore(
    subscribeTheme,
    getThemeSnapshot,
    (): string => "system:light",
  );
  const [rawPreference, rawResolved] = value.split(":");
  const preference: ThemePreference = isPreference(rawPreference) ? rawPreference : "system";
  const resolved: ResolvedTheme = rawResolved === "dark" ? "dark" : "light";
  return {
    preference,
    resolved,
    setPreference: setThemePreference,
  };
}
