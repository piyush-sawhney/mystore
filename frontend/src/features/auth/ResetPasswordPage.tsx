import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { api, errorMessage } from "../../api/client";
import { Button } from "../../components/ui/Button";
import { PasswordInput } from "../../components/ui/Field";

export function ResetPasswordPage() {
  const [params] = useSearchParams();
  const token = params.get("token") ?? "";
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (password !== confirm) {
      setError("The two passwords do not match.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const { error: apiError } = await api.POST("/api/v1/auth/password/reset", {
        body: { token, new_password: password },
      });
      if (apiError) throw apiError;
      setDone(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-canvas px-4 py-10">
      <form
        onSubmit={submit}
        className="w-full max-w-sm spatial-card rounded-2xl p-5 shadow-e3"
      >
        <h1 className="mb-1 text-base font-semibold">Choose a new password</h1>
        {!token ? (
          <p className="spatial-banner mt-3 rounded-xl bg-danger-50 border-danger-200 px-3 py-2 text-[13px] text-danger-700">
            This reset link is missing its token. Request a new link.
          </p>
        ) : done ? (
          <p className="mt-3 spatial-inset rounded-xl px-3 py-2 text-[13px] text-ink-secondary">
            Password updated. You can now sign in with the new password.
          </p>
        ) : (
          <>
            <p className="mb-4 text-[13px] text-ink-secondary">
              For your safety every other device will be signed out.
            </p>
            <div className="space-y-3">
              <PasswordInput
                label="New password"
                name="new_password"
                autoComplete="new-password"
                minLength={8}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
              />
              <PasswordInput
                label="Confirm password"
                name="confirm_password"
                autoComplete="new-password"
                minLength={8}
                value={confirm}
                onChange={(event) => setConfirm(event.target.value)}
                required
              />
            </div>
            {error ? (
              <p
                role="alert"
                className="spatial-banner mt-3 rounded-xl bg-danger-50 border-danger-200 px-3 py-2 text-[13px] text-danger-700"
              >
                {error}
              </p>
            ) : null}
            <Button type="submit" size="lg" className="mt-4 w-full" loading={busy}>
              Update password
            </Button>
          </>
        )}
        <p className="mt-4 text-center text-[13px] text-ink-secondary">
          <Link to="/login" className="font-medium text-brand-600 underline">
            Back to sign in
          </Link>
        </p>
      </form>
    </div>
  );
}
