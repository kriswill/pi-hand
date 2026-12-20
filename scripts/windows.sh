#!/usr/bin/env bash
# Build on the development machine. The native Windows installation only needs Pi.
set -euo pipefail
unset CDPATH
cd -P -- "$(dirname -- "$0")/.."
bun scripts/runtime.mjs
mkdir -p dist
out=$(mktemp -d "$PWD/dist/.win.XXXXXXXX")
trap 'rm -rf -- "$out"' EXIT
app=$out/pi-hand
mkdir -p "$app"/{windows,src/context,tui,tests/assets}
# The Pi extension is loaded by Pi itself; only the separate client needs JS.
while IFS= read -r f; do
  case $f in LICENSE.md|THIRD_PARTY_NOTICES.md|src/*.ts|package.json|tests/assets/checks.png|tests/assets/footer.png) cp "$f" "$app/$f";; esac
done < scripts/runtime.files
cp windows/{locate,start}.mjs "$app/windows/"
cp pi-hand.ps1 "$app/"
cp docs/WINDOWS.md "$app/README.md"
for entry in tui/main tests/native-rpc; do
  bun build "$entry.ts" --target=node --format=esm --packages=external --outfile="$app/$entry.mjs"
done
# BSD find (macOS) has no -printf.
(cd "$app"; find . -type f ! -name payload.txt | sed 's|^\./||' | LC_ALL=C sort >windows/payload.txt)
cp install.ps1 install.mjs "$app/"
(cd "$out"; zip -qr windows.zip pi-hand)
mv "$out/windows.zip" dist/pi-hand-windows.zip
(cd dist; sha256sum pi-hand-windows.zip >pi-hand-windows.zip.sha256)
