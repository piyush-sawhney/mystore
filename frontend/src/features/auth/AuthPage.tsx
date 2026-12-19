import { useState } from "react";
import { Navigate, useNavigate } from "react-router-dom";

import { errorMessage } from "../../api/client";
import { useAuth } from "../../auth/AuthProvider";
import { Button } from "../../components/ui/Button";
import { PasswordInput, TextInput } from "../../components/ui/Field";
import { copy } from "../../lib/copy";
import { GoogleButton } from "./GoogleButton";

export function AuthPage() {
  const { user, merchantId, signIn, register, reload } = useAuth();
  const navigate = useNavigate();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [form, setForm] = useState({ full_name: "", email: "", password: "" });

  if (user) return <Navigate to={merchantId ? "/app" : "/onboarding"} replace />;

  const update = (key: keyof typeof form) => (event: React.ChangeEvent<HTMLInputElement>) =>
    setForm((current) => ({ ...current, [key]: event.target.value }));

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (mode === "login") await signIn(form.email, form.password);
      else
        await register({
          email: form.email,
          password: form.password,
          full_name: form.full_name,
        });
      navigate("/app", { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-canvas px-4 py-10">
      <div className="mb-6 text-center">
        <div className="mx-auto mb-3 grid h-14 w-14 place-items-center rounded-2xl bg-brand-600 text-xl font-semibold text-white">
          ₹
        </div>
        <h1 className="text-xl font-semibold tracking-tight">{copy.appName}</h1>
        <p className="mt-1 text-[15px] text-ink-secondary">{copy.tagline}</p>
      </div>

      <form
        onSubmit={submit}
        className="w-full max-w-sm rounded-2xl border border-border-subtle bg-surface p-5 shadow-card"
      >
        <h2 className="mb-4 text-base font-semibold">
          {mode === "login" ? "Welcome back" : "Create your shop"}
        </h2>
        <div className="space-y-3">
          {mode === "register" && (
            <TextInput
              label="Your name"
              name="full_name"
              autoComplete="name"
              value={form.full_name}
              onChange={update("full_name")}
              required
            />
          )}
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
            value={form.email}
            onChange={update("email")}
            required
          />
          <PasswordInput
            label="Password"
            name="password"
            autoComplete={mode === "login" ? "current-password" : "new-password"}
            value={form.password}
            onChange={update("password")}
            minLength={mode === "register" ? 8 : 1}
            required
          />
          {mode === "register" && (
            <p className="rounded-xl bg-surface-subtle px-3 py-2 text-[13px] text-ink-secondary">
              You'll add your shop's WhatsApp number in the next step.
            </p>
          )}
        </div>

        {error ? (
          <p
            role="alert"
            className="mt-3 rounded-xl bg-danger-50 px-3 py-2 text-[13px] text-danger-700"
          >
            {error}
          </p>
        ) : null}

        <Button type="submit" size="lg" className="mt-4 w-full" loading={busy}>
          {mode === "login" ? "Sign in" : "Create shop"}
        </Button>

        <div className="my-4 flex items-center gap-3 text-xs text-ink-muted">
          <span className="h-px flex-1 bg-border-subtle" /> or <span className="h-px flex-1 bg-border-subtle" />
        </div>
        <GoogleButton
          onDone={() => {
            void reload().then(() => navigate("/app", { replace: true }));
          }}
        />
        <Button
          type="button"
          variant="ghost"
          className="mt-2 w-full"
          onClick={() => setMode(mode === "login" ? "register" : "login")}
        >
          {mode === "login" ? "New here? Create your shop" : "Already have an account? Sign in"}
        </Button>
      </form>

      <p className="mt-5 text-center text-[13px] text-ink-secondary">
        Just exploring?{" "}
        <button
          className="font-medium text-brand-600 underline"
          onClick={() => navigate("/app")}
        >
          Use it without an account
        </button>
      </p>
    </div>
  );
}
