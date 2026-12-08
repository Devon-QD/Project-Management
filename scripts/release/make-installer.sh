#!/usr/bin/env bash
# Pack the downloadable installer for the version in package.json:
#
#   dist/edgeprojects-<version>-linux-amd64.tar.gz
#     install.sh  updater.sh  docker-compose.yml  README.md  VERSION
#     images/pm-tu-app-<version>.tar.gz  images/postgres-16.tar.gz
#
# Needs an already built linux/amd64 app image of this version. Build one
# without a baked-in address (each install sets its own at runtime):
#
#   docker build -t pm-tu-app:<version> --build-arg NEXT_PUBLIC_APP_URL= .
#
# Usage: scripts/release/make-installer.sh [--image pm-tu-app:<version>] [--out dist]
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
VERSION="$(node -p "require('$ROOT/package.json').version")"
IMAGE="pm-tu-app:$VERSION"
OUT="$ROOT/dist"
while [ $# -gt 0 ]; do
  case "$1" in
    --image) IMAGE="${2:?}"; shift ;;
    --out) OUT="${2:?}"; shift ;;
    *) echo "unknown option $1" >&2; exit 2 ;;
  esac
  shift
done

docker image inspect "$IMAGE" >/dev/null 2>&1 || {
  echo "image $IMAGE not found. Build it first:" >&2
  echo "  docker build -t pm-tu-app:$VERSION --build-arg NEXT_PUBLIC_APP_URL= ." >&2
  exit 1
}
inside="$(docker run --rm --entrypoint node "$IMAGE" -p "require('/app/package.json').version")"
[ "$inside" = "$VERSION" ] || { echo "$IMAGE holds version $inside, not $VERSION" >&2; exit 1; }
arch="$(docker image inspect -f '{{.Architecture}}' "$IMAGE")"
[ "$arch" = amd64 ] || { echo "$IMAGE is $arch, expected amd64" >&2; exit 1; }
docker image inspect postgres:16 >/dev/null 2>&1 || docker pull postgres:16

NAME="edgeprojects-$VERSION-linux-amd64"
mkdir -p "$OUT"
# Stage on disk beside the output: /tmp may be RAM, and the images are GBs.
STAGE="$(mktemp -d "$OUT/.stage.XXXXXX")"
trap 'rm -rf "$STAGE"' EXIT
mkdir -p "$STAGE/$NAME/images"
cp "$ROOT/install/install.sh" "$ROOT/install/updater.sh" "$ROOT/install/docker-compose.yml" "$ROOT/install/README.md" "$STAGE/$NAME/"
chmod +x "$STAGE/$NAME/install.sh" "$STAGE/$NAME/updater.sh"
printf '%s\n' "$VERSION" >"$STAGE/$NAME/VERSION"
[ "$IMAGE" = "pm-tu-app:$VERSION" ] || docker tag "$IMAGE" "pm-tu-app:$VERSION"
echo "saving pm-tu-app:$VERSION"
docker save "pm-tu-app:$VERSION" | gzip -1 >"$STAGE/$NAME/images/pm-tu-app-$VERSION.tar.gz"
echo "saving postgres:16"
docker save postgres:16 | gzip -1 >"$STAGE/$NAME/images/postgres-16.tar.gz"
tar -C "$STAGE" -czf "$OUT/$NAME.tar.gz" "$NAME"
( cd "$OUT" && sha256sum "$NAME.tar.gz" >"$NAME.tar.gz.sha256" )
ls -lh "$OUT/$NAME.tar.gz"
