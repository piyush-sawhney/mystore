# Founder admin

The admin surface is an **API only** - there is no admin screen in the React
app. It lives under `/api/v1/admin/*` and is guarded by two independent gates:

1. **`users.is_platform_admin = true`** on the signed-in user (checked on
   every request, roles are never trusted from the token).
2. Optional network gate: `ADMIN_HOST` and/or `ADMIN_ALLOWED_CIDRS` in
   `backend/.env`. When unset (the default in local development), any network
   can reach the endpoints with a valid admin token.

## What it exposes

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/v1/admin/merchants` | List shops with usage, plan and status. |
| `GET` | `/api/v1/admin/merchants/{merchant_id}` | One shop in detail. |
| `PATCH` | `/api/v1/admin/merchants/{merchant_id}/entitlements` | Override plan limits / features for a shop. |
| `GET` | `/api/v1/admin/audit` | Admin audit log (who changed what). |

Every admin write lands in `admin_audit_log`.

## Local development

### 1. Make a user an admin

Sign up normally in the app first, then flip the flag in PostgreSQL
(see `docs/04-local-development.md` for the local connection details):

```bash
psql "postgresql://app_migrator:app_migrator@localhost:55432/mystore" \
  -c "UPDATE users SET is_platform_admin = true WHERE primary_email = 'you@example.com';"
```

Sign out and back in (or call `/api/v1/auth/me`) so the app refetches your user.

### 2. Get a token

```bash
curl -s http://localhost:8000/api/v1/auth/login \
  -H "content-type: application/json" \
  -d '{"email":"you@example.com","password":"your-password"}'
```

Copy `access_token` from the response.

### 3. Call the admin API

```bash
TOKEN="paste-access-token"
curl -s http://localhost:8000/api/v1/admin/merchants \
  -H "authorization: Bearer $TOKEN"
```

Interactive docs: open `http://localhost:8000/docs` (or the OpenAPI JSON at
`/api/v1/openapi.json`) and use the **Authorize** button with the same token.

## Production notes

- Grant the flag only through a controlled database change (never from the
  app itself), and keep `ADMIN_HOST` / `ADMIN_ALLOWED_CIDRS` set so a stolen
  admin token is still useless outside your network.
- `app_admin` is the dedicated database role for this surface; it has no
  grants on customer, Khata, order or catalog tables, so the admin API cannot
  read tenant business data even if it is compromised.
