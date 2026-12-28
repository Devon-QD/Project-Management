#!/usr/bin/env bash
# EdgeProjects installer for a Linux machine with Docker.
#
#   sudo ./install.sh            # new install, or upgrade of the one already here
#   sudo ./install.sh --yes      # same, without questions (installs Docker if missing)
#
# New machine (no earlier install found):
#   - creates /opt/edgeprojects with a stack.env of freshly generated secrets,
#   - starts Postgres and the app on port 3001,
#   - the empty database gets one Admin, `administrator`, with a random
#     password shown once at the end (the app asks for a new one at that
#     first sign-in). Only its hash is stored, in stack.env.
#
# Earlier install found (containers, data volume, or /opt/edgeprojects):
#   - keeps its settings and secrets (read from stack.env or the running
#     containers) and its data volumes,
#   - backs up the database to /opt/edgeprojects/backups first,
#   - replaces the old app with this version. Existing people, passwords
#     and projects are untouched; no administrator account is added.
#
# Both also set up the updater (systemd timer edgeprojects-updater): new
# versions published on GitHub show in Settings → Updates, and install only
# when an Admin presses Install update there.
#
# Options:
#   --yes               answer yes to every question
#   --port <n>          web port on this machine (new installs; default 3001)
#   --url <url>         address people type, e.g. http://10.1.1.40:3001
#                       (new installs; default http://<this machine's IP>:<port>)
#   --dir <path>        install folder (default /opt/edgeprojects)
#   --allow-downgrade   install even if the machine runs a newer version
#
# Env: PM_TU_WORKERS (new installs; default sized from CPUs and RAM).
# Testing only: PM_TU_NAME (container/volume prefix, default pm-tu),
# PM_TU_COMPOSE_PROJECT (default edgeprojects).

set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
INSTALL_DIR=/opt/edgeprojects
NAME="${PM_TU_NAME:-pm-tu}"
PROJECT="${PM_TU_COMPOSE_PROJECT:-edgeprojects}"
PORT=""
URL=""
ASSUME_YES=0
ALLOW_DOWNGRADE=0

say() { printf '\033[1m==>\033[0m %s\n' "$*"; }
warn() { printf '\033[33mwarning:\033[0m %s\n' "$*" >&2; }
die() { printf '\033[31merror:\033[0m %s\n' "$*" >&2; exit 1; }

while [ $# -gt 0 ]; do
  case "$1" in
    --yes|-y) ASSUME_YES=1 ;;
    --port) PORT="${2:?--port needs a value}"; shift ;;
    --url) URL="${2:?--url needs a value}"; shift ;;
    --dir) INSTALL_DIR="${2:?--dir needs a value}"; shift ;;
    --allow-downgrade) ALLOW_DOWNGRADE=1 ;;
    -h|--help) sed -n '2,33p' "$0"; exit 0 ;;
    *) die "unknown option $1 (see --help)" ;;
  esac
  shift
done

ADMIN_PASSWORD=""
show_password_if_stopped() {
  [ -n "$ADMIN_PASSWORD" ] || return 0
  warn "the installation did not finish. Fix the problem and run install.sh again; then sign in as administrator with this password, which is not shown again: $ADMIN_PASSWORD"
}

confirm() {
  [ "$ASSUME_YES" = 1 ] && return 0
  [ -t 0 ] || die "$1 — rerun with --yes to accept"
  local reply
  read -r -p "$1 [y/N] " reply
  [[ "$reply" =~ ^[Yy] ]]
}

# ---------------------------------------------------------------- Docker
if ! command -v docker >/dev/null 2>&1; then
  say "Docker is not installed."
  confirm "Install Docker now from get.docker.com?" || die "Docker is required."
  command -v curl >/dev/null 2>&1 || die "curl is required to install Docker."
  curl -fsSL https://get.docker.com | sh
  systemctl enable --now docker >/dev/null 2>&1 || true
fi
docker info >/dev/null 2>&1 || die "cannot talk to Docker. Run with sudo, or add this user to the docker group."
docker compose version >/dev/null 2>&1 || die "the Docker Compose plugin is missing (package docker-compose-plugin)."

# ---------------------------------------------------------------- images
VERSION="$(cat "$HERE/VERSION" 2>/dev/null || true)"
[ -n "$VERSION" ] || die "VERSION file missing next to install.sh (use the release bundle)."
APP_IMAGE="pm-tu-app:$VERSION"
shopt -s nullglob
for tarball in "$HERE"/images/*.tar "$HERE"/images/*.tar.gz; do
  say "Loading $(basename "$tarball")"
  docker load -i "$tarball" >/dev/null
done
shopt -u nullglob
docker image inspect "$APP_IMAGE" >/dev/null 2>&1 || die "image $APP_IMAGE not found (images/ folder missing from the bundle?)."
docker image inspect postgres:16 >/dev/null 2>&1 || docker pull postgres:16 >/dev/null || die "image postgres:16 not available."

# ---------------------------------------------------------------- detect
exists_container() { docker container inspect "$1" >/dev/null 2>&1; }
exists_volume() { docker volume inspect "$1" >/dev/null 2>&1; }
running() { [ "$(docker container inspect -f '{{.State.Running}}' "$1" 2>/dev/null)" = "true" ]; }
container_env() { docker container inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$1" 2>/dev/null; }
mount_volume() { # container, destination → named volume (empty if none)
  docker container inspect -f "{{range .Mounts}}{{if eq .Destination \"$2\"}}{{if eq .Type \"volume\"}}{{.Name}}{{end}}{{end}}{{end}}" "$1" 2>/dev/null
}

APP_C="$NAME-app"
PG_C="$NAME-postgres"
ENV_FILE="$INSTALL_DIR/stack.env"
PGDATA_VOLUME="$NAME-pgdata"
APPDATA_VOLUME="$NAME-data"

MODE=new
if [ -f "$ENV_FILE" ] || exists_container "$APP_C" || exists_container "$PG_C" || exists_volume "$PGDATA_VOLUME"; then
  MODE=upgrade
fi
# An earlier install may keep its data in differently named volumes.
if exists_container "$PG_C"; then
  v="$(mount_volume "$PG_C" /var/lib/postgresql/data)"; [ -n "$v" ] && PGDATA_VOLUME="$v"
fi
if exists_container "$APP_C"; then
  v="$(mount_volume "$APP_C" /app/.data)"; [ -n "$v" ] && APPDATA_VOLUME="$v"
fi

mkdir -p "$INSTALL_DIR/backups"
chmod 700 "$INSTALL_DIR"

# KEY=VALUE lines → stack.env. Values are single-quoted (literal for Compose).
set_env() { # file key value
  local file="$1" key="$2" value="$3" tmp
  case "$value" in *"'"*) die "$key contains a single quote; edit $file by hand." ;; esac
  tmp="$(mktemp)"
  grep -v -E "^${key}=" "$file" >"$tmp" 2>/dev/null || true
  printf "%s='%s'\n" "$key" "$value" >>"$tmp"
  cat "$tmp" >"$file"; rm -f "$tmp"
}
get_env() { # file key → value (quotes stripped)
  local line
  line="$(grep -E "^$2=" "$1" 2>/dev/null | tail -n1)" || true
  line="${line#*=}"; line="${line%\'}"; line="${line#\'}"; line="${line%\"}"; line="${line#\"}"
  printf '%s' "$line"
}
rand_hex() { od -An -N"$1" -tx1 /dev/urandom | tr -d ' \n'; }

# Env the compose file sets itself (or the image does): never copied over.
SKIP_KEYS='^(PATH|HOSTNAME|HOME|TERM|NODE_VERSION|YARN_VERSION|NODE_ENV|JAVA_HOME|LANG|DATABASE_URL|DATA_BACKEND|PM_TU_REQUIRE_PG|NEXT_MANUAL_SIG_HANDLE|PORT|PM_TU_HOST|PM_TU_PORT|PM_TU_DATA_DIR|PM_TU_BACKUP_DIR|PLAYWRIGHT_BROWSERS_PATH|NEXT_TELEMETRY_DISABLED)$'

OLD_VERSION=""
if [ "$MODE" = upgrade ]; then
  if exists_container "$APP_C"; then
    OLD_VERSION="$(docker container inspect -f '{{.Config.Image}}' "$APP_C" 2>/dev/null || true)"
    if running "$APP_C"; then
      v="$(docker exec "$APP_C" node -p "require('/app/package.json').version" 2>/dev/null || true)"
      [ -n "$v" ] && OLD_VERSION="$v"
    fi
  elif [ -f "$ENV_FILE" ]; then
    OLD_VERSION="$(get_env "$ENV_FILE" PM_TU_APP_IMAGE)"
  fi
  OLD_VERSION="${OLD_VERSION##*:}"
  say "Found an earlier install${OLD_VERSION:+ (version $OLD_VERSION)}: upgrading it to $VERSION. Data is kept."
  if [[ "$OLD_VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] && [ "$OLD_VERSION" != "$VERSION" ]; then
    newest="$(printf '%s\n%s\n' "$OLD_VERSION" "$VERSION" | sort -V | tail -n1)"
    if [ "$newest" = "$OLD_VERSION" ] && [ "$ALLOW_DOWNGRADE" != 1 ]; then
      die "this machine runs $OLD_VERSION, newer than $VERSION. Use --allow-downgrade to install the older version anyway."
    fi
  fi

  # Settings: stack.env if this installer wrote one, else the old containers.
  if [ ! -f "$ENV_FILE" ]; then
    exists_container "$APP_C" || die "no $ENV_FILE and no $APP_C container to read settings from; cannot reuse the existing database safely."
    say "Reading settings from the running containers"
    : >"$ENV_FILE"
    chmod 600 "$ENV_FILE"
    while IFS= read -r line; do
      [ -n "$line" ] || continue
      key="${line%%=*}"; value="${line#*=}"
      [[ "$key" =~ $SKIP_KEYS ]] && continue
      set_env "$ENV_FILE" "$key" "$value"
    done < <(container_env "$APP_C")
    if exists_container "$PG_C"; then
      pg_env="$(container_env "$PG_C")"
      for pair in POSTGRES_USER:POSTGRES_USER POSTGRES_DB:POSTGRES_DB POSTGRES_PASSWORD:PM_TU_PG_PASSWORD; do
        v="$(printf '%s\n' "$pg_env" | grep -E "^${pair%%:*}=" | head -n1 | cut -d= -f2-)"
        [ -n "$v" ] && set_env "$ENV_FILE" "${pair##*:}" "$v"
      done
    fi
  fi
  [ -n "$(get_env "$ENV_FILE" PM_TU_PG_PASSWORD)" ] || die "could not find the database password of the earlier install (PM_TU_PG_PASSWORD). Add it to $ENV_FILE and rerun."
  if [ -z "$(get_env "$ENV_FILE" AUTH_SECRET)" ]; then
    warn "no AUTH_SECRET found; generating one (everyone signs in again)."
    set_env "$ENV_FILE" AUTH_SECRET "$(rand_hex 32)"
  fi
else
  say "No earlier install found: setting up a new install of $VERSION."
  [ -n "$PORT" ] || PORT=3001
  ip="$(hostname -I 2>/dev/null | awk '{print $1}')"; [ -n "$ip" ] || ip=127.0.0.1
  [ -n "$URL" ] || URL="http://$ip:$PORT"
  host="$(printf '%s' "$URL" | sed -E 's#^[a-z]+://##; s#[:/].*$##')"
  origins="$host"; [ "$host" != "$ip" ] && origins="$origins,$ip"
  origins="$origins,$(hostname 2>/dev/null || echo localhost)"
  : >"$ENV_FILE"
  chmod 600 "$ENV_FILE"
  set_env "$ENV_FILE" PM_TU_PROVISION standalone
  set_env "$ENV_FILE" AUTH_MODE local
  set_env "$ENV_FILE" AUTH_SECRET "$(rand_hex 32)"
  set_env "$ENV_FILE" PM_TU_SECRETS_KEY "$(rand_hex 32)"
  set_env "$ENV_FILE" POSTGRES_USER pmtu
  set_env "$ENV_FILE" POSTGRES_DB pmtu
  set_env "$ENV_FILE" PM_TU_PG_PASSWORD "$(rand_hex 24)"
  # First password: random, shown once below. The app only gets its hash.
  # No logging: Docker would write the password to a log file.
  made="$(docker run --rm --network none --log-driver none --entrypoint node "$APP_IMAGE" -e '
    const c = require("node:crypto");
    const abc = "abcdefghjkmnpqrstuvwxyz23456789";
    const group = () => Array.from({ length: 4 }, () => abc[c.randomInt(abc.length)]).join("");
    const password = [group(), group(), group(), group()].join("-");
    const salt = c.randomBytes(16);
    const hash = c.scryptSync(password, salt, 32, { N: 16384, r: 8, p: 1 });
    console.log(password + " " + ["scrypt", 16384, 8, 1, salt.toString("base64url"), hash.toString("base64url")].join("$"));
  ')" || die "could not create the administrator password."
  [[ "$made" == *" scrypt\$"* ]] || die "could not create the administrator password."
  ADMIN_PASSWORD="${made%% *}"
  set_env "$ENV_FILE" PM_TU_ADMIN_PASSWORD_HASH "${made#* }"
  # Stopped early (error, Ctrl-C)? The password must not be lost: running
  # install.sh again is an upgrade and shows none.
  trap 'show_password_if_stopped' EXIT
  set_env "$ENV_FILE" PM_TU_PG_MAX_CONNECTIONS 200
  # Workers default to this machine's CPUs and RAM (scripts/pm-tu-hardware.mjs).
  [ -n "${PM_TU_WORKERS:-}" ] && set_env "$ENV_FILE" PM_TU_WORKERS "$PM_TU_WORKERS"
  set_env "$ENV_FILE" PM_TU_PUBLIC_URL "$URL"
  set_env "$ENV_FILE" PM_TU_ACTION_ORIGINS "$origins"
  case "$URL" in https://*) set_env "$ENV_FILE" PM_TU_TLS 1 ;; *) set_env "$ENV_FILE" PM_TU_TLS 0 ;; esac
fi

# Values this installer owns, refreshed on every run.
set_env "$ENV_FILE" PM_TU_APP_IMAGE "$APP_IMAGE"
set_env "$ENV_FILE" PM_TU_NAME "$NAME"
set_env "$ENV_FILE" PM_TU_COMPOSE_PROJECT "$PROJECT"
set_env "$ENV_FILE" PM_TU_PGDATA_VOLUME "$PGDATA_VOLUME"
set_env "$ENV_FILE" PM_TU_APPDATA_VOLUME "$APPDATA_VOLUME"
if [ -n "$PORT" ]; then
  set_env "$ENV_FILE" PM_TU_HTTP_PORT "$PORT"
elif [ -z "$(get_env "$ENV_FILE" PM_TU_HTTP_PORT)" ]; then
  p=""
  exists_container "$APP_C" && p="$(docker container inspect -f '{{range $k, $v := .HostConfig.PortBindings}}{{if eq $k "3000/tcp"}}{{range $v}}{{.HostPort}}{{end}}{{end}}{{end}}' "$APP_C" 2>/dev/null || true)"
  set_env "$ENV_FILE" PM_TU_HTTP_PORT "${p:-3001}"
fi
PORT="$(get_env "$ENV_FILE" PM_TU_HTTP_PORT)"
for v in "$PGDATA_VOLUME" "$APPDATA_VOLUME"; do
  exists_volume "$v" || docker volume create "$v" >/dev/null
done
cp "$HERE/docker-compose.yml" "$INSTALL_DIR/docker-compose.yml"
printf '%s\n' "$VERSION" >"$INSTALL_DIR/VERSION"
# Where Settings → Updates looks for new versions.
[ -n "$(get_env "$ENV_FILE" PM_TU_UPDATE_REPO)" ] || set_env "$ENV_FILE" PM_TU_UPDATE_REPO "Devon-QD/Project-Management"

# Host updater: installs a new version only after an Admin presses Install
# update in the app. Copied via a temp file so a running updater (which may
# be the one calling this script) keeps reading its old copy.
UPDATER_UNIT="$PROJECT-updater"
UPDATER_OK=0
if [ -f "$HERE/updater.sh" ]; then
  cp "$HERE/updater.sh" "$INSTALL_DIR/.updater.sh.new"
  chmod 755 "$INSTALL_DIR/.updater.sh.new"
  mv -f "$INSTALL_DIR/.updater.sh.new" "$INSTALL_DIR/updater.sh"
  if [ "$(id -u)" = 0 ] && command -v systemctl >/dev/null 2>&1 && [ -d /etc/systemd/system ]; then
    cat >"/etc/systemd/system/$UPDATER_UNIT.service" <<EOU
[Unit]
Description=EdgeProjects updater (installs an update only after an Admin asks for it)
After=docker.service
Requires=docker.service

[Service]
Type=oneshot
Environment=PM_TU_INSTALL_DIR=$INSTALL_DIR
ExecStart=$INSTALL_DIR/updater.sh
EOU
    cat >"/etc/systemd/system/$UPDATER_UNIT.timer" <<EOU
[Unit]
Description=Run the EdgeProjects updater every 30 seconds

[Timer]
OnBootSec=1min
OnUnitActiveSec=30s
AccuracySec=5s

[Install]
WantedBy=timers.target
EOU
    systemctl daemon-reload && systemctl enable --now "$UPDATER_UNIT.timer" >/dev/null 2>&1 && UPDATER_OK=1
  fi
  [ "$UPDATER_OK" = 1 ] || warn "updater not set up (needs root and systemd): Settings → Updates will show new versions, but you install them by running install.sh by hand."
fi

compose() { docker compose --project-directory "$INSTALL_DIR" -f "$INSTALL_DIR/docker-compose.yml" --env-file "$ENV_FILE" "$@"; }
PG_USER="$(get_env "$ENV_FILE" POSTGRES_USER)"; PG_USER="${PG_USER:-pmtu}"
PG_DB="$(get_env "$ENV_FILE" POSTGRES_DB)"; PG_DB="${PG_DB:-pmtu}"

wait_pg() {
  for _ in $(seq 1 60); do
    docker exec "$PG_C" pg_isready -U "$PG_USER" -d "$PG_DB" >/dev/null 2>&1 && return 0
    sleep 2
  done
  return 1
}

# ---------------------------------------------------------------- backup + swap
if [ "$MODE" = upgrade ]; then
  backup="$INSTALL_DIR/backups/before-$VERSION-$(date -u +%Y%m%dT%H%M%SZ).dump"
  # Containers from an older setup (Portainer, another compose project) would
  # clash with this one's names: remove the containers, never their volumes.
  for c in "$APP_C" "$PG_C"; do
    if exists_container "$c"; then
      owner="$(docker container inspect -f '{{index .Config.Labels "com.docker.compose.project"}}' "$c" 2>/dev/null || true)"
      if [ "$owner" != "$PROJECT" ]; then
        [ "$c" = "$PG_C" ] && running "$PG_C" && {
          say "Backing up the database to $backup"
          docker exec "$PG_C" pg_dump -U "$PG_USER" -d "$PG_DB" -Fc >"$backup" || die "backup failed; nothing was changed."
        }
        say "Removing old container $c (its data volume stays)"
        docker stop -t 30 "$c" >/dev/null 2>&1 || true
        docker rm "$c" >/dev/null
      fi
    fi
  done
  compose up -d postgres
  wait_pg || die "Postgres did not start; see: docker logs $PG_C"
  if [ ! -s "$backup" ]; then
    say "Backing up the database to $backup"
    docker exec "$PG_C" pg_dump -U "$PG_USER" -d "$PG_DB" -Fc >"$backup" || die "backup failed; the old app is still in place."
  fi
  chmod 600 "$backup"
fi

say "Starting EdgeProjects $VERSION"
compose up -d --remove-orphans

say "Waiting for the app to come up (first start can take a few minutes)"
ok=0
for _ in $(seq 1 120); do
  # /api/health is public on every version; ready = Postgres + LISTEN up.
  if docker exec "$APP_C" node -e "fetch('http://127.0.0.1:3000/api/health',{redirect:'manual'}).then((r)=>r.json()).then((j)=>process.exit(j.persistence?.status==='ok'&&j.persistence?.sql_sot&&j.live?.listening?0:1)).catch(()=>process.exit(1))" >/dev/null 2>&1; then ok=1; break; fi
  if ! running "$APP_C"; then break; fi
  # Docker restarts a crashing app forever; three crashes is enough.
  [ "$(docker container inspect -f '{{.RestartCount}}' "$APP_C" 2>/dev/null || echo 0)" -ge 3 ] && break
  sleep 5
done
[ "$ok" = 1 ] || die "the app did not become ready. Check: docker logs $APP_C"

URL_SHOWN="$(get_env "$ENV_FILE" PM_TU_PUBLIC_URL)"; URL_SHOWN="${URL_SHOWN:-$(get_env "$ENV_FILE" NEXT_PUBLIC_APP_URL)}"
URL_SHOWN="${URL_SHOWN:-http://127.0.0.1:$PORT}"
echo
if [ "$MODE" = new ]; then
  say "EdgeProjects $VERSION is installed."
  cat <<EOM
    Open:      $URL_SHOWN
    Username:  administrator
    Password:  $ADMIN_PASSWORD

    Write the password down now: it is not stored and not shown again.
    You choose your own when you first sign in. Lost it? See README.md.

    Settings:  $ENV_FILE   (keep a copy: it holds the secrets)
    Updates:   Settings → Updates shows new versions; an Admin presses
               Install update to install one. Nothing updates by itself.
EOM
  ADMIN_PASSWORD=""
else
  say "Upgraded${OLD_VERSION:+ from $OLD_VERSION} to $VERSION. Data and accounts were kept."
  cat <<EOM
    Open:      $URL_SHOWN
    Backup:    $backup
    Settings:  $ENV_FILE
EOM
fi
