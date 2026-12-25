import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Fingerprint, Trash2 } from "lucide-react";

import { api, errorMessage } from "../../../api/client";
import { Button } from "../../../components/ui/Button";
import { PasswordInput, TextInput } from "../../../components/ui/Field";
import { PASSKEY_SUPPORTED, PasskeyError, registerPasskey } from "../../../lib/passkey";

/** Passkey management for the signed-in owner (account-level, not shop-level). */
export function PasskeySettings() {
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [needsPassword, setNeedsPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const credentials = useQuery({
    queryKey: ["passkeys"],
    queryFn: async () => {
      const { data, error: apiError } = await api.GET("/api/v1/auth/passkey/credentials");
      if (apiError || !data) throw apiError ?? new Error("Could not load passkeys.");
      return data.credentials;
    },
  });

  if (!PASSKEY_SUPPORTED) return null;

  const add = async () => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await registerPasskey(
        name.trim() || undefined,
        needsPassword ? password : undefined,
      );
      setName("");
      setPassword("");
      setNeedsPassword(false);
      setNotice("Passkey added. You can sign in or confirm UPI changes with it.");
      await queryClient.invalidateQueries({ queryKey: ["passkeys"] });
    } catch (err) {
      if (err instanceof PasskeyError && err.code === "STEPUP_PASSWORD_REQUIRED") {
        setNeedsPassword(true);
        setError("Enter your account password to confirm, then try again.");
      } else if (err instanceof PasskeyError && err.code === "STEPUP_PASSWORD_UNAVAILABLE") {
        setError("Confirm with your authenticator code by signing in again, then add a passkey.");
      } else if (err instanceof PasskeyError && err.code === "STEPUP_REQUIRED") {
        setError("Sign in again to confirm it's you, then add a passkey.");
      } else {
        setError(errorMessage(err));
      }
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: string) => {
    setBusy(true);
    setError("");
    try {
      const { error: apiError } = await api.DELETE("/api/v1/auth/passkey/credentials/{passkey_id}", {
        params: { path: { passkey_id: id } },
      });
      if (apiError) throw apiError;
      await queryClient.invalidateQueries({ queryKey: ["passkeys"] });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const rows = credentials.data ?? [];

  return (
    <div className="space-y-3">
      <p className="text-[13px] text-ink-secondary">
        A passkey (face, fingerprint or device PIN) signs you in without a
        password on this device, and confirms UPI ID changes.
      </p>
      {error ? (
        <p role="alert" className="spatial-banner rounded-xl bg-danger-50 border-danger-200 px-3 py-2 text-[13px] text-danger-700">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p className="spatial-banner rounded-xl bg-positive-50 border-positive-200 px-3 py-2 text-[13px] text-positive-700">{notice}</p>
      ) : null}
      {rows.length > 0 ? (
        <ul className="space-y-2">
          {rows.map((row) => (
            <li
              key={row.id}
              className="spatial-card flex items-center gap-2 rounded-xl px-3 py-2"
            >
              <Fingerprint className="h-4 w-4 shrink-0 text-ink-muted" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[14px] text-ink-primary">
                  {row.name || "Passkey"}
                </span>
                <span className="block text-[12px] text-ink-muted">
                  Added {new Date(String(row.created_at)).toLocaleDateString()}
                  {row.last_used_at
                    ? ` · last used ${new Date(String(row.last_used_at)).toLocaleDateString()}`
                    : ""}
                </span>
              </span>
              <button
                type="button"
                aria-label="Remove passkey"
                disabled={busy}
                onClick={() => void remove(row.id)}
                className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-ink-secondary hover:bg-surface-subtle disabled:opacity-60"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="space-y-3">
        <TextInput
          label="Name (optional)"
          placeholder="This phone"
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        {needsPassword ? (
          <PasswordInput
            label="Account password"
            name="passkey_password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        ) : null}
        <Button type="button" disabled={busy} loading={busy} onClick={() => void add()}>
          Add passkey
        </Button>
      </div>
    </div>
  );
}
