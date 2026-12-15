#!/usr/bin/env bash
# Install only into a new, explicit directory. No shell or Pi settings changes.
set -eu
unset CDPATH
umask 077
if [ "$#" != 1 ] || [ -z "$1" ]; then
  echo 'Usage: ./install.sh NEW_DIRECTORY' >&2; exit 2
fi
for cmd in bun pi; do
  command -v "$cmd" >/dev/null || { echo "Missing dependency on PATH: $cmd" >&2; exit 1; }
done
root=$(cd -P -- "$(dirname -- "$0")" && pwd -P)
parent=$(cd -P -- "$(dirname -- "$1")" && pwd -P)
leaf=$(basename -- "$1")
case $leaf in ''|.|..|/) echo 'Choose a new application directory.' >&2; exit 2;; esac
dest=$parent/$leaf
mkdir -m 700 -- "$dest" || { echo 'Choose a new directory under an existing parent.' >&2; exit 1; }
cd -P -- "$root"
mkdir -p "$dest"/{src/context,tui,docs,tests/assets}
while IFS= read -r f; do
  case $f in /*|*../*) echo 'Invalid runtime manifest.' >&2; exit 1;; esac
  if [ ! -f "$f" ] || [ -L "$f" ]; then echo "Not a regular file: $f" >&2; exit 1; fi
  cp -- "$f" "$dest/$f"
done < scripts/runtime.files
cd -P -- "$dest"
chmod 700 pi-hand
NODE_ENV=development bun install --frozen-lockfile --ignore-scripts
./pi-hand --version
printf 'Installed. Try %q --demo\n' "$dest/pi-hand"
