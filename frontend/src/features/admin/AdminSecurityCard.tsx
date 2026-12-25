import { useState } from "react";

import { api, errorMessage } from "../../api/client";
import { useAuth } from "../../auth/AuthProvider";
import { ConfirmButton } from "../../components/ui/ConfirmButton";
import { PasswordInput, TextInput } from "../../components/ui/Field";
import { AdminCard } from "./adminUi";

/** MFA status for the signed-in founder, with a guarded disable flow. */
export function AdminSecurityCard() {
  const { user, reload } = useAuth();
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  if (!user?.mfa_enabled) return null;

  const disable = async () => {
    setBusy(true);
    setError("");
    try {
      const { error: requestError } = await api.POST("/api/v1/auth/mfa/disable", {
        body: { code: code.trim(), password: password || null },
      });
      if (requestError) throw requestError;
      setCode("");
      setPassword("");
      await reload();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AdminCard title="Security" hint="two-factor is on">
      <p className="text-[13px] text-ink-secondary">
        This account unlocks the console with Google Authenticator. Keep the recovery
        codes somewhere safe.
      </p>
      <details className="mt-2 text-[13px]">
        <summary className="cursor-pointer text-ink-muted">Turn off two-factor</summary>
        <div className="mt-2 space-y-2">
          <p className="text-[12px] text-attention-700">
            The console will ask you to set it up again before you can use it.
          </p>
          <TextInput
            label="Authenticator or recovery code"
            inputMode="numeric"
            autoComplete="one-time-code"
            value={code}
            onChange={(event) => setCode(event.target.value)}
          />
          <PasswordInput
            label="Your password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
          {error ? (
            <p role="alert" className="spatial-banner rounded-xl bg-danger-50 border-danger-200 px-3 py-2 text-[13px] text-danger-700">
              {error}
            </p>
          ) : null}
          <ConfirmButton
            className="w-full"
            variant="danger"
            confirmLabel="Tap again to turn off two-factor"
            disabled={!code.trim()}
            loading={busy}
            onConfirm={() => void disable()}
          >
            Turn off two-factor
          </ConfirmButton>
        </div>
      </details>
    </AdminCard>
  );
}
