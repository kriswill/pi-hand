#!/usr/bin/env bash
# Exercise the packed extension with the host's peers. Do not run the bundled CLI here.
set -euo pipefail
cd -- "$(dirname -- "$0")/.."
channel=${1:-latest}
case "$channel" in latest|next) ;; *) echo 'Use latest or next' >&2; exit 2;; esac
package=@earendil-works/pi-coding-agent
tags=$(npm view "$package" dist-tags --json)
version=$(node -e 'const tags=JSON.parse(process.argv[1]); console.log(tags[process.argv[2]] ?? "")' "$tags" "$channel")
if [[ $channel == next && -z $version ]]; then
  echo '::notice::Skipping upstream preview: Pi has no npm next tag.'
  exit 0
fi
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?$ ]] || { echo "Invalid Pi version on $channel" >&2; exit 1; }
# Pi and pi-hand report resolved paths; macOS temporary directories are symlinked.
work=$(cd "$(mktemp -d)" && pwd -P)
trap 'rm -rf -- "$work"' EXIT
npm install --prefix "$work" --ignore-scripts --no-audit --no-fund --no-save --no-package-lock "$package@$version"
export PI_HAND_TEST_BIN="$work/node_modules/.bin/pi" PI_HAND_TEST_PACKAGE="$work/package" PI_OFFLINE=1
actual=$("$PI_HAND_TEST_BIN" --version)
echo "Pi catalog host: $channel → $actual"
[[ $actual == "$version" ]]
bun run pack:npm
tar -xzf dist/npm/pi-hand.tgz -C "$work"
bun run smoke
