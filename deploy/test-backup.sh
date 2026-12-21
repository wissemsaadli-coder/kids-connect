#!/usr/bin/env bash
# Round trip used by CI: write a document, back up, restore into another
# database, and check the document came back. Needs MongoDB on 127.0.0.1:27017.
set -euo pipefail
cd "$(dirname "$0")/.."
export MONGO_IMAGE="${MONGO_IMAGE:-mongo:7}"
export BACKUP_PASSPHRASE="ci-only-passphrase-$RANDOM-$RANDOM"
export BACKUP_DIR="$(mktemp -d)"
mongosh() { docker run --rm --network host "$MONGO_IMAGE" mongosh --quiet "$@"; }

mongosh mongodb://127.0.0.1:27017/kc_backup_src --eval 'db.dropDatabase(); db.marks.insertOne({ pupil: "Amira", mark: 17 })' >/dev/null
MONGODB_URI=mongodb://127.0.0.1:27017/kc_backup_src ./deploy/backup.sh
file="$(ls "$BACKUP_DIR"/*.enc)"

# A wrong passphrase must not restore anything.
if BACKUP_PASSPHRASE=wrong-passphrase-0123456789 MONGODB_URI=mongodb://127.0.0.1:27017/kc_backup_bad \
  ./deploy/restore.sh "$file" 2>/dev/null; then
  echo "restore with a wrong passphrase should fail" >&2
  exit 1
fi

MONGODB_URI=mongodb://127.0.0.1:27017/kc_backup_dst ./deploy/restore.sh "$file"
got="$(mongosh mongodb://127.0.0.1:27017/kc_backup_dst --eval 'print(db.marks.findOne({ pupil: "Amira" }).mark)')"
[ "$got" = "17" ] || { echo "restored mark is '$got', expected 17" >&2; exit 1; }
echo "Backup round trip OK"
mongosh mongodb://127.0.0.1:27017/kc_backup_src --eval 'db.dropDatabase(); db.getSiblingDB("kc_backup_dst").dropDatabase()' >/dev/null
rm -rf "$BACKUP_DIR"
