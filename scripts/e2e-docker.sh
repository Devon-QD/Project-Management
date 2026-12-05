#!/usr/bin/env sh
# Run Playwright in the same image CI uses (screenshot fonts match).
#   PLAYWRIGHT_BASE_URL=http://host:3000 scripts/e2e-docker.sh e2e/import-display.spec.ts
#   … --update-snapshots
# Optional: DOCKER_NETWORK=<net> to reach an app container by name.
set -eu
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
: "${PLAYWRIGHT_BASE_URL:?set PLAYWRIGHT_BASE_URL to a running PM-TU}"
NET=""
[ -n "${DOCKER_NETWORK:-}" ] && NET="--network $DOCKER_NETWORK"
# shellcheck disable=SC2086
exec docker run --rm $NET -u "$(id -u):$(id -g)" -e HOME=/tmp -e CI=1 \
  -e PLAYWRIGHT_BASE_URL -e E2E_EMAIL -e E2E_PASSWORD \
  -v "$ROOT":/work -w /work mcr.microsoft.com/playwright:v1.65.1-noble \
  npx playwright test "$@"
