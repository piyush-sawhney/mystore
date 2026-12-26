# Login and signup security

A short review of what protects accounts today, and what is still missing.
Written for developers, in plain language.

## What is already solid

| Area | How it is handled |
|---|---|
| Password storage | **Argon2id** (parameters pinned in `security.py`: 64 MiB memory, 3 passes, parallelism 4). Hashes are re-computed on login when parameters change. |
| Password policy | 8–128 characters, cannot equal the email address or its local part, and rejected when found in known breaches (Have I Been Pwned range API, k-anonymity: only a 5-character SHA-1 prefix leaves the server, `password_policy.py`). The check fails open if the network is unavailable and can be turned off with `PASSWORD_BREACH_CHECK_ENABLED=false`. |
| Password transport | Sent over HTTPS only in production; capped at 128 characters so a huge input cannot exhaust hashing memory. |
| Refresh tokens | 48 random bytes (`secrets.token_urlsafe`), stored **only as SHA-256 hashes**, rotated on every refresh, expiring after 30 days. Delivered in an `HttpOnly; Secure` (in production) `SameSite=Lax` cookie named `mystore_refresh`, scoped to `/api/v1/auth`, and **never returned in JSON**. Frontend JavaScript cannot read it. |
| Access tokens | Short-lived JWTs (15 min) holding only `sub`, `sid`, `exp`, `iat`. Algorithm is pinned on decode - no `alg: none` tricks. Kept in `localStorage`; the legacy `mystore.refresh_token` key is removed on load. |
| Session revocation | Every request re-checks the session in PostgreSQL (`app.get_active_session_user`), so logout/revocation takes effect immediately, not after 15 minutes. `GET /api/v1/auth/sessions`, `DELETE /api/v1/auth/sessions/{id}` and `POST /api/v1/auth/logout-all` back Settings → Security. |
| Rate limiting | nginx throttles login, register, Google, passkey, MFA, refresh, password and email endpoints per IP (`infra/nginx.conf`); the app adds per-email login limits, per-user MFA limits and per-route windows (passkey has its own bucket) in `app/rate_limit.py`. |
| Email verification | Soft-enforced: unverified accounts still use the workspace, but paid checkout and team invites return `EMAIL_NOT_VERIFIED`. Links are single-use, hashed and expire in 24 hours; Google accounts arrive verified. |
| Refresh-token reuse | Rotated hashes are kept in `user_session_refresh_tokens`; replaying an old token revokes the whole session (migration 0041). |
| Production guard | Startup fails in production when `JWT_SECRET` is the development default or shorter than 32 bytes, or when `FIELD_ENCRYPTION_KEY` (which encrypts merchant UPI IDs) is missing/short. |
| Login errors | One generic "Invalid credentials" message for unknown email and wrong password. |
| SQL safety | Parameterized queries and `SECURITY DEFINER` helpers with a fixed `search_path`. |
| Google sign-in | ID token verified against the configured client id, and only verified Google emails are accepted. Automatic linking to an existing account is refused when that account's email was never verified (migration 0063) - prevents pre-registering a victim's address with a password and then sharing the account through Google. |
| CSRF | The access token uses `Authorization: Bearer`, not cookies. The refresh cookie is `SameSite=Lax` and only accepted by `/auth/refresh`, which rotates the token (a replayed old token revokes the session). |
| Two-factor (TOTP) | Google Authenticator / any RFC 6238 app. Enforced on the admin surface. Details: [Admin console](../06-admin.md). |
| Passkeys (WebAuthn) | Passwordless sign-in plus step-up proof, verified server-side with the `webauthn` library (migration 0053). Challenges are single-use rows. Registration asks for a resident, user-verified credential (so it works passwordless and counts as a second factor), and requires fresh proof (password, an MFA-verified session, or a session under 10 minutes old) before a passkey can be added. A non-blocking prompt offers enrollment after login when the account has none, the device has a verifying platform authenticator, and the prompt was not dismissed for that account in the last 30 days (removing the last passkey in Settings re-offers it immediately). When the browser/device cannot create a passkey, Settings → Security explains why instead of hiding the section. |
| Security headers | `infra/nginx.conf` sends HSTS, CSP, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy` and `Permissions-Policy` on every response. |
| Auth audit trail | `auth_events` (migration 0065) records register, login success/failure (email, Google, passkey), MFA changes, passkey add/remove, password resets and session revocations with hashed email, IP and user agent. Secrets and raw emails are never written. |
| Payout UPI protection | UPI IDs are AES-256-GCM encrypted at rest (row-bound AAD) with an HMAC blind index that blocks one VPA serving two shops. First-time setup is instant; editing an active UPI ID needs fresh step-up (password, TOTP or passkey), waits 24h while the old ID keeps working, alerts owners by push + email with a one-tap cancel link, and is recorded in an append-only audit log. A burst of >3 staged changes in 10 minutes pauses public QRs (migration 0053, `app.field_crypto`). |

## Open risks (most important first)

| Risk | Why it matters | Recommended fix |
|---|---|---|
| **Access token still lives in `localStorage`** | A 15-minute token can still be read by XSS; it cannot mint new sessions without the HttpOnly refresh cookie. | Keep the access token in memory only if the app can tolerate a refresh round-trip on reload, and keep the CSP strict. |
| **In-process rate limiter** | Counters reset on restart and are per-process (`app/rate_limit.py`); a multi-replica deployment needs shared state. | Move the limiter to PostgreSQL or Redis behind the same `retry_after` interface. |
| **Registration reveals account existence** | `409 EMAIL_IN_USE` / `PHONE_IN_USE` tells an attacker an address is registered (login and forgot-password stay generic). | Return a generic response and notify the email owner if enumeration must be hidden. |
| **Soft email verification** | Unverified accounts get sessions and can use the workspace; only checkout and invites require a verified address. | Require verification before the first privileged action, or before creating a merchant. |
| **Google-only accounts cannot enable TOTP without a password** | `enable_mfa` uses the account password as step-up when present; Google-only accounts skip that check. | Add a passkey/TOTP-based step-up path for passwordless accounts. |

## What changed in this review

- Login now performs the same Argon2 work when the email does not exist
  (`_burn_password_check`), removing a timing side channel that revealed which
  emails have accounts.
- Login, register, refresh and Google sign-in are rate limited per IP; login is
  also limited per email. nginx adds a shared layer in front.
- Refresh tokens are rotated with reuse detection: a replayed old token revokes
  the session.
- Production startup refuses the development `JWT_SECRET` or any secret shorter
  than 32 bytes.
- Password reset is implemented (`/auth/password/forgot` and
  `/auth/password/reset`): single-use hashed tokens, 15-minute expiry, and every
  session is revoked after the change. Email delivery uses SMTP
  (`app/email.py`); without SMTP configuration the reset link is logged in
  development only.
- Email verification is soft-enforced (`/auth/email/verify` and
  `/auth/email/verify/resend`): checkout and team invites require a verified
  address, everything else keeps working.
- Two-factor authentication (Google Authenticator, migration 0045): `/login`
  and `/google` return a short-lived challenge instead of tokens when the
  account has an authenticator, exchanged at `/auth/mfa/verify`. Codes are
  replay-protected, recovery codes are one-time, and `user_sessions.mfa_verified`
  means a session stolen before enrollment cannot reach the admin console.
  Enrollment, recovery and the admin requirement are in
  [Admin console](../06-admin.md).
- Hardening pass (migrations 0063–0065): the refresh token moved into an
  HttpOnly cookie and out of JSON responses; post-login passkey enrollment prompt
  with step-up-gated registration, resident keys and required user verification;
  Google sign-in no longer auto-links unverified email/password accounts;
  password breach checks; session list / per-device revoke / sign out everywhere;
  auth audit events; nginx security headers and rate-limit coverage for all auth
  routes.

## Operational checklist

- Serve the app over HTTPS only; keep `CORS_ORIGINS` limited to real origins.
- Set `JWT_SECRET` to 64 random bytes, rotate refresh tokens server-side on
  suspected compromise. Keep `FIELD_ENCRYPTION_KEY` backed up separately:
  losing it makes every stored merchant UPI ID unreadable (QRs hide, and
  owners must re-enter their UPI ID).
- Set `WEBAUTHN_RP_ID` / `WEBAUTHN_ORIGIN` only if they differ from
  `PUBLIC_BASE_URL`; keep `REFRESH_COOKIE_SECURE` unset in production (it
  defaults to on when `APP_ENV=production` or the base URL is HTTPS).
- Watch for repeated 401/429 responses from one IP in the logs; that is the
  signal to block it at the firewall or tighten the nginx zone. The
  `auth_events` table is the audit trail to inspect first.
