#!/usr/bin/env bash
# Exercise the actual npm payload with a clean stock Pi, never the host Pi.
set -euo pipefail
unset CDPATH
cd -P -- "$(dirname -- "$0")/.."
archive="$PWD/dist/npm/pi-hand.tgz"
policy="$PWD/scripts/check-lifecycle.mjs"
expected="pi-hand $(node -p 'require("./package.json").version')"
# Pi and pi-hand report resolved paths; macOS temporary directories are symlinked.
work=$(cd "$(mktemp -d)" && pwd -P)
trap 'rm -rf -- "$work"' EXIT
mkdir "$work/project" "$work/consumer" "$work/home" "$work/bin"
npm install --prefix "$work/consumer" --ignore-scripts --no-audit --no-fund --no-save --no-package-lock "$archive"
for f in LICENSE.md THIRD_PARTY_NOTICES.md; do
  cmp "$f" "$work/consumer/node_modules/@kriswill/pi-hand/$f"
done
client="$work/consumer/node_modules/.bin/pi-hand"
for tool in node bash env cat sh; do ln -s "$(command -v "$tool")" "$work/bin/$tool"; done
(
  cd "$work/project"
  export HOME="$work/home" PI_OFFLINE=1 PATH="$work/bin"
  node "$policy" "$work/consumer"
  actual=$("$client" --version)
  [[ $actual == "$expected" ]] || { echo "Expected $expected, got $actual" >&2; exit 1; }
  echo "$actual"
)
if [[ ${1:-} == basic ]]; then
  # Settings files and launch rules of this very install, on Node and on Bun.
  PI_HAND_TEST_PACKAGE="$work/consumer/node_modules/@kriswill/pi-hand" bun tests/packaged-settings.ts quick
  PI_HAND_TEST_PACKAGE="$work/consumer/node_modules/@kriswill/pi-hand" bun tests/packaged-wasm.ts
  exit 0
fi
# Test loading the packed extension with a separately installed, unmodified CLI.
export PI_HAND_TEST_BIN="${PI_HAND_TEST_BIN:-$PWD/node_modules/.bin/pi}"
PI_HAND_TEST_PACKAGE="$work/consumer/node_modules/@kriswill/pi-hand" bun run smoke
TEST_LAUNCHER="$client" TEST_FRONTEND=JavaScript bun run product
