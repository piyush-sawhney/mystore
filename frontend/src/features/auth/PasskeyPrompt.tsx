import { Fingerprint } from "lucide-react";
import { useEffect, useState } from "react";

import { errorMessage } from "../../api/client";
import { useAuth } from "../../auth/AuthProvider";
import { Button } from "../../components/ui/Button";
import { PasswordInput } from "../../components/ui/Field";
import {
  canRegisterPasskey,
  dismissPasskeyPrompt,
  PasskeyError,
  PASSKEY_PROMPT_RESET_EVENT,
  passkeyPromptDismissed,
  PASSKEY_SUPPORTED,
  registerPasskey,
} from "../../lib/passkey";

/**
 * Non-blocking invitation shown after a successful sign-in when the account
 * has no passkey yet. Dismissing it hides it for that account for 30 days,
 * not forever. Registering a passkey needs an authenticated session, so
 * this cannot live on the login form itself.
 */
export function PasskeyPrompt() {
  const { user, reload } = useAuth();
  const [available, setAvailable] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [password, setPassword] = useState("");
  const [needsPassword, setNeedsPassword] = useState(false);
  const [warn, setWarn] = useState("");

  useEffect(() => {
    let alive = true;
    void canRegisterPasskey().then((value) => {
      if (alive) setAvailable(value);
    });
    return () => {
      alive = false;
    };
  }, []);

  // Dismissal is per account and expires; recompute once the user is known.
  useEffect(() => {
    setDismissed(passkeyPromptDismissed(user?.id));
  }, [user?.id]);

  // Settings removing the last passkey resets the gate while we are mounted.
  useEffect(() => {
    const showAgain = () => setDismissed(false);
    window.addEventListener(PASSKEY_PROMPT_RESET_EVENT, showAgain);
    return () => window.removeEventListener(PASSKEY_PROMPT_RESET_EVENT, showAgain);
  }, []);

  if (!user || user.has_passkey || dismissed || !available || !PASSKEY_SUPPORTED) {
    return null;
  }

  const dismiss = () => {
    dismissPasskeyPrompt(user?.id);
    setDismissed(true);
  };

  const add = async () => {
    setBusy(true);
    setError("");
    setWarn("");
    try {
      await registerPasskey(undefined, needsPassword ? password : undefined);
      dismiss();
      await reload();
    } catch (err) {
      if (err instanceof PasskeyError && err.code === "STEPUP_PASSWORD_REQUIRED") {
        setNeedsPassword(true);
        setError("Enter your account password to confirm, then try again.");
      } else if (err instanceof PasskeyError && err.code === "STEPUP_REQUIRED") {
        setWarn(
          "Sign in again with two-factor authentication, then add a passkey from Settings > Security.",
        );
      } else if (err instanceof PasskeyError && err.code === "STEPUP_PASSWORD_UNAVAILABLE") {
        setWarn("Confirm with your authenticator code by signing in again, then add a passkey from Settings > Security.");
      } else {
        setError(errorMessage(err));
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-labelledby="passkey-prompt-title"
      className="fixed inset-x-3 bottom-20 z-50 mx-auto max-w-md spatial-card rounded-2xl p-4 shadow-e3 md:inset-x-auto md:right-6 md:bottom-6 md:w-96"
    >
      <div className="flex items-start gap-3">
        <span className="spatial-inset grid h-10 w-10 shrink-0 place-items-center rounded-full text-brand-700">
          <Fingerprint className="h-5 w-5" strokeWidth={1.75} />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id="passkey-prompt-title" className="text-[15px] font-semibold text-ink-primary">
            Sign in faster next time
          </h2>
          <p className="mt-0.5 text-[13px] text-ink-secondary">
            Add a passkey to sign in with your fingerprint, face or device PIN instead of
            typing a password. It also confirms UPI ID changes.
          </p>
          {warn ? (
            <p className="spatial-banner mt-2 rounded-xl bg-attention-50 border-attention-200 px-3 py-2 text-[13px] text-attention-700">
              {warn}
            </p>
          ) : null}
          {needsPassword ? (
            <div className="mt-3">
              <PasswordInput
                label="Account password"
                name="passkey_prompt_password"
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </div>
          ) : null}
          {error ? (
            <p role="alert" className="mt-2 text-[13px] text-danger-700">
              {error}
            </p>
          ) : null}
          <div className="mt-3 flex gap-2">
            <Button type="button" loading={busy} onClick={() => void add()}>
              Add passkey
            </Button>
            <Button type="button" variant="ghost" disabled={busy} onClick={dismiss}>
              Not now
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
