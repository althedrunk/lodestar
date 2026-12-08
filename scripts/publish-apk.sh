#!/usr/bin/env bash
# Copies an Android build from GitHub to the Lodestar server, where phones download and update
# from it (/api/app/latest and /api/app/apk). Takes a release tag, or "run <id>" for a build from
# any push (useful for trying a build before tagging it).
#
#   scripts/publish-apk.sh android-v0.1.0
#   scripts/publish-apk.sh run 1234567890
#
# DATA_DIR is the folder mounted at /data in the container.
set -euo pipefail

REPO="${REPO:-$(gh repo view --json nameWithOwner --jq .nameWithOwner)}"
if [ -z "${DATA_DIR:-}" ]; then
  echo "Set DATA_DIR to the folder mounted at /data in Lodestar's container, for example:" >&2
  echo "  DATA_DIR=/path/to/lodestar/data $0 ${*:-run <run-id>}" >&2
  exit 1
fi
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

if [ "${1:-}" = "run" ] && [ -n "${2:-}" ]; then
  gh run download "$2" --repo "$REPO" --dir "$work"
  src="$(dirname "$(find "$work" -name latest.json | head -1)")"
elif [ -n "${1:-}" ]; then
  gh release download "$1" --repo "$REPO" --dir "$work" --pattern lodestar.apk --pattern latest.json
  src="$work"
else
  echo "Usage: $0 <android-vX.Y.Z> | run <run-id>" >&2
  exit 1
fi

test -f "$src/lodestar.apk" && test -f "$src/latest.json"
want="$(sed -n 's/.*"sha256":"\([0-9a-f]*\)".*/\1/p' "$src/latest.json")"
have="$(sha256sum "$src/lodestar.apk" | cut -d' ' -f1)"
if [ "$want" != "$have" ]; then echo "The APK doesn't match its checksum" >&2; exit 1; fi

mkdir -p "$DATA_DIR/app"
cp "$src/lodestar.apk" "$DATA_DIR/app/lodestar.apk.new"
mv "$DATA_DIR/app/lodestar.apk.new" "$DATA_DIR/app/lodestar.apk"
cp "$src/latest.json" "$DATA_DIR/app/latest.json"
echo "Published: $(cat "$DATA_DIR/app/latest.json")"
