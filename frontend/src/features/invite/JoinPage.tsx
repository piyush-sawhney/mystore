import { Store } from "lucide-react";
import { useState } from "react";
import { useNavigate, useParams } from "react-router-dom";

import { api, errorMessage } from "../../api/client";
import { useAuth } from "../../auth/AuthProvider";
import { Button } from "../../components/ui/Button";
import { StatusBadge } from "../../components/ui/StatusBadge";
import { roleLabel } from "../../lib/copy";
import { useAsync } from "../../lib/useAsync";
import { formatDateTime, initials } from "../../lib/utils";

interface InvitePreview {
  merchant_display_name: string;
  merchant_logo_key: string | null;
  role: string;
  expires_at: string | null;
  requires_email_match: boolean;
}

export function JoinPage() {
  const { token = "" } = useParams();
  const { user, reload, switchMerchant } = useAuth();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const preview = useAsync<InvitePreview>(
    async () => {
      const { data, error: apiError } = await api.GET("/api/v1/invites/{raw_token}", {
        params: { path: { raw_token: token } },
      });
      if (apiError) throw apiError;
      return data as InvitePreview;
    },
    [token],
  );

  const accept = async () => {
    setBusy(true);
    setError("");
    try {
      const { data, error: apiError } = await api.POST(
        "/api/v1/invites/{raw_token}/accept",
        { params: { path: { raw_token: token } } },
      );
      if (apiError) throw apiError;
      await reload();
      if (data) switchMerchant(String((data as { merchant_id: string }).merchant_id));
      navigate("/app", { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-dvh items-center justify-center bg-canvas px-4">
      <div className="w-full max-w-sm spatial-card rounded-2xl p-6 text-center shadow-e3">
        {preview.isLoading ? <p className="text-sm text-ink-muted">Opening invite…</p> : null}
        {preview.error || (!preview.isLoading && !preview.data) ? (
          <>
            <p className="text-lg font-semibold">Invite unavailable</p>
            <p className="mt-1 text-[15px] text-ink-secondary">
              This invite is invalid or has expired. Ask the shop owner for a new link.
            </p>
          </>
        ) : null}
        {preview.data ? (
          <>
            {preview.data.merchant_logo_key ? (
              <img
                src={`/media/${preview.data.merchant_logo_key}`}
                alt=""
                className="mx-auto mb-3 h-14 w-14 rounded-full object-cover"
              />
            ) : (
              <div className="mx-auto mb-3 grid h-14 w-14 place-items-center rounded-full bg-brand-50 text-lg font-semibold text-brand-700">
                {initials(preview.data.merchant_display_name)}
              </div>
            )}
            <p className="text-[13px] text-ink-secondary">You are invited to join</p>
            <h1 className="spatial-title text-xl font-semibold">
              {preview.data.merchant_display_name}
            </h1>
            <div className="mt-2 flex items-center justify-center gap-2">
              <StatusBadge
                status={preview.data.role}
                tone="brand"
                label={`${roleLabel(preview.data.role)} access`}
              />
              <span className="text-xs text-ink-muted">
                {preview.data.expires_at
                  ? `expires ${formatDateTime(preview.data.expires_at)}`
                  : ""}
              </span>
            </div>
            {preview.data.requires_email_match ? (
              <p className="mt-2 rounded-lg bg-attention-50 px-3 py-1.5 text-xs text-attention-700">
                Sign in with the email this invite was sent to.
              </p>
            ) : null}
            {error ? (
              <p className="spatial-banner mt-3 rounded-xl bg-danger-50 border-danger-200 px-3 py-2 text-[13px] text-danger-700">
                {error}
              </p>
            ) : null}
            {user ? (
              <Button
                className="mt-4 w-full"
                size="lg"
                loading={busy}
                leading={<Store className="h-4 w-4" />}
                onClick={() => void accept()}
              >
                Join {preview.data.merchant_display_name}
              </Button>
            ) : (
              <>
                <Button
                  className="mt-4 w-full"
                  size="lg"
                  onClick={() => navigate(`/login?next=/join/${token}`)}
                >
                  Sign in to join
                </Button>
                <p className="mt-2 text-xs text-ink-muted">
                  New here? Sign in with Google or create an account, then this invite will open
                  again.
                </p>
              </>
            )}
          </>
        ) : null}
      </div>
    </div>
  );
}
