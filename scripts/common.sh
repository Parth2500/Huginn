# shellcheck shell=bash
# Shared by backup.sh and restore.sh. Not run on its own.
#
# Settings, all optional:
#   HUGINN_COMPOSE        how to run Compose (default: `podman compose`, else `docker compose`)
#   HUGINN_COMPOSE_FILES  Compose files, separated by colons (default: docker-compose.prod.yml)
#   HUGINN_ENV_FILE       default: .env.prod
#   HUGINN_BACKUP_DIR     default: ~/huginn-backups
set -euo pipefail
# Backups hold everyone's messages: only this user may read them.
umask 077

root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
backups=${HUGINN_BACKUP_DIR:-$HOME/huginn-backups}

die() {
  echo "error: $*" >&2
  exit 1
}

if [[ -n ${HUGINN_COMPOSE:-} ]]; then
  read -ra compose_command <<<"$HUGINN_COMPOSE"
elif command -v podman >/dev/null; then
  compose_command=(podman compose)
elif command -v docker >/dev/null; then
  compose_command=(docker compose)
else
  die 'Podman or Docker is needed.'
fi
env_file=${HUGINN_ENV_FILE:-$root/.env.prod}
[[ -f $env_file ]] || die "$env_file doesn't exist (see .env.prod.example)."
IFS=: read -ra compose_files <<<"${HUGINN_COMPOSE_FILES:-$root/docker-compose.prod.yml}"
for file in "${compose_files[@]}"; do
  compose_command+=(-f "$file")
done
compose_command+=(--env-file "$env_file")

compose() { "${compose_command[@]}" "$@"; }
# A command in the Postgres container, with this script's input and output.
in_postgres() { compose exec -T postgres "$@"; }
# SQL in one database, given on standard input; prints bare values and stops at the first error.
sql() { in_postgres psql -U huginn -d "$1" -v ON_ERROR_STOP=1 -qAt; }
# Every finished backup, oldest first. Nothing else in the folder counts.
list_backups() {
  find "$backups" -mindepth 2 -maxdepth 2 \
    -path "$backups/huginn-????????T??????Z/SHA256SUMS" -printf '%h\n' | sort
}
