#!/usr/bin/env bash
# Publish the bundle for the version in package.json as a GitHub release.
# Every install's Settings → Updates then shows it as available; nothing
# installs until an Admin there presses Install update.
#
#   scripts/release/make-installer.sh      # first: dist/edgeprojects-<ver>-…
#   scripts/release/publish-release.sh     # then: release v<ver> with notes
#
# The notes are that version's What's new entry (src/lib/changelog.ts).
# GitHub takes files up to 2 GiB.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
REPO="${PM_TU_UPDATE_REPO:-Devon-QD/Project-Management}"
VERSION="$(node -p "require('$ROOT/package.json').version")"
NAME="edgeprojects-$VERSION-linux-amd64"
BUNDLE="$ROOT/dist/$NAME.tar.gz"
SUM="$BUNDLE.sha256"

[ -f "$BUNDLE" ] && [ -f "$SUM" ] || { echo "no $BUNDLE(.sha256); run make-installer.sh first" >&2; exit 1; }
( cd "$ROOT/dist" && sha256sum -c "$NAME.tar.gz.sha256" >/dev/null ) || { echo "checksum mismatch for $BUNDLE" >&2; exit 1; }
inside="$(tar -xzOf "$BUNDLE" "$NAME/VERSION")"
[ "$inside" = "$VERSION" ] || { echo "bundle says $inside, package.json $VERSION" >&2; exit 1; }
size="$(stat -c %s "$BUNDLE")"
[ "$size" -lt $((2 * 1024 * 1024 * 1024)) ] || { echo "bundle is $((size / 1024 / 1024)) MiB; GitHub allows 2 GiB per file" >&2; exit 1; }
if gh release view "v$VERSION" -R "$REPO" >/dev/null 2>&1; then
  echo "release v$VERSION already exists on $REPO" >&2; exit 1
fi

NOTES="$(mktemp)"; trap 'rm -f "$NOTES"' EXIT
TITLE="$(cd "$ROOT" && npx --yes tsx -e "
import { CHANGELOG } from './src/lib/changelog.ts';
const e = CHANGELOG.find((x) => x.version === '$VERSION');
if (!e) { console.error('no What\\'s new entry for $VERSION'); process.exit(1); }
const fs = await import('node:fs');
fs.writeFileSync('$NOTES', e.highlights.map((h) => '- ' + h).join('\n') + '\n');
console.log(e.title);
")"

gh release create "v$VERSION" "$BUNDLE" "$SUM" -R "$REPO" \
  --target "$(git -C "$ROOT" rev-parse HEAD)" \
  --title "EdgeProjects $VERSION: $TITLE" \
  --notes-file "$NOTES" --latest
echo "published v$VERSION on $REPO"
