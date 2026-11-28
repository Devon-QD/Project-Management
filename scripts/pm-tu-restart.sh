#!/bin/sh
# Deploy prod PM-TU on ${PM_TU_HOST:-0.0.0.0}:${PM_TU_PORT:-3000} with Docker Postgres.
# 1. Bumps the patch in package.json `version` (the app version shown in the
#    sidebar + /api/health) and builds. A failed build restores the previous
#    version and leaves the running server untouched.
# 2. Stops the old server gracefully (it flushes + releases .data/server.pid),
#    then starts a Node cluster sized from CPU cores and a Postgres pool sized
#    from RAM / max_connections. Concurrent logins are not capped in software.
# TLS/Caddy is OFF until production (PM_TU_TLS=0). Office clients use HTTP
# http://10.1.5.37:3000 with cookies Secure=false. To turn TLS on at launch:
#   PM_TU_TLS=1 NEXT_PUBLIC_APP_URL=https://10.1.5.37 npm run prod:restart
# PM_TU_SKIP_BUILD=1 restarts the existing build without bumping.
# DATABASE_URL comes from .env.postgres (not .env.local, so Vitest stays on PGlite).
set -u
cd "$(dirname "$0")/.." || exit 1
PORT="${PM_TU_PORT:-3000}"
HOST="${PM_TU_HOST:-0.0.0.0}"
LOG="${PM_TU_LOG:-/tmp/pmtu-start.log}"
# shellcheck disable=SC1091
eval "$(node scripts/pm-tu-hardware.mjs --export)"
WORKERS="${PM_TU_WORKERS}"
POOL="${PM_TU_PG_POOL_MAX}"
PG_MAX="${PM_TU_PG_MAX_CONNECTIONS}"
TLS="${PM_TU_TLS:-0}"
if [ -n "${NEXT_PUBLIC_APP_URL:-}" ]; then
  APP_URL="$NEXT_PUBLIC_APP_URL"
elif [ "$TLS" = "1" ]; then
  APP_URL="https://10.1.5.37"
else
  APP_URL="http://10.1.5.37:3000"
fi

if [ -f .env.postgres ]; then
  set -a
  # shellcheck disable=SC1091
  . ./.env.postgres
  set +a
fi
if [ -z "${DATABASE_URL:-}" ]; then
  echo "DATABASE_URL is required (source .env.postgres or export it). Docker Postgres is the live DB." >&2
  exit 1
fi

export NEXT_PUBLIC_APP_URL="$APP_URL"
export PM_TU_TLS="$TLS"

if [ "${PM_TU_SKIP_BUILD:-0}" != "1" ]; then
  cp package.json /tmp/pmtu-package.json.bak
  cp package-lock.json /tmp/pmtu-package-lock.json.bak
  npm version patch --no-git-tag-version --ignore-scripts > /dev/null || exit 1
  VERSION="$(node -p 'require("./package.json").version')"
  echo "building v$VERSION"
  if ! npm run build > /tmp/pmtu-build.log 2>&1; then
    cp /tmp/pmtu-package.json.bak package.json
    cp /tmp/pmtu-package-lock.json.bak package-lock.json
    tail -n 40 /tmp/pmtu-build.log >&2
    echo "build failed; version restored, server left running (log /tmp/pmtu-build.log)" >&2
    exit 1
  fi
  echo "v$VERSION-$(date +%Y%m%d%H%M%S)" > .pm-tu-build-id
fi

echo "ensuring Postgres (max_connections=$PG_MAX)"
export PM_TU_PG_MAX_CONNECTIONS="$PG_MAX"
docker compose --env-file .env.postgres up -d postgres >/tmp/pmtu-compose.log 2>&1 || {
  tail -n 40 /tmp/pmtu-compose.log >&2
  echo "docker compose up postgres failed (log /tmp/pmtu-compose.log)" >&2
  exit 1
}
if [ "$TLS" = "1" ]; then
  echo "ensuring Caddy TLS"
  docker compose --env-file .env.postgres --profile tls up -d >>/tmp/pmtu-compose.log 2>&1 || {
    tail -n 40 /tmp/pmtu-compose.log >&2
    echo "docker compose up caddy failed (log /tmp/pmtu-compose.log)" >&2
    exit 1
  }
else
  echo "TLS off until production; stopping Caddy"
  docker stop pm-tu-caddy >/dev/null 2>&1 || true
fi

lock_held() {
  [ -f .data/server.pid ] && kill -0 "$(cat .data/server.pid)" 2>/dev/null
}

PIDS="$(lsof -ti "tcp:$PORT" -sTCP:LISTEN 2>/dev/null || true)"
if [ -n "$PIDS" ]; then
  echo "stopping PID(s) $PIDS on :$PORT"
  kill $PIDS 2>/dev/null || true
fi
i=0
while [ $i -lt 60 ]; do
  if [ -z "$(lsof -ti "tcp:$PORT" -sTCP:LISTEN 2>/dev/null)" ] && ! lock_held; then break; fi
  sleep 0.5
  i=$((i + 1))
done
if lock_held; then
  echo "old server did not exit in 30s; forcing" >&2
  kill -9 "$(cat .data/server.pid)" 2>/dev/null || true
  sleep 1
fi

BUILD_ID="$(cat .pm-tu-build-id 2>/dev/null || echo dev)"
JAVA_HOME="${JAVA_HOME:-/opt/homebrew/opt/openjdk}"
PATH="/opt/homebrew/opt/openjdk/bin:${PATH}"
export JAVA_HOME PATH
nohup perl -MPOSIX -e 'POSIX::setsid(); exec @ARGV' env \
  NEXT_PUBLIC_PM_TU_BUILD_ID="$BUILD_ID" \
  NEXT_PUBLIC_APP_URL="$APP_URL" \
  AUTH_MODE="${AUTH_MODE:-local}" \
  DATA_BACKEND="${DATA_BACKEND:-postgres}" \
  DATABASE_URL="$DATABASE_URL" \
  PM_TU_REQUIRE_PG=1 \
  PM_TU_TLS="$TLS" \
  PM_TU_WORKERS="$WORKERS" \
  PM_TU_PG_POOL_MAX="$POOL" \
  PM_TU_PG_MAX_CONNECTIONS="$PG_MAX" \
  NEXT_MANUAL_SIG_HANDLE=true \
  JAVA_HOME="$JAVA_HOME" \
  PATH="$PATH" \
  node scripts/pm-tu-serve.mjs > "$LOG" 2>&1 < /dev/null &

i=0
while [ $i -lt 90 ]; do
  if curl -fsS -o /dev/null "http://127.0.0.1:$PORT/api/health" 2>/dev/null; then
    echo "PM-TU up on http://127.0.0.1:$PORT (LAN $APP_URL bind $HOST, workers $WORKERS, pool $POOL, pg_max $PG_MAX, tls $TLS, build $BUILD_ID, log $LOG)"
    grep -m1 "\\[persistence\\]" "$LOG" || true
    grep -m1 "\\[pm-tu\\] cluster primary" "$LOG" || true
    if [ "$TLS" = "1" ] && [ -f certs/rootCA.pem ]; then
      if curl -fsS --http1.1 --cacert certs/rootCA.pem -o /dev/null "https://localhost/api/health" 2>/dev/null; then
        echo "HTTPS up on https://127.0.0.1 and https://10.1.5.37 (Caddy)"
      else
        echo "HTTP is up; HTTPS https://127.0.0.1 not ready yet (Caddy). See docker logs pm-tu-caddy" >&2
      fi
    fi
    exit 0
  fi
  sleep 0.5
  i=$((i + 1))
done
echo "PM-TU did not become healthy; see $LOG" >&2
tail -n 40 "$LOG" >&2
exit 1
