#!/usr/bin/env bash
# Encrypted MongoDB backup, optionally copied to S3.
#
#   MONGODB_URI=mongodb://... BACKUP_PASSPHRASE=... ./deploy/backup.sh
#
# Optional:
#   BACKUP_DIR        where archives are kept (default ./backups)
#   BACKUP_KEEP_DAYS  local archives older than this are deleted (default 14)
#   BACKUP_S3_URI     e.g. s3://kc-backups/prod/ (needs the aws CLI and write access)
#
# The archive is mongodump --gzip, encrypted with AES-256 (openssl, PBKDF2).
# Keep BACKUP_PASSPHRASE in a password manager: without it a backup cannot be read.
# With MongoDB Atlas, also turn on Atlas continuous backup; this script is the
# independent copy. Run it daily (cron or a scheduled task).
set -euo pipefail

: "${MONGODB_URI:?Set MONGODB_URI}"
: "${BACKUP_PASSPHRASE:?Set BACKUP_PASSPHRASE (at least 20 characters)}"
if [ "${#BACKUP_PASSPHRASE}" -lt 20 ]; then
  echo "BACKUP_PASSPHRASE must be at least 20 characters" >&2
  exit 1
fi
BACKUP_DIR="${BACKUP_DIR:-./backups}"
BACKUP_KEEP_DAYS="${BACKUP_KEEP_DAYS:-14}"
MONGO_IMAGE="${MONGO_IMAGE:-mongo:7}"

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"
umask 077
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
file="$BACKUP_DIR/kids-connect-$stamp.archive.gz.enc"

dump() {
  if command -v mongodump >/dev/null 2>&1; then
    mongodump --uri="$MONGODB_URI" --archive --gzip --quiet
  else
    docker run --rm -i --network host -e MONGODB_URI "$MONGO_IMAGE" \
      sh -c 'mongodump --uri="$MONGODB_URI" --archive --gzip --quiet'
  fi
}

dump | openssl enc -aes-256-cbc -pbkdf2 -iter 600000 -salt -pass env:BACKUP_PASSPHRASE -out "$file.part"
mv "$file.part" "$file"
sha256sum "$file" | sed "s#  .*/#  #" > "$file.sha256"
echo "Backup written: $file ($(du -h "$file" | cut -f1))"

if [ -n "${BACKUP_S3_URI:-}" ]; then
  aws s3 cp --only-show-errors --sse AES256 "$file" "$BACKUP_S3_URI"
  aws s3 cp --only-show-errors --sse AES256 "$file.sha256" "$BACKUP_S3_URI"
  echo "Copied to $BACKUP_S3_URI"
fi

find "$BACKUP_DIR" -name 'kids-connect-*.archive.gz.enc*' -mtime +"$BACKUP_KEEP_DAYS" -delete
