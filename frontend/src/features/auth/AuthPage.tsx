import { useEffect, useRef, useState } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";

import { errorMessage } from "../../api/client";
import { useAuth } from "../../auth/AuthProvider";
import { Button } from "../../components/ui/Button";
import { PasswordInput, TextInput } from "../../components/ui/Field";
import { copy } from "../../lib/copy";
import { loginWithPasskey, PASSKEY_SUPPORTED } from "../../lib/passkey";
import { LEGAL_DOC_VERSION } from "../../lib/legal";
import { GoogleButton, GOOGLE_LOGIN_ENABLED } from "./GoogleButton";
import { PasskeyButton } from "./PasskeyButton";

export function AuthPage() {
  const { user, merchantId, signIn, verifyMfa, register, reload } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  // /login and /signup are canonical: the toggle navigates instead of
  // swapping a local mode, so a "Create a shop" link always lands on signup.
  const mode: "login" | "register" = location.pathname.startsWith("/signup")
    ? "register"
    : "login";
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [form, setForm] = useState({ full_name: "", email: "", password: "" });
  const [accepted, setAccepted] = useState(false);
  // Set after a correct password when the account has an authenticator.
  const [challenge, setChallenge] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const setMode = (next: "login" | "register") => {
    setError("");
    navigate(next === "register" ? "/signup" : "/login");
  };

  // Switching between sign-up and sign-in (including browser back/forward)
  // starts clean; a sign-up error must not follow the user to sign-in.
  useEffect(() => {
    setError("");
  }, [mode]);

  // Conditional-mediation passkey: the OS offers the passkey inline in the
  // email field (best practice: passkey-first, zero typing). One pending
  // conditional request at a time; aborted by the explicit button, a
  // password submit, an MFA challenge, or unmount. Abort/cancel/unsupported
  // are silent — the button and password paths remain.
  const conditionalAbort = useRef<AbortController | null>(null);
  const abortConditional = () => {
    conditionalAbort.current?.abort();
    conditionalAbort.current = null;
  };

  useEffect(() => {
    if (mode !== "login" || challenge || !PASSKEY_SUPPORTED) return;
    const controller = new AbortController();
    conditionalAbort.current = controller;
    let alive = true;
    loginWithPasskey({ mediation: "conditional", signal: controller.signal })
      .then(async (result) => {
        if (!alive || controller.signal.aborted) return;
        if (result.mfaRequired && result.challengeToken) {
          setChallenge(result.challengeToken);
          return;
        }
        await reload();
        if (alive) navigate("/app", { replace: true });
      })
      .catch(() => {
        // Aborted, dismissed, or unsupported: conditional mediation is
        // ambient — never surface its outcome as an error.
      });
    return () => {
      alive = false;
      controller.abort();
      if (conditionalAbort.current === controller) conditionalAbort.current = null;
    };
    // reload/navigate are stable auth/router handles; mode+challenge drive it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, challenge]);

  if (user) return <Navigate to={merchantId ? "/app" : "/onboarding"} replace />;

  const update = (key: keyof typeof form) => (event: React.ChangeEvent<HTMLInputElement>) =>
    setForm((current) => ({ ...current, [key]: event.target.value }));

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    abortConditional();
    setBusy(true);
    setError("");
    try {
      if (mode === "login") {
        const result = await signIn(form.email, form.password);
        if (result.mfaRequired && result.challengeToken) {
          setChallenge(result.challengeToken);
          return;
        }
      } else {
        if (!accepted) {
          setError("Please accept the Terms and Privacy Policy.");
          return;
        }
        await register({
          email: form.email,
          password: form.password,
          full_name: form.full_name,
          accepted_terms_version: LEGAL_DOC_VERSION,
          accepted_privacy_version: LEGAL_DOC_VERSION,
        });
      }
      navigate("/app", { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const submitCode = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!challenge) return;
    setBusy(true);
    setError("");
    try {
      await verifyMfa(challenge, code.trim());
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
        <div className="spatial-key spatial-key-primary mx-auto mb-3 grid h-14 w-14 place-items-center rounded-2xl text-xl font-semibold">
          ₹
        </div>
        <h1 className="spatial-title text-xl font-semibold text-ink-primary">{copy.appName}</h1>
        <p className="mt-1 text-[15px] text-ink-secondary">{copy.tagline}</p>
      </div>

      {challenge ? (
        <form
          onSubmit={submitCode}
          className="w-full max-w-sm spatial-card rounded-2xl p-5 shadow-e3"
        >
          <h2 className="spatial-title mb-1 text-base font-semibold text-ink-primary">Two-factor check</h2>
          <p className="mb-4 text-[13px] text-ink-secondary">
            Enter the 6-digit code from Google Authenticator, or one of your recovery
            codes.
          </p>
          <TextInput
            label="Code"
            name="mfa_code"
            autoFocus
            autoComplete="one-time-code"
            inputMode="numeric"
            placeholder="123 456"
            value={code}
            onChange={(event) => setCode(event.target.value)}
            required
          />
          {error ? (
            <p
              role="alert"
              className="spatial-banner mt-3 rounded-xl bg-danger-50 border-danger-200 px-3 py-2 text-[13px] text-danger-700"
            >
              {error}
            </p>
          ) : null}
          <Button type="submit" size="lg" className="mt-4 w-full" loading={busy}>
            Verify
          </Button>
          <Button
            type="button"
            variant="ghost"
            className="mt-2 w-full"
            onClick={() => {
              setChallenge(null);
              setCode("");
              setError("");
            }}
          >
            Back to sign in
          </Button>
        </form>
      ) : (
      <form
        onSubmit={submit}
        className="w-full max-w-sm spatial-card rounded-2xl p-5 shadow-e3"
      >
        <h2 className="mb-4 text-base font-semibold">
          {mode === "login" ? "Welcome back" : "Create your shop"}
        </h2>

        {mode === "login" && (
          <div className="mb-4">
            <PasskeyButton
              onBeforeRun={abortConditional}
              onDone={() => {
                void reload().then(() => navigate("/app", { replace: true }));
              }}
              onMfaChallenge={setChallenge}
            />
          </div>
        )}

        {/* On phones Google is the one-tap path; email is the fallback. */}
        {mode === "login" && GOOGLE_LOGIN_ENABLED && (
          <>
            <GoogleButton
              onDone={() => {
                void reload().then(() => navigate("/app", { replace: true }));
              }}
              onMfaChallenge={setChallenge}
              />
            <div className="my-4 flex items-center gap-3 text-xs text-ink-muted">
              <span className="h-px flex-1 bg-border-subtle" /> or use email{" "}
              <span className="h-px flex-1 bg-border-subtle" />
            </div>
          </>
        )}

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
            autoComplete={mode === "login" ? "username webauthn" : "email"}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            autoFocus={mode === "register"}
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
            <>
              <label className="flex items-start gap-2 text-[13px] text-ink-secondary">
                <input
                  type="checkbox"
                  checked={accepted}
                  onChange={(event) => setAccepted(event.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-[var(--color-brand-600)]"
                />
                <span>
                  I agree to the{" "}
                  <Link to="/terms" className="text-brand-600 underline">
                    Terms of Service
                  </Link>{" "}
                  and{" "}
                  <Link to="/privacy" className="text-brand-600 underline">
                    Privacy Policy
                  </Link>
                  .
                </span>
              </label>
            </>
          )}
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
          {mode === "login" ? "Sign in" : "Create shop"}
        </Button>

        {mode === "login" ? (
          <p className="mt-3 text-right text-[13px]">
            <Link to="/forgot-password" className="font-medium text-brand-600 underline">
              Forgot password?
            </Link>
          </p>
        ) : null}

        {mode === "register" && GOOGLE_LOGIN_ENABLED && (
          <>
            <div className="my-4 flex items-center gap-3 text-xs text-ink-muted">
              <span className="h-px flex-1 bg-border-subtle" /> or{" "}
              <span className="h-px flex-1 bg-border-subtle" />
            </div>
            <GoogleButton
              onDone={() => {
                void reload().then(() => navigate("/app", { replace: true }));
              }}
              onMfaChallenge={setChallenge}
              />
          </>
        )}
        <Button
          type="button"
          variant="ghost"
          className="mt-2 w-full"
          onClick={() => setMode(mode === "login" ? "register" : "login")}
        >
          {mode === "login" ? "New here? Create your shop" : "Already have an account? Sign in"}
        </Button>
      </form>
      )}

      <p className="mt-5 text-center text-[13px] text-ink-secondary">
        Just exploring?{" "}
        <button
          className="font-medium text-brand-600 underline"
          onClick={() => navigate("/app")}
        >
          Use it without an account
        </button>
      </p>
      <p className="mt-3 text-center text-xs text-ink-muted">
        <Link to="/privacy" className="hover:text-ink-secondary">Privacy</Link>
        {" · "}
        <Link to="/terms" className="hover:text-ink-secondary">Terms</Link>
        {" · "}
        <Link to="/refund-policy" className="hover:text-ink-secondary">Refunds</Link>
        {" · "}
        <Link to="/contact" className="hover:text-ink-secondary">Contact</Link>
      </p>
    </div>
  );
}
