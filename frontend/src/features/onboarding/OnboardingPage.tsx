import { useState } from "react";
import { Navigate, useNavigate } from "react-router-dom";

import { api, errorMessage } from "../../api/client";
import { useAuth } from "../../auth/AuthProvider";
import { Button } from "../../components/ui/Button";
import { TextInput } from "../../components/ui/Field";

/** Day-1 onboarding is exactly two inputs: business name + WhatsApp number. */
export function OnboardingPage() {
  const { user, merchantId, reload, switchMerchant } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState({ display_name: "", whatsapp_number: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  if (!user) return <Navigate to="/login" replace />;
  if (merchantId) return <Navigate to="/app" replace />;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const { data, error: apiError } = await api.POST("/api/v1/merchants", {
        body: {
          display_name: form.display_name.trim(),
          whatsapp_number: form.whatsapp_number.trim(),
        },
      });
      if (apiError || !data) throw apiError ?? new Error("Could not create shop");
      await reload();
      switchMerchant(data.merchant_id);
      navigate("/app", { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-dvh items-center justify-center bg-canvas px-4">
      <form
        onSubmit={submit}
        className="w-full max-w-sm rounded-2xl border border-border-subtle bg-surface p-6 shadow-card"
      >
        <h1 className="text-xl font-semibold tracking-tight">Name your shop</h1>
        <p className="mt-1 text-[15px] text-ink-secondary">
          That is all we need. Your page goes live right away.
        </p>
        <div className="mt-5 space-y-3">
          <TextInput
            label="Business name"
            name="display_name"
            placeholder="Sharma General Store"
            value={form.display_name}
            onChange={(event) =>
              setForm((current) => ({ ...current, display_name: event.target.value }))
            }
            required
          />
          <TextInput
            label="WhatsApp number"
            name="whatsapp_number"
            type="tel"
            inputMode="tel"
            placeholder="+91 98111 22334"
            value={form.whatsapp_number}
            onChange={(event) =>
              setForm((current) => ({ ...current, whatsapp_number: event.target.value }))
            }
            required
          />
        </div>
        {error ? (
          <p className="mt-3 rounded-xl bg-danger-50 px-3 py-2 text-[13px] text-danger-700">{error}</p>
        ) : null}
        <Button type="submit" size="lg" className="mt-5 w-full" loading={busy}>
          Open my shop
        </Button>
      </form>
    </div>
  );
}
