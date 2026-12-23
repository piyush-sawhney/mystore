import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { api, errorMessage } from "../../api/client";

type State = "pending" | "done" | "error";

/** Landing page for the link in the verification email. */
export function VerifyEmailPage() {
  const [params] = useSearchParams();
  const token = params.get("token") ?? "";
  const [state, setState] = useState<State>("pending");
  const [message, setMessage] = useState("");

  useEffect(() => {
    if (!token) {
      setState("error");
      setMessage("This link is missing its token.");
      return;
    }
    let alive = true;
    void (async () => {
      try {
        const { error } = await api.POST("/api/v1/auth/email/verify", {
          body: { token },
        });
        if (!alive) return;
        if (error) throw error;
        setState("done");
      } catch (err) {
        if (!alive) return;
        setState("error");
        setMessage(errorMessage(err));
      }
    })();
    return () => {
      alive = false;
    };
  }, [token]);

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-canvas px-4 py-10">
      <div className="w-full max-w-sm rounded-2xl border border-border-subtle bg-surface p-5 text-center shadow-card">
        {state === "pending" ? (
          <p className="text-[15px] text-ink-secondary">Verifying your email…</p>
        ) : state === "done" ? (
          <>
            <p className="text-base font-semibold">Email verified</p>
            <p className="mt-1 text-[13px] text-ink-secondary">
              You can now take payments and invite team members.
            </p>
          </>
        ) : (
          <>
            <p className="text-base font-semibold">Could not verify</p>
            <p className="mt-1 text-[13px] text-ink-secondary">{message}</p>
            <p className="mt-2 text-[13px] text-ink-secondary">
              Sign in and resend the link from the app.
            </p>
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
