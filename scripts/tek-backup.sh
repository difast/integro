#!/usr/bin/env bash
set -euo pipefail
umask 077

: "${TEK_BACKUP_SERVICE:?Set TEK_BACKUP_SERVICE to the PostgreSQL service containing the TEK schema}"
destination=${1:?Pass an absolute path for the backup}
[[ "$destination" = /* && ! -e "$destination" ]]
connection="service=$TEK_BACKUP_SERVICE"
expected=$(psql "$connection" -X -A -t -v ON_ERROR_STOP=1 -c "SELECT to_regclass('tek.records') IS NOT NULL AND to_regclass('tek.schema_migrations') IS NOT NULL")
[[ "$expected" == "t" ]] || { echo 'The connection does not identify an initialized TEK schema' >&2; exit 1; }
temp=$(mktemp "${destination}.XXXXXX")
trap 'rm -f -- "$temp"' EXIT
pg_dump "$connection" --schema=tek --format=custom --no-owner --no-privileges --file="$temp"
ln -- "$temp" "$destination"
printf 'TEK backup created at %s\n' "$destination"
