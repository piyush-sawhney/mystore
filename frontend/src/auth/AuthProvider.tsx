import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";

import { api, refreshAccessToken, tokenStore } from "../api/client";
import { isStandalone } from "../lib/install";
import { wipeOfflineData } from "../offline/db";

export interface Membership {
  merchant_id: string;
  slug: string;
  display_name: string;
  role: string;
  status: string;
  permissions: string[];
}

export interface AuthUser {
  id: string;
  full_name: string;
  email: string | null;
  email_verified: boolean;
  is_platform_admin: boolean;
  mfa_enabled: boolean;
  has_passkey: boolean;
  session_mfa_verified: boolean;
}

export interface SignInResult {
  mfaRequired: boolean;
  challengeToken: string | null;
}

interface AuthContextValue {
  user: AuthUser | null;
  memberships: Membership[];
  merchantId: string | null;
  membership: Membership | null;
  loading: boolean;
  signIn: (email: string, password: string) => Promise<SignInResult>;
  verifyMfa: (challengeToken: string, code: string) => Promise<void>;
  register: (input: {
    email: string;
    password: string;
    full_name: string;
    phone?: string;
    accepted_terms_version?: string;
    accepted_privacy_version?: string;
  }) => Promise<void>;
  signOut: () => Promise<void>;
  switchMerchant: (merchantId: string) => void;
  reload: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const MERCHANT_KEY = "mystore.current_merchant";
const ME_SNAPSHOT_KEY = "mystore.me_snapshot";

interface MeSnapshot {
  user: AuthUser;
  memberships: Membership[];
}

/** Last successful `/auth/me`, kept so an offline reload can restore the
 * signed-in shell instead of bouncing the merchant into the guest counter. */
function readMeSnapshot(): MeSnapshot | null {
  try {
    const raw = localStorage.getItem(ME_SNAPSHOT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as MeSnapshot;
    if (!parsed?.user?.id || !Array.isArray(parsed.memberships)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeMeSnapshot(snapshot: MeSnapshot): void {
  try {
    localStorage.setItem(ME_SNAPSHOT_KEY, JSON.stringify(snapshot));
  } catch {
    /* storage unavailable (private mode): session just isn't cached */
  }
}

function clearMeSnapshot(): void {
  try {
    localStorage.removeItem(ME_SNAPSHOT_KEY);
  } catch {
    /* storage unavailable (private mode) */
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [memberships, setMemberships] = useState<Membership[]>([]);
  const [merchantId, setMerchantId] = useState<string | null>(
    () => localStorage.getItem(MERCHANT_KEY),
  );
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    const applySession = (nextUser: AuthUser, list: Membership[]) => {
      setUser(nextUser);
      setMemberships(list);
      setMerchantId((current) => {
        const valid = list.find((membership) => membership.merchant_id === current);
        const next = valid?.merchant_id ?? list[0]?.merchant_id ?? null;
        if (next) localStorage.setItem(MERCHANT_KEY, next);
        return next;
      });
    };
    // Keep the token and restore the last known session: a dropped
    // connection must not sign the merchant out or swap their shop for the
    // empty guest counter. The next successful reload (see the `online`
    // listener) replaces the snapshot.
    const restoreSnapshot = () => {
      const snapshot = readMeSnapshot();
      if (snapshot) {
        applySession(snapshot.user, snapshot.memberships);
      } else {
        setUser(null);
        setMemberships([]);
      }
    };
    if (!tokenStore.isAuthenticated()) {
      // An installed app can share the HttpOnly refresh cookie with the
      // browser but not its localStorage access token. Try the cookie before
      // treating the app as signed out; a plain guest visit skips the request.
      if (!isStandalone() && readMeSnapshot() === null) {
        clearMeSnapshot();
        setUser(null);
        setMemberships([]);
        setLoading(false);
        return;
      }
      const refreshed = await refreshAccessToken();
      if (!tokenStore.isAuthenticated()) {
        if (refreshed === "offline") {
          restoreSnapshot();
        } else {
          clearMeSnapshot();
          setUser(null);
          setMemberships([]);
        }
        setLoading(false);
        return;
      }
    }
    try {
      const { data, response } = await api.GET("/api/v1/auth/me");
      if (data) {
        const nextUser: AuthUser = {
          ...(data.user as Omit<AuthUser, "session_mfa_verified">),
          session_mfa_verified: Boolean(data.session_mfa_verified),
        };
        const list = data.memberships as Membership[];
        writeMeSnapshot({ user: nextUser, memberships: list });
        applySession(nextUser, list);
      } else if (response?.status === 401) {
        // The auth middleware already tried the refresh cookie and it failed:
        // the session really is invalid, online or not.
        tokenStore.clear();
        clearMeSnapshot();
        setUser(null);
        setMemberships([]);
      } else {
        // A server error reply (e.g. 5xx): same treatment as offline.
        restoreSnapshot();
      }
    } catch {
      // Network failure: openapi-fetch rethrows the fetch TypeError (the
      // client has no `onError` middleware), so this is not a server reply.
      restoreSnapshot();
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  useEffect(() => {
    const onOnline = () => {
      void reload();
    };
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [reload]);

  const signIn = useCallback(
    async (email: string, password: string): Promise<SignInResult> => {
      const { data, error } = await api.POST("/api/v1/auth/login", {
        body: { email, password, device_label: "PWA" },
      });
      if (error || !data) throw error ?? new Error("Sign in failed");
      if ("mfa_required" in data && data.mfa_required) {
        return { mfaRequired: true, challengeToken: data.challenge_token };
      }
      if (!("access_token" in data)) throw new Error("Sign in failed");
      tokenStore.set(data.access_token);
      await reload();
      return { mfaRequired: false, challengeToken: null };
    },
    [reload],
  );

  const verifyMfa = useCallback(
    async (challengeToken: string, code: string) => {
      const { data, error } = await api.POST("/api/v1/auth/mfa/verify", {
        body: { challenge_token: challengeToken, code, device_label: "PWA" },
      });
      if (error || !data) throw error ?? new Error("Invalid code");
      tokenStore.set(data.access_token);
      await reload();
    },
    [reload],
  );

  const register = useCallback(
    async (input: {
      email: string;
      password: string;
      full_name: string;
      phone?: string;
      accepted_terms_version?: string;
      accepted_privacy_version?: string;
    }) => {
      const { data, error } = await api.POST("/api/v1/auth/register", {
        body: { ...input, phone: input.phone || null },
      });
      if (error || !data) throw error ?? new Error("Sign up failed");
      tokenStore.set(data.access_token);
      await reload();
    },
    [reload],
  );

  const signOut = useCallback(async () => {
    try {
      await api.POST("/api/v1/auth/logout");
    } catch {
      /* offline logout still clears local state */
    }
    tokenStore.clear();
    clearMeSnapshot();
    localStorage.removeItem(MERCHANT_KEY);
    setUser(null);
    setMemberships([]);
    setMerchantId(null);
    await wipeOfflineData();
  }, []);

  const switchMerchant = useCallback((next: string) => {
    localStorage.setItem(MERCHANT_KEY, next);
    setMerchantId(next);
  }, []);

  const membership = useMemo(
    () => memberships.find((item) => item.merchant_id === merchantId) ?? null,
    [memberships, merchantId],
  );

  const value = useMemo(
    () => ({
      user,
      memberships,
      merchantId,
      membership,
      loading,
      signIn,
      verifyMfa,
      register,
      signOut,
      switchMerchant,
      reload,
    }),
    [user, memberships, merchantId, membership, loading, signIn, verifyMfa, register, signOut, switchMerchant, reload],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used inside <AuthProvider>");
  return context;
}
