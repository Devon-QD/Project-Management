#!/usr/bin/env bash
# Prove the newest backup restores: load it into a throwaway postgres:16
# container (never the live pm-tu-postgres), count rows in key tables, then
# delete the container. Safe to run any time; touches no live data.
#
#   sudo ./scripts/ops/pm-tu-restore-test.sh                 # newest dump
#   sudo ./scripts/ops/pm-tu-restore-test.sh /path/x.dump    # specific dump
set -euo pipefail

BACKUP_DIR="${PM_TU_BACKUP_DIR:-/var/backups/pm-tu}"
DUMP="${1:-$(ls -1t "$BACKUP_DIR"/pmtu-*.dump 2>/dev/null | head -n1 || true)}"
[[ -n "$DUMP" && -f "$DUMP" ]] || { echo "no dump found in $BACKUP_DIR" >&2; exit 1; }

NAME="pm-tu-restore-test-$$"
cleanup() { docker rm -f "$NAME" >/dev/null 2>&1 || true; }
trap cleanup EXIT

echo "restore test: $DUMP"
docker run -d --name "$NAME" -e POSTGRES_PASSWORD=restoretest -e POSTGRES_USER=pmtu \
  -e POSTGRES_DB=pmtu postgres:16 >/dev/null
for _ in $(seq 1 60); do
  docker exec "$NAME" pg_isready -U pmtu -d pmtu >/dev/null 2>&1 && break
  sleep 1
done

docker exec -i "$NAME" pg_restore -U pmtu -d pmtu --no-owner --no-acl --exit-on-error <"$DUMP"

echo "row counts:"
for t in users projects tasks purchase_orders budget_lines audit_log; do
  n="$(docker exec "$NAME" psql -U pmtu -d pmtu -tAc "SELECT count(*) FROM \"$t\"" 2>/dev/null || echo "missing")"
  printf '  %-18s %s\n' "$t" "$n"
done
users="$(docker exec "$NAME" psql -U pmtu -d pmtu -tAc 'SELECT count(*) FROM users')"
[[ "${users:-0}" -gt 0 ]] || { echo "FAIL: restored database has no users" >&2; exit 1; }
echo "OK: backup restores cleanly"
