#!/usr/bin/env bash
# Restores a backup made by backup.sh, or checks that one can be restored.
#
#   scripts/restore.sh --check <backup | latest>   # try it in a throwaway database, then drop that
#   scripts/restore.sh <backup | latest>           # replace the live data (asks first; --yes doesn't)
#
# <backup> is the folder backup.sh printed. Huginn must be running. The backup is first restored
# into a database of its own, so a damaged backup changes nothing. Only then does Huginn stop for a
# moment while the two are swapped. The replaced database is kept as huginn_before_<time>, and
# photos are only added. scripts/common.sh lists the settings.
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"

check=false
yes=false
from=
for arg in "$@"; do
  case $arg in
    --check) check=true ;;
    --yes) yes=true ;;
    -*) die "unknown option $arg" ;;
    *)
      [[ -z $from ]] || die 'name one backup.'
      from=$arg
      ;;
  esac
done
[[ -n $from ]] || die 'usage: restore.sh [--check] [--yes] <backup | latest>'
if [[ $from == latest ]]; then
  from=$(list_backups | tail -n 1)
  [[ -n $from ]] || die "there are no backups in $backups."
fi
[[ -f $from/SHA256SUMS ]] || die "$from isn't a backup."
(cd "$from" && sha256sum --check --quiet SHA256SUMS) || die 'the backup is damaged.'

stamp=$(date -u +%Y%m%dt%H%M%S)
scratch=huginn_restore_$stamp
stopped=false
cleanup() {
  # Whatever went wrong, Huginn should be running again.
  [[ -z $scratch ]] || in_postgres dropdb -U huginn --if-exists "$scratch" </dev/null || true
  if $stopped; then
    compose start api </dev/null || echo 'error: start the API yourself.' >&2
  fi
}
trap cleanup EXIT

in_postgres createdb -U huginn "$scratch" </dev/null
in_postgres pg_restore -U huginn -d "$scratch" --exit-on-error --no-owner <"$from/database.dump"

summary() {
  sql "$1" <<'SQL'
SELECT format('%s people, %s chats, %s messages, the newest from %s',
  (SELECT count(*) FROM "user"), (SELECT count(*) FROM chat), (SELECT count(*) FROM message),
  coalesce((SELECT to_char(max("createdAt"), 'YYYY-MM-DD HH24:MI') FROM message), 'never'));
SQL
}
photos=$(tar -tzf "$from/uploads.tar.gz" | grep -vc '/$' || true)
echo "Backup:  $(summary "$scratch"), $photos photos"
if $check; then
  echo 'This backup can be restored.'
  exit
fi

echo "Now:     $(summary huginn)"
if ! $yes; then
  read -rp 'Replace what is there now with the backup? Type yes: ' answer
  [[ $answer == yes ]] || die 'nothing was changed.'
fi

# Phones and browsers remember the last update they saw, which may be newer than the backup.
# Moving everyone's position past it, with no updates kept, makes each device load afresh.
sql "$scratch" <<'SQL'
BEGIN;
DELETE FROM user_update;
UPDATE "user" SET "updateSeq" = "updateSeq" + 1000000;
-- One-time keys handed out since the backup would be handed out twice. Devices upload new ones.
-- Older backups don't have the table.
DO $$ BEGIN
  IF to_regclass('key_package') IS NOT NULL THEN
    UPDATE key_package SET package = NULL;
  END IF;
END $$;
COMMIT;
SQL

compose exec -T api tar -C /huginn/api -xzf - <"$from/uploads.tar.gz"
stopped=true
compose stop api </dev/null
sql postgres <<SQL
SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname IN ('huginn', '$scratch') \g /dev/null
BEGIN;
ALTER DATABASE huginn RENAME TO huginn_before_$stamp;
ALTER DATABASE $scratch RENAME TO huginn;
COMMIT;
SQL
scratch= # it's the live database now
compose start api </dev/null
stopped=false
echo "Restored. The data from before is in the database huginn_before_$stamp; once you're sure you"
echo "don't need it: ${compose_command[*]} exec postgres dropdb -U huginn huginn_before_$stamp"
