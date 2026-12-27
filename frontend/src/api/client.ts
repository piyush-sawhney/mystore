import createClient, { type Middleware } from "openapi-fetch";

import { configValue } from "../lib/runtime-config";
import type { paths } from "./schema";

const ACCESS_KEY = "mystore.access_token";
// Older builds kept the 30-day refresh token in localStorage. It now lives in
// an HttpOnly cookie (`mystore_refresh`) so page JavaScript can never read it.
const LEGACY_REFRESH_KEY = "mystore.refresh_token";
try {
  localStorage.removeItem(LEGACY_REFRESH_KEY);
} catch {
  /* storage unavailable (private mode) */
}

type Listener = () => void;

let tokenVersion = 0;
const listeners = new Set<Listener>();

function emit(): void {
  for (const listener of listeners) listener();
}

export const tokenStore = {
  get access(): string | null {
    return localStorage.getItem(ACCESS_KEY);
  },
  set(access: string): void {
    localStorage.setItem(ACCESS_KEY, access);
    tokenVersion += 1;
    emit();
  },
  clear(): void {
    localStorage.removeItem(ACCESS_KEY);
    tokenVersion += 1;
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

export const api = createClient<paths>({
  baseUrl,
  // The refresh token rides in an HttpOnly cookie; keep sending/storing it
  // even when the API lives on a separate origin (runtime `apiBase`).
  credentials: "include",
});

export type RefreshResult = "ok" | "invalid" | "offline";
let refreshing: Promise<RefreshResult> | null = null;

/**
 * Exchange the HttpOnly refresh cookie for a fresh access token. Used both
 * when an API call gets a 401 and when an installed app starts with the
 * cookie but without the browser's localStorage access token.
 */
export function refreshAccessToken(): Promise<RefreshResult> {
  if (refreshing) return refreshing;
  const startVersion = tokenVersion;
  const startToken = tokenStore.access;
  const unchanged = () =>
    tokenVersion === startVersion && tokenStore.access === startToken;
  const finish = (): RefreshResult =>
    tokenStore.isAuthenticated() ? "ok" : "invalid";
  refreshing = fetch(`${baseUrl}/api/v1/auth/refresh`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  })
    .then(async (response) => {
      if (!response.ok) {
        if (unchanged()) tokenStore.clear();
        return finish();
      }
      const data = (await response.json()) as { access_token?: string };
      if (!data.access_token) {
        if (unchanged()) tokenStore.clear();
        return finish();
      }
      // A newer login/logout, here or in another tab, wins over this refresh.
      if (unchanged()) tokenStore.set(data.access_token);
      return finish();
    })
    .catch(() =>
      tokenVersion === startVersion
        ? "offline"
        : tokenStore.isAuthenticated()
          ? "ok"
          : "invalid",
    )
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

/**
 * Fold the response's X-Request-ID into the problem body so error text can
 * quote a reference support can look up in server logs. The typed client
 * only exposes the parsed body, never response headers.
 */
async function withRequestId(response: Response): Promise<Response> {
  const requestId = response.headers.get("x-request-id");
  if (response.ok || !requestId) return response;
  try {
    const body = (await response.clone().json()) as Record<string, unknown>;
    if (!body || typeof body !== "object" || "request_id" in body) return response;
    const headers = new Headers(response.headers);
    headers.delete("content-length"); // body grew: never reuse the stale length
    return new Response(JSON.stringify({ ...body, request_id: requestId }), {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  } catch {
    return response;
  }
}

const authMiddleware: Middleware = {
  onRequest({ request }) {
    const token = tokenStore.access;
    if (token) request.headers.set("Authorization", `Bearer ${token}`);
    return request;
  },
  async onResponse({ request, response }) {
    if (response.status !== 401 || request.headers.has("x-retried")) {
      return withRequestId(response);
    }
    if ((await refreshAccessToken()) !== "ok") return withRequestId(response);
    const retry = request.clone();
    retry.headers.set("Authorization", `Bearer ${tokenStore.access}`);
    retry.headers.set("x-retried", "1");
    return withRequestId(await fetch(retry));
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
  request_id?: string;
  [key: string]: unknown;
}

export function problemFrom(error: unknown): Problem {
  if (error && typeof error === "object") return error as Problem;
  return { title: "Something went wrong", detail: String(error ?? "") };
}

export function errorMessage(error: unknown): string {
  // Network failures never reach the API: name the actual problem (and the
  // fix) instead of the generic server-error text.
  if (
    error instanceof TypeError ||
    (error instanceof DOMException && error.name === "AbortError")
  ) {
    return "Couldn't reach the server — check your connection and try again.";
  }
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
  if (problem.detail || problem.title) {
    const text = problem.detail || problem.title || "";
    // Server faults intentionally hide internals; say what to do next and
    // quote the request id so support can find the exact failure in logs.
    if (typeof problem.status === "number" && problem.status >= 500) {
      const ref =
        typeof problem.request_id === "string" && problem.request_id
          ? ` (reference ${problem.request_id})`
          : "";
      return `${text} Try again in a moment; if it keeps happening, contact support${ref}.`;
    }
    return text;
  }
  // Plain Errors thrown locally (e.g. "Add at least one item") carry their
  // own actionable message — surface it instead of masking it as a fault.
  if (error instanceof Error && error.message) return error.message;
  return "Something went wrong. Please retry.";
}
