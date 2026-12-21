#!/usr/bin/env bash
# Restores a backup made by backup.sh.
#
#   MONGODB_URI=mongodb://... BACKUP_PASSPHRASE=... ./deploy/restore.sh backups/kids-connect-....enc
#
# The data goes into the database named in MONGODB_URI. Documents that already
# exist are left as they are; set RESTORE_DROP=true to replace the existing
# collections instead (stop the API first).
# Practise this on a spare database every few months: an untested backup is a hope.
set -euo pipefail

file="${1:?Usage: restore.sh <backup file>}"
: "${MONGODB_URI:?Set MONGODB_URI}"
: "${BACKUP_PASSPHRASE:?Set BACKUP_PASSPHRASE}"
MONGO_IMAGE="${MONGO_IMAGE:-mongo:7}"

if [ -f "$file.sha256" ]; then
  (cd "$(dirname "$file")" && sha256sum -c --quiet "$(basename "$file").sha256")
  echo "Checksum OK"
fi

# The database named in MONGODB_URI receives the data, whatever it was called when dumped.
target_db="$(printf '%s' "$MONGODB_URI" | sed -E 's#^mongodb(\+srv)?://[^/]*/?##; s#\?.*$##')"
if [ -z "$target_db" ]; then
  echo "MONGODB_URI must name the database, e.g. mongodb://host:27017/kids_connect" >&2
  exit 1
fi

# mongorestore would treat a database in the URI as a filter, so give it the server only.
server_uri="$(printf '%s' "$MONGODB_URI" | sed -E 's#^(mongodb(\+srv)?://[^/?]*)/?[^?]*#\1/#')"

drop=()
if [ "${RESTORE_DROP:-false}" = "true" ]; then drop=(--drop); fi

run() {
  if command -v mongorestore >/dev/null 2>&1; then
    "$@"
  else
    docker run --rm -i --network host "$MONGO_IMAGE" "$@"
  fi
}

openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -pass env:BACKUP_PASSPHRASE -in "$file" |
  run mongorestore --uri="$server_uri" --archive --gzip --quiet \
    --nsFrom='$db$.$col$' --nsTo="$target_db.\$col\$" ${drop[@]+"${drop[@]}"}
echo "Restored $file"
