import createClient, { type Middleware } from "openapi-fetch";

import { configValue } from "../lib/runtime-config";
import type { paths } from "./schema";

const ACCESS_KEY = "mystore.access_token";
const REFRESH_KEY = "mystore.refresh_token";

type Listener = () => void;

const listeners = new Set<Listener>();

function emit(): void {
  for (const listener of listeners) listener();
}

export const tokenStore = {
  get access(): string | null {
    return localStorage.getItem(ACCESS_KEY);
  },
  get refresh(): string | null {
    return localStorage.getItem(REFRESH_KEY);
  },
  set(access: string, refresh?: string): void {
    localStorage.setItem(ACCESS_KEY, access);
    if (refresh) localStorage.setItem(REFRESH_KEY, refresh);
    emit();
  },
  clear(): void {
    localStorage.removeItem(ACCESS_KEY);
    localStorage.removeItem(REFRESH_KEY);
    emit();
  },
  subscribe(listener: Listener): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  isAuthenticated(): boolean {
    return Boolean(localStorage.getItem(ACCESS_KEY));
  },
};

const baseUrl = configValue(
  "apiBase",
  import.meta.env.VITE_API_BASE as string | undefined,
  "",
);

export const api = createClient<paths>({ baseUrl });

let refreshing: Promise<boolean> | null = null;

async function refreshTokens(): Promise<boolean> {
  const refresh = tokenStore.refresh;
  if (!refresh) return false;
  refreshing ??= fetch(`${baseUrl}/api/v1/auth/refresh`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ refresh_token: refresh }),
  })
    .then(async (response) => {
      if (!response.ok) {
        tokenStore.clear();
        return false;
      }
      const data = (await response.json()) as { access_token: string; refresh_token: string };
      tokenStore.set(data.access_token, data.refresh_token);
      return true;
    })
    .catch(() => false)
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

const authMiddleware: Middleware = {
  onRequest({ request }) {
    const token = tokenStore.access;
    if (token) request.headers.set("Authorization", `Bearer ${token}`);
    return request;
  },
  async onResponse({ request, response }) {
    if (response.status !== 401 || request.headers.has("x-retried")) return response;
    if (!(await refreshTokens())) return response;
    const retry = request.clone();
    retry.headers.set("Authorization", `Bearer ${tokenStore.access}`);
    retry.headers.set("x-retried", "1");
    return fetch(retry);
  },
};

api.use(authMiddleware);

/**
 * Headers for the presigned media PUT. Local-disk storage uploads through our
 * own API (relative URL), so it needs the bearer token; R2 uses its own
 * presigned URL and must not receive it.
 */
export function uploadHeaders(
  uploadUrl: string,
  headers: Record<string, string>,
): Record<string, string> {
  const next = { ...headers };
  if (uploadUrl.startsWith("/") && tokenStore.access) {
    next.Authorization = `Bearer ${tokenStore.access}`;
  }
  return next;
}

/** RFC 9457 problem document returned by the backend. */
export interface Problem {
  type?: string;
  title?: string;
  status?: number;
  detail?: string;
  code?: string;
  instance?: string;
  [key: string]: unknown;
}

export function problemFrom(error: unknown): Problem {
  if (error && typeof error === "object") return error as Problem;
  return { title: "Something went wrong", detail: String(error ?? "") };
}

export function errorMessage(error: unknown): string {
  const problem = problemFrom(error);
  // Validation problems carry per-field errors; surface the first one so the
  // merchant sees e.g. "content_length: Input should be less than or equal
  // to 204800" instead of only the generic heading.
  const fieldErrors = problem.errors;
  if (Array.isArray(fieldErrors) && fieldErrors.length > 0) {
    const first = fieldErrors[0] as { loc?: unknown; msg?: unknown };
    const loc = Array.isArray(first.loc)
      ? first.loc
          .filter((part) => part !== "body")
          .map(String)
          .join(" ")
      : "";
    const msg = typeof first.msg === "string" ? first.msg : "";
    if (msg) return loc ? `${loc}: ${msg}` : msg;
  }
  return problem.detail || problem.title || "Something went wrong. Please retry.";
}
