import { useState } from "react";
import { Fingerprint, ShieldCheck } from "lucide-react";

import { api, errorMessage } from "../../../api/client";
import { useAuth } from "../../../auth/AuthProvider";
import { AdaptiveSheet } from "../../../components/ui/AdaptiveSheet";
import { Button } from "../../../components/ui/Button";
import { PasswordInput, TextInput } from "../../../components/ui/Field";
import { PASSKEY_SUPPORTED, stepupWithPasskey } from "../../../lib/passkey";

/**
 * Fresh re-authentication demanded only when a payout UPI ID changes (or is
 * unlocked). Everyday settings saves never see this sheet.
 */
export function UpiStepupSheet({
  open,
  onOpenChange,
  merchantId,
  onVerified,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  merchantId: string;
  onVerified: (stepupToken: string) => void;
}) {
  const { user } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");

  const finish = async (run: () => Promise<string>) => {
    setBusy(true);
    setError("");
    try {
      const token = await run();
      onOpenChange(false);
      onVerified(token);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const byPassword = () =>
    finish(async () => {
      const { data, error: apiError } = await api.POST(
        "/api/v1/m/{merchant_id}/finance/upi/stepup",
        {
          params: { path: { merchant_id: merchantId } },
          body: { password },
        },
      );
      if (apiError || !data) throw apiError ?? new Error("Confirmation failed.");
      return data.stepup_token;
    });

  const byCode = () =>
    finish(async () => {
      const { data, error: apiError } = await api.POST(
        "/api/v1/m/{merchant_id}/finance/upi/stepup",
        {
          params: { path: { merchant_id: merchantId } },
          body: { totp_code: code.trim() },
        },
      );
      if (apiError || !data) throw apiError ?? new Error("Confirmation failed.");
      return data.stepup_token;
    });

  return (
    <AdaptiveSheet
      open={open}
      onOpenChange={onOpenChange}
      title="Confirm it is you"
      description="Changing where customer money goes needs a fresh check. Your current UPI ID keeps working while the change waits 24 hours."
    >
      <div className="space-y-4">
        {error ? (
          <p
            role="alert"
            className="spatial-banner rounded-xl bg-danger-50 border-danger-200 px-3 py-2 text-[13px] text-danger-700"
          >
            {error}
          </p>
        ) : null}

        {PASSKEY_SUPPORTED ? (
          <Button
            type="button"
            className="w-full"
            disabled={busy}
            onClick={() => void finish(() => stepupWithPasskey(merchantId))}
          >
            <Fingerprint className="mr-2 h-4 w-4" />
            Confirm with passkey
          </Button>
        ) : null}

        <form
          onSubmit={(event) => {
            event.preventDefault();
            void byPassword();
          }}
          className="space-y-3"
        >
          <PasswordInput
            label="Password"
            name="upi_stepup_password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            required={!user?.mfa_enabled}
          />
          <Button type="submit" variant="secondary" className="w-full" disabled={busy}>
            <ShieldCheck className="mr-2 h-4 w-4" />
            Confirm with password
          </Button>
        </form>

        {user?.mfa_enabled ? (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void byCode();
            }}
            className="space-y-3"
          >
            <TextInput
              label="Authenticator code"
              name="upi_stepup_code"
              autoComplete="one-time-code"
              inputMode="numeric"
              placeholder="123 456"
              value={code}
              onChange={(event) => setCode(event.target.value)}
              required
            />
            <Button type="submit" variant="secondary" className="w-full" disabled={busy}>
              <ShieldCheck className="mr-2 h-4 w-4" />
              Confirm with authenticator
            </Button>
          </form>
        ) : null}

        <p className="text-[12px] text-ink-muted">
          You will only see this when changing an existing UPI ID or unlocking it.
          Setting a UPI ID for the first time stays instant.
        </p>
      </div>
    </AdaptiveSheet>
  );
}
