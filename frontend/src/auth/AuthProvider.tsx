import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";

import { api, tokenStore } from "../api/client";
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

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [memberships, setMemberships] = useState<Membership[]>([]);
  const [merchantId, setMerchantId] = useState<string | null>(
    () => localStorage.getItem(MERCHANT_KEY),
  );
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    if (!tokenStore.isAuthenticated()) {
      setUser(null);
      setMemberships([]);
      setLoading(false);
      return;
    }
    const { data, error } = await api.GET("/api/v1/auth/me");
    if (error || !data) {
      tokenStore.clear();
      setUser(null);
      setMemberships([]);
    } else {
      setUser({
        ...(data.user as Omit<AuthUser, "session_mfa_verified">),
        session_mfa_verified: Boolean(data.session_mfa_verified),
      });
      const list = data.memberships as Membership[];
      setMemberships(list);
      setMerchantId((current) => {
        const valid = list.find((membership) => membership.merchant_id === current);
        const next = valid?.merchant_id ?? list[0]?.merchant_id ?? null;
        if (next) localStorage.setItem(MERCHANT_KEY, next);
        return next;
      });
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void reload();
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
      tokenStore.set(data.access_token, data.refresh_token);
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
      tokenStore.set(data.access_token, data.refresh_token);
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
      tokenStore.set(data.access_token, data.refresh_token);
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
