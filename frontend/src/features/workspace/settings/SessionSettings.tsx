import { useQuery, useQueryClient } from "@tanstack/react-query";
import { LogOut, Smartphone } from "lucide-react";
import { useState } from "react";

import { api, errorMessage } from "../../../api/client";
import { useAuth } from "../../../auth/AuthProvider";
import { Button } from "../../../components/ui/Button";
import { formatDateTime } from "../../../lib/utils";

interface SessionRow {
  id: string;
  device_label: string | null;
  mfa_verified: boolean;
  current: boolean;
  created_at: string | null;
  last_used_at: string | null;
  expires_at: string | null;
}

/** Active sign-in sessions for this account, with per-device and global revoke. */
export function SessionSettings() {
  const { signOut } = useAuth();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const sessions = useQuery({
    queryKey: ["auth-sessions"],
    queryFn: async () => {
      const { data, error: apiError } = await api.GET("/api/v1/auth/sessions");
      if (apiError || !data) throw apiError ?? new Error("Could not load sessions.");
      return (data.sessions ?? []) as SessionRow[];
    },
  });

  const revoke = async (id: string) => {
    setBusy(id);
    setError("");
    setNotice("");
    try {
      const { error: apiError } = await api.DELETE("/api/v1/auth/sessions/{session_id}", {
        params: { path: { session_id: id } },
      });
      if (apiError) throw apiError;
      setNotice("Session signed out.");
      await queryClient.invalidateQueries({ queryKey: ["auth-sessions"] });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const revokeAll = async () => {
    setBusy("all");
    setError("");
    setNotice("");
    try {
      const { error: apiError } = await api.POST("/api/v1/auth/logout-all");
      if (apiError) throw apiError;
      setNotice("Signed out from all devices.");
      await signOut();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const rows = sessions.data ?? [];

  return (
    <div className="space-y-3">
      <p className="text-[13px] text-ink-secondary">
        Devices currently signed in to this account. Sign out any device you no longer use.
      </p>
      {error ? (
        <p role="alert" className="spatial-banner rounded-xl bg-danger-50 border-danger-200 px-3 py-2 text-[13px] text-danger-700">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p className="spatial-banner rounded-xl bg-positive-50 border-positive-200 px-3 py-2 text-[13px] text-positive-700">
          {notice}
        </p>
      ) : null}
      {rows.length > 0 ? (
        <ul className="space-y-2">
          {rows.map((row) => (
            <li
              key={row.id}
              className="spatial-card flex items-center gap-2 rounded-xl px-3 py-2"
            >
              <Smartphone className="h-4 w-4 shrink-0 text-ink-muted" />
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2 text-[14px] text-ink-primary">
                  <span className="truncate">{row.device_label || "Signed-in device"}</span>
                  {row.current ? (
                    <span className="shrink-0 rounded-full bg-brand-50 px-2 py-0.5 text-[11px] font-medium text-brand-700">
                      This device
                    </span>
                  ) : null}
                </span>
                <span className="block text-[12px] text-ink-muted">
                  {row.last_used_at ? `Last used ${formatDateTime(new Date(row.last_used_at))}` : "Active"}
                  {row.created_at
                    ? ` · signed in ${formatDateTime(new Date(row.created_at))}`
                    : ""}
                </span>
              </span>
              <button
                type="button"
                aria-label={row.current ? "Sign out this device" : "Sign out this device remotely"}
                disabled={busy !== null}
                onClick={() => void (row.current ? signOut() : revoke(row.id))}
                className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-ink-secondary hover:bg-surface-subtle disabled:opacity-60"
              >
                <LogOut className="h-4 w-4" />
              </button>
            </li>
          ))}
        </ul>
      ) : sessions.isLoading ? (
        <p className="text-[13px] text-ink-muted">Loading sessions…</p>
      ) : null}
      <Button
        type="button"
        variant="ghost"
        disabled={busy !== null}
        loading={busy === "all"}
        onClick={() => void revokeAll()}
      >
        Sign out from all devices
      </Button>
    </div>
  );
}
