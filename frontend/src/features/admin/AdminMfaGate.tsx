import { QRCodeSVG } from "qrcode.react";
import { ShieldCheck } from "lucide-react";
import { useState, type ReactNode } from "react";

import { api, errorMessage } from "../../api/client";
import { useAuth } from "../../auth/AuthProvider";
import { Button } from "../../components/ui/Button";
import { PasswordInput, TextInput } from "../../components/ui/Field";
import { useCopy } from "../../lib/useCopy";

interface SetupData {
  secret: string;
  otpauth_uri: string;
}

/**
 * Second-factor gate for the founder console. The API enforces the same rule
 * (`ADMIN_MFA_REQUIRED`); this screen only makes the requirement usable:
 * enroll Google Authenticator, or sign in again if this session predates it.
 */
export function AdminMfaGate({ children }: { children: ReactNode }) {
  const { user, reload, signOut } = useAuth();
  if (!user) return null;
  if (!user.mfa_enabled) return <MfaSetup onDone={() => void reload()} />;
  if (!user.session_mfa_verified) {
    return (
      <MfaPage title="One more step" subtitle="This session has not passed two-factor yet.">
        <p className="text-[14px] text-ink-secondary">
          Sign out and sign in again with your Google Authenticator code (or a recovery
          code) to open the console.
        </p>
        <Button className="mt-4 w-full" onClick={() => void signOut()}>
          Sign out
        </Button>
      </MfaPage>
    );
  }
  return <>{children}</>;
}

function MfaPage({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-canvas px-4 py-10">
      <div className="w-full max-w-md spatial-card rounded-2xl p-5 shadow-e3">
        <span className="mb-3 grid h-11 w-11 place-items-center rounded-full bg-brand-50 text-brand-700">
          <ShieldCheck className="h-5 w-5" />
        </span>
        <h1 className="spatial-title text-lg font-semibold">{title}</h1>
        {subtitle ? <p className="mb-3 text-[13px] text-ink-secondary">{subtitle}</p> : null}
        {children}
      </div>
    </div>
  );
}

function MfaSetup({ onDone }: { onDone: () => void }) {
  const [setup, setSetup] = useState<SetupData | null>(null);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { copied, copy } = useCopy();

  const start = async () => {
    setBusy(true);
    setError("");
    try {
      const { data, error: requestError } = await api.POST("/api/v1/auth/mfa/setup");
      if (requestError || !data) throw requestError ?? new Error("Setup failed");
      setSetup(data as SetupData);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const enable = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const { data, error: requestError } = await api.POST("/api/v1/auth/mfa/enable", {
        body: { code: code.trim(), password: password || null },
      });
      if (requestError || !data) throw requestError ?? new Error("Could not enable");
      setRecoveryCodes((data as { recovery_codes: string[] }).recovery_codes);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  if (recoveryCodes) {
    return (
      <MfaPage
        title="Recovery codes"
        subtitle="Save these somewhere safe. Each one works once if you lose your phone."
      >
        <pre className="grid grid-cols-2 gap-1 spatial-inset rounded-xl p-3 font-mono text-[13px]">
          {recoveryCodes.map((entry) => (
            <span key={entry}>{entry}</span>
          ))}
        </pre>
        <p className="mt-2 text-[12px] text-attention-700">
          They won't be shown again.
        </p>
        <div className="mt-4 flex gap-2">
          <Button
            variant="secondary"
            className="flex-1"
            onClick={() => void copy(recoveryCodes.join("\n"))}
          >
            {copied ? "Copied!" : "Copy all"}
          </Button>
          <Button className="flex-1" onClick={onDone}>
            Done
          </Button>
        </div>
      </MfaPage>
    );
  }

  return (
    <MfaPage title="Set up two-factor" subtitle="Founder console access needs this on.">
      {!setup ? (
        <>
          <p className="text-[14px] text-ink-secondary">
            You'll scan a QR code with Google Authenticator (or any TOTP app), then
            confirm one code.
          </p>
          <Button className="mt-4 w-full" loading={busy} onClick={() => void start()}>
            Get the QR code
          </Button>
        </>
      ) : (
        <form onSubmit={enable} className="space-y-3">
          <div className="flex justify-center spatial-inset rounded-xl p-3">
            <QRCodeSVG value={setup.otpauth_uri} size={176} level="M" marginSize={1} />
          </div>
          <p className="text-center text-[13px] text-ink-secondary">
            Can't scan? Enter this key:
          </p>
          <p className="break-all spatial-inset rounded-xl px-3 py-2 text-center font-mono text-[12px]">
            {setup.secret}
          </p>
          <TextInput
            label="6-digit code from the app"
            inputMode="numeric"
            autoComplete="one-time-code"
            placeholder="123 456"
            value={code}
            onChange={(event) => setCode(event.target.value)}
            required
          />
          <PasswordInput
            label="Your password"
            hint="not needed for Google-only accounts"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
          {error ? (
            <p role="alert" className="spatial-banner rounded-xl bg-danger-50 border-danger-200 px-3 py-2 text-[13px] text-danger-700">
              {error}
            </p>
          ) : null}
          <Button type="submit" className="w-full" loading={busy}>
            Turn on two-factor
          </Button>
        </form>
      )}
      {!setup && error ? (
        <p role="alert" className="spatial-banner mt-3 rounded-xl bg-danger-50 border-danger-200 px-3 py-2 text-[13px] text-danger-700">
          {error}
        </p>
      ) : null}
    </MfaPage>
  );
}
