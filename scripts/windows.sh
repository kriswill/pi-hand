#!/usr/bin/env bash
# Build on the development machine. The native Windows installation only needs Pi.
set -euo pipefail
unset CDPATH
cd -P -- "$(dirname -- "$0")/.."
mkdir -p dist
out=$(mktemp -d "$PWD/dist/.win.XXXXXXXX")
trap 'rm -rf -- "$out"' EXIT
app=$out/pi-hand
bun scripts/runtime.mjs windows "$app"
# BSD find (macOS) has no -printf.
(cd "$app"; find . -type f ! -name payload.txt | sed 's|^\./||' | LC_ALL=C sort >windows/payload.txt)
cp install.ps1 install.mjs "$app/"
(cd "$out"; zip -qr windows.zip pi-hand)
mv "$out/windows.zip" dist/pi-hand-windows.zip
(cd dist; sha256sum pi-hand-windows.zip >pi-hand-windows.zip.sha256)
