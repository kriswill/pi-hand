#!/usr/bin/env bash
# Install the upstream npm CLI in a disposable prefix, without touching host Pi.
set -euo pipefail
unset CDPATH
cd -P -- "$(dirname -- "$0")/.."
# Pi and pi-hand report resolved paths; macOS temporary directories are symlinked.
work=$(cd "$(mktemp -d)" && pwd -P)
trap 'rm -rf -- "$work"' EXIT
version=$(node -p 'require("./package.json").devDependencies["@earendil-works/pi-coding-agent"]')
npm install --prefix "$work/stock" --ignore-scripts --no-audit --no-fund --no-save --no-package-lock "@earendil-works/pi-coding-agent@$version"
export PI_HAND_TEST_BIN="$work/stock/node_modules/.bin/pi"
export PATH="$work/stock/node_modules/.bin:$PATH" PI_OFFLINE=1
[[ $("$PI_HAND_TEST_BIN" --version) == "$version" ]]
bash tests/lint.sh
if [[ ${1:-} == pr ]]; then
  bun run format:check
  bash tests/release-ci.sh
  if [[ -f .github/workflows/release.yml ]]; then bash tests/release-workflow.sh; fi
  bun run check
  bun run pack:npm
  bash scripts/check-npm.sh basic
  exit 0
fi
bun run lint
bun run tui
bun run client
bun run product
bash tests/dev-bun.sh
bun tests/dev-reload.ts
bun run pack:npm
bash tests/installed-login.sh
bash tests/installed-update.sh
bun run check:npm
bun run release:windows
bun run check:windows
