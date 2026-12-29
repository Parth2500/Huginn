#!/usr/bin/env bash
# Backs up a running Huginn (docker-compose.prod.yml): the database and the profile photos.
#
#   scripts/backup.sh
#
# Writes ~/huginn-backups/huginn-<UTC time>/ and prints its path. Huginn keeps running. Then
# deletes all but the newest KEEP backups (default 14; KEEP=0 keeps them all). Only folders this
# script finished are ever deleted. scripts/common.sh lists the other settings.
#
# .env.prod is not included, because it holds secrets: keep a copy of it somewhere safe.
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"

keep=${KEEP:-14}
[[ $keep =~ ^[0-9]+$ ]] || die 'KEEP must be a number.'

mkdir -p "$backups"
name=huginn-$(date -u +%Y%m%dT%H%M%SZ)
# A backup only gets its real name once it is complete.
partial=$(mktemp -d "$backups/.partial-XXXXXX")
trap 'rm -rf "$partial"' EXIT

# The database first: a photo added after it is only an extra file.
in_postgres pg_dump -U huginn -d huginn --format=custom >"$partial/database.dump"
compose exec -T api tar -C /huginn/api -czf - uploads >"$partial/uploads.tar.gz"

# Readable from end to end, not just written.
in_postgres pg_restore --file=/dev/null <"$partial/database.dump"
gzip -t "$partial/uploads.tar.gz"
(cd "$partial" && sha256sum database.dump uploads.tar.gz >SHA256SUMS)

[[ ! -e $backups/$name ]] || die "$backups/$name already exists."
mv "$partial" "$backups/$name"
echo "$backups/$name"

if ((keep > 0)); then
  list_backups | head -n "-$keep" | while read -r folder; do
    rm -r -- "$folder"
    echo "Deleted old backup $folder" >&2
  done
fi
