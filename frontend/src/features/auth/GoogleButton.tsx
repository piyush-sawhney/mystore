import { useEffect, useRef } from "react";

import { api, tokenStore } from "../../api/client";
import { configValue } from "../../lib/runtime-config";

declare global {
  interface Window {
    google?: {
      accounts: {
        id: {
          initialize: (options: {
            client_id: string;
            callback: (response: { credential: string }) => void;
          }) => void;
          renderButton: (element: HTMLElement, options: Record<string, unknown>) => void;
        };
      };
    };
  }
}

const CLIENT_ID = configValue(
  "googleClientId",
  import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined,
  "",
);

/** True when a Google client id is configured for this deployment. */
export const GOOGLE_LOGIN_ENABLED = Boolean(CLIENT_ID);

/** Google Identity Services button. Hidden entirely when unconfigured. */
export function GoogleButton({
  onDone,
  onMfaChallenge,
}: {
  onDone: () => void;
  /** Called instead of onDone when the account has an authenticator. */
  onMfaChallenge?: (challengeToken: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!CLIENT_ID || !ref.current) return;
    const mount = () => {
      if (!window.google || !ref.current) return;
      window.google.accounts.id.initialize({
        client_id: CLIENT_ID,
        callback: async ({ credential }) => {
          const { data } = await api.POST("/api/v1/auth/google", {
            body: { id_token: credential, device_label: "PWA" },
          });
          if (!data) return;
          if ("mfa_required" in data && data.mfa_required) {
            onMfaChallenge?.(data.challenge_token);
            return;
          }
          if (!("access_token" in data)) return;
          tokenStore.set(data.access_token, data.refresh_token);
          onDone();
        },
      });
      window.google.accounts.id.renderButton(ref.current, {
        theme: "outline",
        size: "large",
        width: "100%",
        text: "continue_with",
      });
    };
    if (window.google) {
      mount();
      return;
    }
    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.onload = mount;
    document.head.appendChild(script);
  }, [onDone, onMfaChallenge]);

  if (!CLIENT_ID) return null;
  return <div ref={ref} className="flex justify-center" />;
}
