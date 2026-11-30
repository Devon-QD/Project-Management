#!/usr/bin/env bash
# Daily Postgres dump for live PM-TU (Docker container pm-tu-postgres).
# Backups stay on this host disk under /var/backups/pm-tu (server moves sites).
# See PORTAINER_DEPLOYMENT.md §6.
set -euo pipefail

CONTAINER="${PM_TU_PG_CONTAINER:-pm-tu-postgres}"
BACKUP_DIR="${PM_TU_BACKUP_DIR:-/var/backups/pm-tu}"
RETENTION_DAYS="${PM_TU_BACKUP_RETENTION_DAYS:-14}"
KEEP_UPLOADS="${PM_TU_BACKUP_UPLOADS:-0}"
UPLOADS_VOLUME="${PM_TU_DATA_VOLUME:-pm-tu-data}"
LOG_FILE="${PM_TU_BACKUP_LOG:-/var/log/pm-tu-backup.log}"
TMP_IN_CONTAINER="/tmp/pmtu-backup-$$.dump"

log() {
  local line
  line="$(date -u +'%Y-%m-%dT%H:%M:%SZ') $*"
  if [[ -w "$(dirname "$LOG_FILE")" ]] || [[ -w "$LOG_FILE" ]]; then
    printf '%s\n' "$line" | tee -a "$LOG_FILE" >&2
  else
    printf '%s\n' "$line" >&2
  fi
}

die() {
  log "ERROR: $*"
  exit 1
}

require_cmd() {
  command -v "$1" >/dev/null 2>&1 || die "missing command: $1"
}

require_cmd docker
require_cmd date

docker info >/dev/null 2>&1 || die "docker not usable (need root or docker group)"

docker inspect -f '{{.State.Running}}' "$CONTAINER" 2>/dev/null | grep -qx true \
  || die "container $CONTAINER is not running"

# Read DB identity from the live stack env (never print password).
PG_USER="$(docker exec "$CONTAINER" printenv POSTGRES_USER 2>/dev/null || true)"
PG_DB="$(docker exec "$CONTAINER" printenv POSTGRES_DB 2>/dev/null || true)"
PG_USER="${PG_USER:-pmtu}"
PG_DB="${PG_DB:-pmtu}"

umask 077
mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT_FILE="${BACKUP_DIR}/pmtu-${STAMP}.dump"

cleanup_container_tmp() {
  docker exec "$CONTAINER" rm -f "$TMP_IN_CONTAINER" >/dev/null 2>&1 || true
}
trap cleanup_container_tmp EXIT

log "starting dump container=$CONTAINER db=$PG_DB user=$PG_USER → $OUT_FILE"

# Local socket inside the image is trust — no password on argv.
docker exec "$CONTAINER" pg_dump \
  -U "$PG_USER" -d "$PG_DB" \
  --no-owner --no-acl \
  --format=custom --compress=6 \
  -f "$TMP_IN_CONTAINER" \
  || die "pg_dump failed"

docker cp "${CONTAINER}:${TMP_IN_CONTAINER}" "$OUT_FILE" \
  || die "docker cp failed"

chmod 600 "$OUT_FILE"
BYTES="$(wc -c <"$OUT_FILE" | tr -d ' ')"
[[ "$BYTES" -gt 0 ]] || die "dump file is empty: $OUT_FILE"

# Integrity check without restoring (list TOC).
docker exec -i "$CONTAINER" pg_restore -l >/dev/null <"$OUT_FILE" \
  || die "pg_restore -l failed (corrupt dump?): $OUT_FILE"

log "ok dump bytes=$BYTES file=$OUT_FILE"

# Optional: snapshot uploads volume (files/, secrets.key). Off by default.
if [[ "$KEEP_UPLOADS" == "1" ]]; then
  UP_OUT="${BACKUP_DIR}/pm-tu-data-${STAMP}.tar.gz"
  log "copying uploads volume=$UPLOADS_VOLUME → $UP_OUT"
  docker run --rm \
    -v "${UPLOADS_VOLUME}:/data:ro" \
    -v "${BACKUP_DIR}:/out" \
    alpine:3.20 \
    tar -czf "/out/$(basename "$UP_OUT")" -C /data . \
    || die "uploads volume tar failed"
  chmod 600 "$UP_OUT"
  log "ok uploads bytes=$(wc -c <"$UP_OUT" | tr -d ' ') file=$UP_OUT"
fi

# Retention: delete dumps older than RETENTION_DAYS (keep 7–14 typically).
find "$BACKUP_DIR" -maxdepth 1 -type f \( -name 'pmtu-*.dump' -o -name 'pm-tu-data-*.tar.gz' \) \
  -mtime "+${RETENTION_DAYS}" -print -delete \
  | while read -r old; do log "retention removed $old"; done || true

log "done retention_days=${RETENTION_DAYS}"
printf '%s\n' "$OUT_FILE"
