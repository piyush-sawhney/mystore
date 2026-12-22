#!/bin/sh
# Export file-based Docker secrets as environment variables.
#
# Docker Compose (without Swarm) mounts every secret as a file under
# /run/secrets/<NAME>. The app reads plain environment variables, so this shim
# loads each file into an env var with the same name before exec'ing the real
# command. Secret file names must therefore be valid env var names - this repo
# uses UPPER_SNAKE_CASE (for example JWT_SECRET or DATABASE_URL_RUNTIME).
#
# Usage (see infra/compose.prod.yml):
#   entrypoint: ["/usr/local/bin/entrypoint.sh"]
#   command: ["uvicorn", "app.main:app", ...]
set -eu

if [ -d /run/secrets ]; then
  for file in /run/secrets/*; do
    [ -f "$file" ] || continue
    name=$(basename "$file")
    case "$name" in
      *[!A-Za-z0-9_]*)
        echo "entrypoint: skipping secret with an invalid env name: $name" >&2
        continue
        ;;
    esac
    value=$(cat "$file")
    export "$name=$value"
  done
fi

exec "$@"
