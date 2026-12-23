import { useState } from "react";
import { Link } from "react-router-dom";

import { api, errorMessage } from "../../api/client";
import { Button } from "../../components/ui/Button";
import { TextInput } from "../../components/ui/Field";

export function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const { error: apiError } = await api.POST("/api/v1/auth/password/forgot", {
        body: { email },
      });
      if (apiError) throw apiError;
      setSent(true);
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
        className="w-full max-w-sm rounded-2xl border border-border-subtle bg-surface p-5 shadow-card"
      >
        <h1 className="mb-1 text-base font-semibold">Reset your password</h1>
        <p className="mb-4 text-[13px] text-ink-secondary">
          Enter the email you use to sign in. We will send a 15-minute reset link.
        </p>
        {sent ? (
          <p className="rounded-xl bg-surface-subtle px-3 py-2 text-[13px] text-ink-secondary">
            If that email has an account, a reset link is on its way. Check your
            inbox and spam folder.
          </p>
        ) : (
          <>
            <TextInput
              label="Email"
              name="email"
              type="email"
              inputMode="email"
              autoComplete="email"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              autoFocus
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
            />
            {error ? (
              <p
                role="alert"
                className="mt-3 rounded-xl bg-danger-50 px-3 py-2 text-[13px] text-danger-700"
              >
                {error}
              </p>
            ) : null}
            <Button type="submit" size="lg" className="mt-4 w-full" loading={busy}>
              Send reset link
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
