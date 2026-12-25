#!/usr/bin/env bash
# Generates infra/secrets/ with strong random values for the file-based Docker
# secrets mounted by compose.prod.yml. Run once per environment; never commit
# the result (infra/secrets/ is gitignored).
#
#   ./infra/init-secrets.sh
#   POSTGRES_DB=mystore DB_HOST=db ./infra/init-secrets.sh
#
# Re-running refuses to overwrite existing secrets: rotating every value needs
# a coordinated redeploy, so do it deliberately.
set -euo pipefail

root=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
dir="$root/secrets"

if [ -d "$dir" ] && [ -n "$(ls -A "$dir" 2>/dev/null)" ]; then
  echo "refusing to overwrite existing secrets in $dir" >&2
  echo "delete that directory yourself if you really want to rotate everything" >&2
  exit 1
fi

command -v openssl >/dev/null || { echo "openssl is required" >&2; exit 1; }

mkdir -p "$dir"
chmod 700 "$dir"
umask 077
db="${POSTGRES_DB:-mystore}"
host="${DB_HOST:-db}"

rand() { openssl rand -hex 32; }

postgres_pw=$(rand)
migrator_pw=$(rand)
runtime_pw=$(rand)
worker_pw=$(rand)
admin_pw=$(rand)

write() {
  printf '%s' "$2" > "$dir/$1"
  # 644 rather than 600 on purpose: Docker Compose bind-mounts file secrets
  # with their host permissions, and the API runs as a non-root user
  # (uid 10001) that must be able to read them. The 700 directory still keeps
  # every other host user out.
  chmod 644 "$dir/$1"
}

write POSTGRES_PASSWORD "$postgres_pw"
write APP_MIGRATOR_PASSWORD "$migrator_pw"
write APP_RUNTIME_PASSWORD "$runtime_pw"
write APP_WORKER_PASSWORD "$worker_pw"
write APP_ADMIN_PASSWORD "$admin_pw"

# Full DSNs: the passwords above are embedded here too, so the app never needs
# them interpolated into compose at parse time.
write DATABASE_URL_RUNTIME "postgresql://app_runtime:${runtime_pw}@${host}:5432/${db}"
write DATABASE_URL_WORKER "postgresql://app_worker:${worker_pw}@${host}:5432/${db}"
write DATABASE_URL_ADMIN "postgresql://app_admin:${admin_pw}@${host}:5432/${db}"
write SEED_SUPERUSER_DSN "postgresql://postgres:${postgres_pw}@${host}:5432/${db}"

write JWT_SECRET "$(rand)"
write FIELD_ENCRYPTION_KEY "$(rand)"

# Optional integrations: fill these in when the feature is enabled.
for name in RAZORPAY_KEY_SECRET RAZORPAY_WEBHOOK_SECRET R2_ACCESS_KEY_ID R2_SECRET_ACCESS_KEY VAPID_PRIVATE_KEY; do
  write "$name" ""
done

echo "wrote $(ls "$dir" | wc -l) secret files to $dir (directory mode 700)"
echo "next: cp infra/.env.example infra/.env && edit it"
