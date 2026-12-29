#!/usr/bin/env bash
# Backs up and restores a real Huginn in throwaway containers, and checks that everything written
# before the backup comes back. Needs Docker, Node 24 and `pnpm run build` in api/.
set -euo pipefail
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
root=$(cd "$here/../.." && pwd)
work=$(mktemp -d)

# A project of its own, so this can't touch a Huginn that runs on the same machine.
export COMPOSE_PROJECT_NAME=huginn-backup-test
export HUGINN_COMPOSE=${HUGINN_COMPOSE:-docker compose}
export HUGINN_COMPOSE_FILES=$root/docker-compose.prod.yml:$here/compose.yml
export HUGINN_ENV_FILE=$work/env HUGINN_BACKUP_DIR=$work/backups
cat >"$HUGINN_ENV_FILE" <<'ENV'
HUGINN_URL=http://localhost:3900
POSTGRES_PASSWORD=throwaway
TURN_SECRET=unused
ENV
source "$root/scripts/common.sh"
finish() {
  status=$?
  ((status == 0)) || compose logs --tail 20 >&2 || true
  compose down --volumes --timeout 1 || true
  rm -rf "$work"
  exit "$status"
}
trap finish EXIT
fail() { die "test failed: $*"; }
client() { node "$here/client.mjs" "$work/state.json" "$1"; }
sums_of_photos() { compose exec -T api sh -c 'cd uploads && find . -type f | sort | xargs sha256sum'; }

# A line per table with a checksum of its rows, so a table added later is covered too. Left out:
# what a restore changes on purpose.
tables() {
  sql huginn <<'SQL'
SELECT format('SELECT %L, count(*), md5(string_agg(%s, %L ORDER BY %s)) FROM %I t;',
  relname, r, chr(10), r, relname)
FROM pg_class CROSS JOIN LATERAL (SELECT CASE relname
    WHEN 'user' THEN $$(to_jsonb(t) - 'updateSeq')::text$$
    WHEN 'key_package' THEN $$(to_jsonb(t) - 'package')::text$$
    ELSE $$to_jsonb(t)::text$$ END AS r) AS x
WHERE relkind = 'r' AND relnamespace = 'public'::regnamespace AND relname <> 'user_update'
ORDER BY relname \gexec
SQL
}

compose down --volumes --timeout 1
compose up -d postgres api
client before
photos=$(sums_of_photos)
rows=$(tables)
[[ -n $photos ]] || fail 'there is no photo to back up'

echo '--- a backup can be checked without touching anything'
backup=$("$root/scripts/backup.sh")
[[ $(stat -c %a "$backup") == 700 ]] || fail 'others can read the backup'
[[ $("$root/scripts/restore.sh" --check latest) == *'2 people, 2 chats, 3 messages'*'1 photos'* ]] ||
  fail '--check'

echo '--- a damaged backup is refused'
cp -r "$backup" "$work/damaged"
truncate -s -100 "$work/damaged/database.dump"
! "$root/scripts/restore.sh" --yes "$work/damaged" || fail 'restored a damaged backup'
# Also when the checksums don't give it away.
(cd "$work/damaged" && sha256sum database.dump uploads.tar.gz >SHA256SUMS)
! "$root/scripts/restore.sh" --yes "$work/damaged" || fail 'restored a cut-off dump'

echo '--- everything written before the backup comes back'
client after # changes and adds things the restore must undo
compose exec -T api sh -c 'rm -r uploads/avatars'
"$root/scripts/restore.sh" --yes "$backup"
restored=$(tables)
diff <(echo "$rows") <(echo "$restored") || fail 'some rows differ'
for table in message mls_group key_package session; do
  grep -q "^$table|[1-9]" <<<"$restored" || fail "the test wrote nothing to $table"
done
[[ $(sql huginn <<<'SELECT count(package) FROM key_package') == 0 ]] || fail 'a used key can be handed out'
client restored
[[ $(sums_of_photos) == "$photos" ]] || fail 'the photos differ'
databases=$(sql postgres <<<"SELECT datname FROM pg_database WHERE datname LIKE 'huginn%' ORDER BY 1")
[[ $databases == huginn$'\n'huginn_before_* && $(wc -l <<<"$databases") == 2 ]] ||
  fail "unexpected databases: $databases"

echo '--- only the newest backups are kept, and nothing else is deleted'
mkdir "$HUGINN_BACKUP_DIR/by-hand"
sleep 1
second=$("$root/scripts/backup.sh")
sleep 1
third=$(KEEP=2 "$root/scripts/backup.sh")
[[ $(ls "$HUGINN_BACKUP_DIR") == "$(printf '%s\n' by-hand "$(basename "$second")" "$(basename "$third")")" ]] ||
  fail "wrong backups left: $(ls "$HUGINN_BACKUP_DIR")"

echo 'Backup and restore work.'
