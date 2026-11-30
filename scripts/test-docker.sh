#!/usr/bin/env sh
# Run checks in Docker with Node 22 + Java 21 (no Node/Java needed on the host).
#   scripts/test-docker.sh                 # vitest run
#   scripts/test-docker.sh npx tsc --noEmit
set -eu
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
docker build -q -t pm-tu-test:local -f "$ROOT/docker/test.Dockerfile" "$ROOT/docker" >/dev/null
[ "$#" -gt 0 ] || set -- npx vitest run
exec docker run --rm -u "$(id -u):$(id -g)" -e HOME=/tmp -e CI=1 \
  -v "$ROOT":/app -w /app pm-tu-test:local "$@"
