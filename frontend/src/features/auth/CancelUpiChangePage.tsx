import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { api, errorMessage } from "../../api/client";
import { ConfirmButton } from "../../components/ui/ConfirmButton";

type State = "confirm" | "busy" | "done" | "error";

/**
 * Landing page for the "cancel this UPI change" link in the alert email.
 * Deliberately two-tap: mail scanners prefetch links, and a cancelled-on-
 * prefetch would burn the token before the owner ever sees it.
 */
export function CancelUpiChangePage() {
  const [params] = useSearchParams();
  const token = params.get("token") ?? "";
  const [state, setState] = useState<State>("confirm");
  const [message, setMessage] = useState("");

  const cancel = async () => {
    setState("busy");
    setMessage("");
    try {
      const { error } = await api.POST("/api/v1/public/upi-change/cancel", {
        body: { token },
      });
      if (error) throw error;
      setState("done");
    } catch (err) {
      setState("error");
      setMessage(errorMessage(err));
    }
  };

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-canvas px-4 py-10">
      <div className="w-full max-w-sm rounded-2xl border border-border-subtle bg-surface p-5 text-center shadow-card">
        {state === "done" ? (
          <>
            <p className="text-base font-semibold">UPI change cancelled</p>
            <p className="mt-1 text-[13px] text-ink-secondary">
              Customer payments keep going to your current UPI ID. If you did
              not ask for the change, sign in and lock your UPI ID in Settings.
            </p>
          </>
        ) : state === "error" ? (
          <>
            <p className="text-base font-semibold">Could not cancel</p>
            <p className="mt-1 text-[13px] text-ink-secondary">{message}</p>
            <p className="mt-2 text-[13px] text-ink-secondary">
              The link may have expired or already been used. Sign in to check
              Payments settings.
            </p>
          </>
        ) : (
          <>
            <p className="text-base font-semibold">Cancel the pending UPI ID change?</p>
            <p className="mt-1 text-[13px] text-ink-secondary">
              This stops a requested payout change before it activates. Your
              current UPI ID stays active.
            </p>
            <div className="mt-4">
              <ConfirmButton
                confirmLabel="Yes, cancel the change"
                onConfirm={() => void cancel()}
                disabled={state === "busy" || !token}
              >
                Cancel &amp; lock this change
              </ConfirmButton>
            </div>
            {state === "busy" ? (
              <p className="mt-2 text-[13px] text-ink-secondary">Cancelling…</p>
            ) : null}
            {!token ? (
              <p className="mt-2 text-[13px] text-danger-700">
                This link is missing its token.
              </p>
            ) : null}
          </>
        )}
        <Link
          to="/app"
          className="mt-4 inline-flex min-h-11 items-center justify-center rounded-xl bg-brand-600 px-4 text-[15px] font-medium text-white hover:bg-brand-700"
        >
          Open the app
        </Link>
      </div>
    </div>
  );
}
