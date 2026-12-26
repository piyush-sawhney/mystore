import { useState } from "react";
import { Fingerprint } from "lucide-react";

import { errorMessage } from "../../api/client";
import { loginWithPasskey, PASSKEY_SUPPORTED } from "../../lib/passkey";

/** Passkey sign-in button. Hidden when the browser has no WebAuthn support. */
export function PasskeyButton({
  onDone,
  onMfaChallenge,
  onBeforeRun,
}: {
  onDone: () => void;
  /** Called instead of onDone when the account also has an authenticator. */
  onMfaChallenge?: (challengeToken: string) => void;
  /** Abort any conditional-mediation prompt before this explicit one. */
  onBeforeRun?: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  if (!PASSKEY_SUPPORTED) return null;

  const run = async () => {
    onBeforeRun?.();
    setBusy(true);
    setError("");
    try {
      const result = await loginWithPasskey();
      if (result.mfaRequired && result.challengeToken) {
        onMfaChallenge?.(result.challengeToken);
        return;
      }
      onDone();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <button
        type="button"
        onClick={() => void run()}
        disabled={busy}
        className="spatial-key spatial-key-secondary flex h-11 w-full items-center justify-center gap-2 rounded-xl text-[15px] font-medium text-ink-primary outline-none focus-visible:ring-2 focus-visible:ring-brand-200 disabled:opacity-60"
      >
        <Fingerprint className="h-5 w-5" />
        {busy ? "Waiting for passkey…" : "Sign in with passkey"}
      </button>
      {error ? (
        <p role="alert" className="mt-2 text-[13px] text-danger-700">
          {error}
        </p>
      ) : null}
    </div>
  );
}
