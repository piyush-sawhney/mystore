# Login and signup security

A short review of what protects accounts today, and what is still missing.
Written for developers, in plain language.

## What is already solid

| Area | How it is handled |
|---|---|
| Password storage | **Argon2id** (`argon2.PasswordHasher()` defaults: 64 MiB memory, 3 passes). Hashes are re-computed on login when parameters change. |
| Password transport | Sent over HTTPS only in production; capped at 128 characters so a huge input cannot exhaust hashing memory. |
| Refresh tokens | 48 random bytes (`secrets.token_urlsafe`), stored **only as SHA-256 hashes**, rotated on every refresh, expiring after 30 days. |
| Access tokens | Short-lived JWTs (15 min) holding only `sub`, `sid`, `exp`, `iat`. Algorithm is pinned on decode - no `alg: none` tricks. |
| Session revocation | Every request re-checks the session in PostgreSQL (`app.get_active_session_user`), so logout/revocation takes effect immediately, not after 15 minutes. |
| Rate limiting | nginx throttles login/register per IP (`limit_req`); the app adds per-email login limits and per-route windows (refresh, Google, reset) in `app/rate_limit.py`. |
| Email verification | Soft-enforced: unverified accounts still use the workspace, but paid checkout and team invites return `EMAIL_NOT_VERIFIED`. Links are single-use, hashed and expire in 24 hours; Google accounts arrive verified. |
| Refresh-token reuse | Rotated hashes are kept in `user_session_refresh_tokens`; replaying an old token revokes the whole session (migration 0041). |
| Production guard | Startup fails in production when `JWT_SECRET` is the development default or shorter than 32 bytes. |
| Login errors | One generic "Invalid credentials" message for unknown email and wrong password. |
| SQL safety | Parameterized queries and `SECURITY DEFINER` helpers with a fixed `search_path`. |
| Google sign-in | ID token verified against the configured client id, and only verified Google emails are accepted. |
| CSRF | Not applicable: the API uses `Authorization: Bearer`, not cookies. |
| Two-factor (TOTP) | Google Authenticator / any RFC 6238 app. Enforced on the admin surface. Details: [Admin console](../06-admin.md). |

## Open risks (most important first)

| Risk | Why it matters | Recommended fix |
|---|---|---|
| **Tokens live in `localStorage`** | Any XSS can read the 30-day refresh token. | Prefer `HttpOnly; Secure; SameSite` cookies for the refresh token, or at least keep the app free of `dangerouslySetInnerHTML`. |
| **Password policy is only "8+ characters"** | Weak passwords like `password1` are allowed. | Check against a breached-password list (k-anonymity HIBP API) and reject the top 10k passwords. |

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

## Operational checklist

- Serve the app over HTTPS only; keep `CORS_ORIGINS` limited to real origins.
- Set `JWT_SECRET` to 64 random bytes, rotate refresh tokens server-side on
  suspected compromise.
- Watch for repeated 401/429 responses from one IP in the logs; that is the
  signal to block it at the firewall or tighten the nginx zone.
