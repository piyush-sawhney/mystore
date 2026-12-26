import { api, errorMessage, tokenStore } from "../api/client";

/**
 * WebAuthn passkeys for the PWA: passwordless sign-in plus step-up proof for
 * payout-UPI edits. The server (webauthn library) issues challenges through
 * the API; this module only translates between the browser's ArrayBuffer
 * world and the base64url JSON the API speaks.
 */

export const PASSKEY_SUPPORTED =
  typeof window !== "undefined" &&
  "PublicKeyCredential" in window &&
  Boolean(navigator.credentials);

function decodeB64Url(value: string): ArrayBuffer {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), "=");
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

function encodeB64Url(buffer: ArrayBuffer | null): string | null {
  if (!buffer) return null;
  const bytes = new Uint8Array(buffer);
  let binary = "";
  bytes.forEach((byte) => {
    binary += String.fromCharCode(byte);
  });
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export class PasskeyError extends Error {
  code?: string;

  constructor(message: string, code?: string) {
    super(message);
    this.name = "PasskeyError";
    this.code = code;
  }
}

function friendlyError(err: unknown): Error {
  if (err instanceof DOMException && err.name === "NotAllowedError") {
    return new PasskeyError("Passkey prompt was cancelled or timed out.");
  }
  if (err instanceof DOMException && err.name === "InvalidStateError") {
    return new PasskeyError("This device already has a passkey for this account.");
  }
  if (err && typeof err === "object" && "code" in err) {
    const code = (err as { code?: unknown }).code;
    if (typeof code === "string") {
      return new PasskeyError(errorMessage(err), code);
    }
  }
  if (err instanceof Error) return err;
  return new PasskeyError(errorMessage(err));
}

// ---------------------------------------------------------------------------
// Post-login enrollment prompt dismissal. Dismissing is per user and expires
// after 30 days: a permanent, device-wide dismissal meant the invitation
// could never come back once tapped away (or inherited from a stale value).
// ---------------------------------------------------------------------------

export const PASSKEY_PROMPT_DISMISSED_KEY = "mystore.passkey_prompt_dismissed";
export const PASSKEY_PROMPT_RESET_EVENT = "mystore:passkey-prompt-reset";

const PASSKEY_PROMPT_COOLDOWN_MS = 30 * 24 * 60 * 60 * 1000;

export function passkeyPromptDismissed(userId: string | undefined): boolean {
  if (!userId) return false;
  try {
    const raw = localStorage.getItem(PASSKEY_PROMPT_DISMISSED_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as { user_id?: unknown; at?: unknown };
    if (parsed.user_id !== userId || typeof parsed.at !== "number") return false;
    return Date.now() - parsed.at < PASSKEY_PROMPT_COOLDOWN_MS;
  } catch {
    // Legacy/corrupt values (e.g. a bare "1") count as long-expired.
    return false;
  }
}

export function dismissPasskeyPrompt(userId: string | undefined): void {
  try {
    localStorage.setItem(
      PASSKEY_PROMPT_DISMISSED_KEY,
      JSON.stringify({ user_id: userId ?? "", at: Date.now() }),
    );
  } catch {
    /* storage unavailable (private mode) */
  }
}

/** Forget any dismissal and tell a mounted prompt to reconsider showing. */
export function resetPasskeyPrompt(): void {
  try {
    localStorage.removeItem(PASSKEY_PROMPT_DISMISSED_KEY);
  } catch {
    /* storage unavailable (private mode) */
  }
  window.dispatchEvent(new Event(PASSKEY_PROMPT_RESET_EVENT));
}

/** True when this browser can create a passkey backed by device biometrics/PIN. */
export async function canRegisterPasskey(): Promise<boolean> {
  if (!PASSKEY_SUPPORTED) return false;
  const check = (
    window.PublicKeyCredential as typeof PublicKeyCredential & {
      isUserVerifyingPlatformAuthenticatorAvailable?: () => Promise<boolean>;
    }
  ).isUserVerifyingPlatformAuthenticatorAvailable;
  if (typeof check !== "function") return true;
  try {
    return await window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch {
    return false;
  }
}

function serialise(credential: PublicKeyCredential): Record<string, unknown> {
  const response = credential.response as AuthenticatorResponse & {
    attestationObject?: ArrayBuffer;
    authenticatorData?: ArrayBuffer;
    clientDataJSON: ArrayBuffer;
    signature?: ArrayBuffer;
    userHandle?: ArrayBuffer | null;
    transports?: string[];
    getTransports?: () => string[];
  };
  const body: Record<string, unknown> = {
    id: credential.id,
    rawId: encodeB64Url(credential.rawId),
    type: credential.type,
    clientExtensionResults: credential.getClientExtensionResults(),
    authenticatorAttachment: (credential as { authenticatorAttachment?: string })
      .authenticatorAttachment,
  };
  const out: Record<string, unknown> = {
    attestationObject: encodeB64Url(response.attestationObject ?? null),
    clientDataJSON: encodeB64Url(response.clientDataJSON),
  };
  if (response.authenticatorData) {
    out.authenticatorData = encodeB64Url(response.authenticatorData);
  }
  if (response.signature) {
    out.signature = encodeB64Url(response.signature);
  }
  if ("userHandle" in response) {
    out.userHandle = encodeB64Url(response.userHandle ?? null);
  }
  const transports = response.getTransports?.() ?? response.transports;
  body.response = transports ? { ...out, transports } : out;
  return body;
}

function creationOptions(options: Record<string, unknown>): PublicKeyCredentialCreationOptions {
  const prepared = structuredClone(options) as Record<string, unknown>;
  prepared.challenge = decodeB64Url(String(prepared.challenge));
  const user = prepared.user as Record<string, unknown>;
  user.id = decodeB64Url(String(user.id));
  const exclude = prepared.excludeCredentials as Array<Record<string, unknown>> | undefined;
  exclude?.forEach((descriptor) => {
    descriptor.id = decodeB64Url(String(descriptor.id));
  });
  return prepared as unknown as PublicKeyCredentialCreationOptions;
}

function requestOptions(options: Record<string, unknown>): PublicKeyCredentialRequestOptions {
  const prepared = structuredClone(options) as Record<string, unknown>;
  prepared.challenge = decodeB64Url(String(prepared.challenge));
  const allow = prepared.allowCredentials as Array<Record<string, unknown>> | undefined;
  allow?.forEach((descriptor) => {
    descriptor.id = decodeB64Url(String(descriptor.id));
  });
  return prepared as unknown as PublicKeyCredentialRequestOptions;
}

export async function registerPasskey(name?: string, password?: string): Promise<void> {
  try {
    const { data, error } = await api.POST("/api/v1/auth/passkey/register/options");
    if (error || !data) throw error ?? new Error("Could not start passkey setup.");
    const credential = (await navigator.credentials.create({
      publicKey: creationOptions(data.options),
    })) as PublicKeyCredential | null;
    if (!credential) throw new Error("Passkey creation was cancelled.");
    const { error: verifyError } = await api.POST("/api/v1/auth/passkey/register", {
      body: {
        challenge_id: data.challenge_id,
        credential: serialise(credential),
        name: name || null,
        password: password || null,
      },
    });
    if (verifyError) throw verifyError;
  } catch (err) {
    throw friendlyError(err);
  }
}

export interface PasskeyLoginResult {
  mfaRequired: boolean;
  challengeToken: string | null;
}

export async function loginWithPasskey(
  opts?: { mediation?: "conditional" | "optional"; signal?: AbortSignal },
): Promise<PasskeyLoginResult> {
  try {
    const { data, error } = await api.POST("/api/v1/auth/passkey/login/options");
    if (error || !data) throw error ?? new Error("Passkey sign-in is unavailable.");
    const credential = (await navigator.credentials.get({
      publicKey: requestOptions(data.options),
      ...(opts?.mediation ? { mediation: opts.mediation } : {}),
      ...(opts?.signal ? { signal: opts.signal } : {}),
    })) as PublicKeyCredential | null;
    if (!credential) throw new Error("Passkey prompt was cancelled.");
    const { data: result, error: verifyError } = await api.POST("/api/v1/auth/passkey/login", {
      body: {
        challenge_id: data.challenge_id,
        credential: serialise(credential),
        device_label: "PWA passkey",
      },
    });
    if (verifyError || !result) throw verifyError ?? new Error("Passkey sign-in failed.");
    if ("mfa_required" in result && result.mfa_required) {
      return { mfaRequired: true, challengeToken: result.challenge_token };
    }
    if (!("access_token" in result)) throw new Error("Passkey sign-in failed.");
    tokenStore.set(result.access_token);
    return { mfaRequired: false, challengeToken: null };
  } catch (err) {
    throw friendlyError(err);
  }
}

/** Fresh passkey proof for a payout-UPI edit; returns the step-up token. */
export async function stepupWithPasskey(merchantId: string): Promise<string> {
  try {
    const { data, error } = await api.POST(
      "/api/v1/m/{merchant_id}/finance/upi/stepup/passkey/options",
      { params: { path: { merchant_id: merchantId } } },
    );
    if (error || !data) throw error ?? new Error("Passkey confirmation unavailable.");
    const credential = (await navigator.credentials.get({
      publicKey: requestOptions(data.options),
    })) as PublicKeyCredential | null;
    if (!credential) throw new Error("Passkey prompt was cancelled.");
    const { data: result, error: verifyError } = await api.POST(
      "/api/v1/m/{merchant_id}/finance/upi/stepup/passkey",
      {
        params: { path: { merchant_id: merchantId } },
        body: {
          challenge_id: data.challenge_id,
          credential: serialise(credential),
        },
      },
    );
    if (verifyError || !result) throw verifyError ?? new Error("Passkey confirmation failed.");
    return result.stepup_token;
  } catch (err) {
    throw friendlyError(err);
  }
}
