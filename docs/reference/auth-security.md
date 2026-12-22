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
| Login errors | One generic "Invalid credentials" message for unknown email and wrong password. |
| SQL safety | Parameterized queries and `SECURITY DEFINER` helpers with a fixed `search_path`. |
| Google sign-in | ID token verified against the configured client id, and only verified Google emails are accepted. |
| CSRF | Not applicable: the API uses `Authorization: Bearer`, not cookies. |

## Open risks (most important first)

| Risk | Why it matters | Recommended fix |
|---|---|---|
| **No rate limiting or lockout on `/auth/login`, `/auth/register`, `/auth/refresh`** | Passwords can be brute-forced or credential-stuffed, and Argon2 verification (64 MiB each) can be used to exhaust memory. | Throttle per IP + per email at the reverse proxy (nginx `limit_req`) and/or add an attempt counter table with exponential backoff. |
| **Refresh-token reuse is not detected** | Only the current hash is stored, so if an attacker rotates a stolen token first, the victim's session just fails - the attacker keeps access. | Keep a short chain of rotated hashes per session; on reuse of an old token, revoke the whole session and alert. |
| **Tokens live in `localStorage`** | Any XSS can read the 30-day refresh token. | Prefer `HttpOnly; Secure; SameSite` cookies for the refresh token, or at least keep the app free of `dangerouslySetInnerHTML`. |
| **Email addresses are not verified** | Anyone can register with someone else's email (no takeover, but spam and confusion). | Send a verification link before first workspace use (the `email_verified_at` column already exists). |
| **Password policy is only "8+ characters"** | Weak passwords like `password1` are allowed. | Check against a breached-password list (k-anonymity HIBP API) and reject the top 10k passwords. |
| **JWT secret has a weak development default** | If deployed without `JWT_SECRET`, anyone can mint tokens. | Fail startup in production when the secret is the default or shorter than 32 bytes. |

## What changed in this review

- Login now performs the same Argon2 work when the email does not exist
  (`_burn_password_check`), removing a timing side channel that revealed which
  emails have accounts.

## Operational checklist

- Serve the app over HTTPS only; keep `CORS_ORIGINS` limited to real origins.
- Set `JWT_SECRET` to 64 random bytes, rotate refresh tokens server-side on
  suspected compromise.
- Watch for repeated 401s from one IP in the logs; that is the signal the
  missing rate limiter would otherwise act on.
