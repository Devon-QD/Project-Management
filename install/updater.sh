#!/usr/bin/env bash
# EdgeProjects host updater (1.53.0). install.sh puts this in /opt/edgeprojects
# and runs it every 30 seconds with a systemd timer (edgeprojects-updater).
#
# It never updates on its own. Each run it:
#   1. tells the app it is alive (update/updater.json on the data volume),
#   2. looks for update/request.json, which the app writes only when an Admin
#      presses Install update in Settings → Updates,
#   3. if there is one: downloads that version's bundle from the GitHub
#      release, checks its sha256, and runs the bundle's install.sh, which
#      backs up the database and replaces the app. Progress goes to
#      update/status.json for the page; the full log to logs/update-<ver>.log.
#   4. if the new version does not come up, starts the previous image again.
#
# Env (tests): PM_TU_INSTALL_DIR, PM_TU_UPDATE_DOWNLOAD_BASE (e.g. file:///x).

set -uo pipefail

UPDATER_VERSION=1
INSTALL_DIR="${PM_TU_INSTALL_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)}"
ENV_FILE="$INSTALL_DIR/stack.env"
[ -f "$ENV_FILE" ] || { echo "updater: no $ENV_FILE" >&2; exit 1; }

get_env() {
  local line
  line="$(grep -E "^$1=" "$ENV_FILE" 2>/dev/null | tail -n1)" || true
  line="${line#*=}"; line="${line%\'}"; line="${line#\'}"; line="${line%\"}"; line="${line#\"}"
  printf '%s' "$line"
}

NAME="$(get_env PM_TU_NAME)"; NAME="${NAME:-pm-tu}"
PROJECT="$(get_env PM_TU_COMPOSE_PROJECT)"; PROJECT="${PROJECT:-edgeprojects}"
REPO="$(get_env PM_TU_UPDATE_REPO)"; REPO="${REPO:-Devon-QD/Project-Management}"
[[ "$REPO" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] || { echo "updater: bad PM_TU_UPDATE_REPO" >&2; exit 1; }
BASE="${PM_TU_UPDATE_DOWNLOAD_BASE:-https://github.com/$REPO/releases/download}"
APP_C="$NAME-app"
APPDATA_VOLUME="$(get_env PM_TU_APPDATA_VOLUME)"; APPDATA_VOLUME="${APPDATA_VOLUME:-$NAME-data}"

exec 9>"$INSTALL_DIR/.updater.lock"
flock -n 9 || exit 0

now() { date -u +%Y-%m-%dT%H:%M:%SZ; }
running() { [ "$(docker container inspect -f '{{.State.Running}}' "$APP_C" 2>/dev/null)" = "true" ]; }
json_str() { # escape for a JSON string value
  printf '%s' "$1" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g' -e 's/\t/ /g' | awk 'BEGIN{ORS=""} NR>1{print "\\n"} {print}'
}

# Write a file into the app's update/ folder as the app's own user, through
# the running app, or a throwaway container while the app is down.
put_file() { # name, content
  local image
  if running && printf '%s' "$2" | docker exec -i -u node "$APP_C" sh -c "mkdir -p /app/.data/update && cat > /app/.data/update/$1.tmp && mv /app/.data/update/$1.tmp /app/.data/update/$1" 2>/dev/null; then
    return 0
  fi
  image="$(get_env PM_TU_APP_IMAGE)"
  [ -n "$image" ] || return 1
  printf '%s' "$2" | docker run --rm -i -u 1000:1000 -v "$APPDATA_VOLUME:/d" --entrypoint sh "$image" \
    -c "mkdir -p /d/update && cat > /d/update/$1.tmp && mv /d/update/$1.tmp /d/update/$1" >/dev/null 2>&1
}

status() { # state, version, from, message
  put_file status.json "{\"state\":\"$1\",\"version\":\"$2\",\"from_version\":\"$3\",\"message\":\"$(json_str "${4:-}")\",\"at\":\"$(now)\"}"
}

running || exit 0
put_file updater.json "{\"seen_at\":\"$(now)\",\"version\":\"$UPDATER_VERSION\"}" || true

req="$(docker exec -u node "$APP_C" sh -c 'cat /app/.data/update/request.json 2>/dev/null' 2>/dev/null || true)"
[ -n "$req" ] || exit 0
docker exec -u node "$APP_C" rm -f /app/.data/update/request.json >/dev/null 2>&1 || true

field() { printf '%s' "$req" | tr -d '\n' | sed -n "s/.*\"$1\"[[:space:]]*:[[:space:]]*\"\\([^\"]*\\)\".*/\\1/p"; }
VERSION="$(field version)"
FROM="$(field from_version)"
if ! [[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  status failed "${VERSION:-?}" "$FROM" "The update request named no valid version."
  exit 1
fi

mkdir -p "$INSTALL_DIR/releases" "$INSTALL_DIR/logs"
LOG="$INSTALL_DIR/logs/update-$VERSION.log"
BUNDLE="edgeprojects-$VERSION-linux-amd64"
WORK="$INSTALL_DIR/releases"
OLD_IMAGE="$(get_env PM_TU_APP_IMAGE)"
{
  echo "== $(now) update $FROM -> $VERSION requested"
  printf '%s\n' "$req"
} >>"$LOG"

fail() {
  echo "== $(now) FAILED: $1" >>"$LOG"
  status failed "$VERSION" "$FROM" "$1"
  rm -rf "${WORK:?}/$BUNDLE" "$WORK/$BUNDLE.tar.gz" "$WORK/$BUNDLE.tar.gz.sha256"
  exit 1
}

status downloading "$VERSION" "$FROM"
echo "== $(now) downloading $BASE/v$VERSION/$BUNDLE.tar.gz" >>"$LOG"
curl -fsSL --retry 3 -o "$WORK/$BUNDLE.tar.gz.sha256" "$BASE/v$VERSION/$BUNDLE.tar.gz.sha256" >>"$LOG" 2>&1 \
  || fail "Couldn't download the checksum for $VERSION."
curl -fsSL --retry 3 -o "$WORK/$BUNDLE.tar.gz" "$BASE/v$VERSION/$BUNDLE.tar.gz" >>"$LOG" 2>&1 \
  || fail "Couldn't download the $VERSION bundle."
( cd "$WORK" && sha256sum -c "$BUNDLE.tar.gz.sha256" ) >>"$LOG" 2>&1 \
  || fail "The downloaded bundle is damaged (checksum mismatch). Nothing was changed."
rm -rf "${WORK:?}/$BUNDLE"
tar -xzf "$WORK/$BUNDLE.tar.gz" -C "$WORK" >>"$LOG" 2>&1 || fail "Couldn't unpack the bundle."
rm -f "$WORK/$BUNDLE.tar.gz"
[ "$(cat "$WORK/$BUNDLE/VERSION" 2>/dev/null)" = "$VERSION" ] || fail "The bundle is not version $VERSION."

status installing "$VERSION" "$FROM"
echo "== $(now) installing" >>"$LOG"
if PM_TU_NAME="$NAME" PM_TU_COMPOSE_PROJECT="$PROJECT" \
  "$WORK/$BUNDLE/install.sh" --yes --dir "$INSTALL_DIR" >>"$LOG" 2>&1; then
  rm -rf "${WORK:?}/$BUNDLE" "$WORK/$BUNDLE.tar.gz.sha256"
  # Keep this version's image and the one before it; drop older ones.
  docker images pm-tu-app --format '{{.Tag}}' | grep -E '^[0-9]+\.[0-9]+\.[0-9]+$' | sort -V | head -n -2 |
    while read -r tag; do docker rmi "pm-tu-app:$tag" >/dev/null 2>&1 || true; done
  echo "== $(now) done" >>"$LOG"
  status done "$VERSION" "$FROM" ""
  exit 0
fi

# install.sh stopped: put the previous version back if the app isn't healthy.
reason="$(grep -E 'error:' "$LOG" | tail -n1 | sed 's/\x1b\[[0-9;]*m//g')"
if [ -n "$OLD_IMAGE" ] && docker image inspect "$OLD_IMAGE" >/dev/null 2>&1 && [ "$(get_env PM_TU_APP_IMAGE)" != "$OLD_IMAGE" ]; then
  echo "== $(now) restoring $OLD_IMAGE" >>"$LOG"
  tmp="$(mktemp)"; grep -v -E '^PM_TU_APP_IMAGE=' "$ENV_FILE" >"$tmp"; printf "PM_TU_APP_IMAGE='%s'\n" "$OLD_IMAGE" >>"$tmp"; cat "$tmp" >"$ENV_FILE"; rm -f "$tmp"
  docker compose --project-directory "$INSTALL_DIR" -f "$INSTALL_DIR/docker-compose.yml" --env-file "$ENV_FILE" up -d app >>"$LOG" 2>&1 || true
  reason="${reason:-install.sh failed} The previous version was started again; the database backup from before the update is in $INSTALL_DIR/backups."
fi
fail "${reason:-install.sh failed; see $LOG}"
