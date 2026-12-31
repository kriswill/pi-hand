#!/usr/bin/env bash
# Without an argument: every suite, on your machine, before a merge or a release.
# GitHub runs a smoke test (pr, build) and nightly live reload (stock, reload).
# Never rebuild in a test suite.
set -euo pipefail
unset CDPATH
cd -P -- "$(dirname -- "$0")/.."
work=$(cd "$(mktemp -d)" && pwd -P)
trap 'rm -rf -- "$work"' EXIT

stock() {
  local prefix=$1 version
  version=$(node -p 'require("./package.json").devDependencies["@earendil-works/pi-coding-agent"]')
  npm install --prefix "$prefix" --ignore-scripts --no-audit --no-fund --no-save --no-package-lock "@earendil-works/pi-coding-agent@$version"
  export PI_HAND_TEST_BIN="$prefix/node_modules/.bin/pi"
  export PATH="$prefix/node_modules/.bin:$PATH" PI_OFFLINE=1
  [[ $("$PI_HAND_TEST_BIN" --version) == "$version" ]]
}

consumer() {
  mkdir "$work/consumer"
  cp dist/npm/pi-hand.tgz scripts/check-lifecycle.mjs "$work/consumer/"
  (
    cd "$work/consumer"
    npm install --ignore-scripts --no-audit --no-fund ./pi-hand.tgz
    node check-lifecycle.mjs
  )
}

# Exercise the checkout entry without Node, npm, host Pi or an existing profile.
checkout_smoke() {
  local tool
  mkdir "$work/bin" "$work/home"
  for tool in bun bash sh cat; do ln -s "$(command -v "$tool")" "$work/bin/$tool"; done
  local -a isolated=(env -i HOME="$work/home" PATH="$work/bin" PI_OFFLINE=1 SHELL="$work/bin/bash" LANG=C.UTF-8)
  "${isolated[@]}" bun start --version | grep -F 'pi-hand '
  "${isolated[@]}" bun start --doctor | grep -F 'Checkout Pi (Bun)'
  "${isolated[@]}" bun start --self-test | grep -F 'session resume without replay, no-tools passed.'
}

task() {
  echo "==> $1"
  case $1 in
    lint)
      bash tests/lint.sh
      # A source archive has no commit hook.
      if [[ -f .githooks/pre-commit ]]; then bun tests/pre-commit.ts; bun tests/commit-modules.ts; bun tests/devenv-guard.ts; fi
      bun run lint ;;
    native) bun run tui ;;
    standalone) bun run tests/client.ts ;;
    shell) bun run tests/shell.ts ;;
    product) bun run product ;;
    reload) checkout_smoke; bun tests/dev-checkpoint.ts; bun tests/dev-receipts.ts; bun tests/inline-guide.ts; bun tests/inline-lifecycle.ts; bun tests/config-wire.ts; bun tests/config-terminal.ts; bun tests/trust-terminal.ts; bun tests/dev-reload.ts; bun tests/dev-drive.ts; bun tests/dev-worktrees.ts ;;
    npm)
      bun run pack:npm
      # A source archive has no workflows.
      if [[ -f .github/workflows/release.yml ]]; then bun --no-env-file tests/release-manifest.ts; fi ;;
    zip) bun run release:windows ;;
    login) bash tests/installed-login.sh ;;
    update) bash tests/installed-update.sh ;;
    settings) bun tests/packaged-settings.ts; bun tests/packaged-wasm.ts; bun tests/packaged-wasm.ts zip ;;
    package)
      : "${PI_HAND_TEST_BIN:?Install pinned stock Pi before the package task}"
      bun run check:npm ;;
    windows) bun run check:windows ;;
    *) echo "Unknown CI task: $1" >&2; exit 2 ;;
  esac
}

suite() {
  local step mode=${2:-run}
  case $1 in
    terminal) set -- lint native standalone shell product ;;
    development) set -- reload ;;
    build) set -- npm zip ;;
    installed) set -- login update settings ;;
    packages) set -- package windows ;;
    distribution) suite installed "$mode"; suite packages "$mode"; return ;;
    *) echo "Unknown CI suite: $1" >&2; exit 2 ;;
  esac
  if [[ $mode == list ]]; then printf '%s\n' "$@"; return; fi
  for step in "$@"; do task "$step"; done
}

case ${1:-all} in
  pr)
    bun run test
    task npm
    bash scripts/check-npm.sh basic ;;
  stock)
    # GitHub owns RUNNER_TEMP until the job finishes, including subsequent steps.
    prefix=$(mktemp -d "${RUNNER_TEMP:?}/stock.XXXXXXXX")
    stock "$prefix"
    printf 'PI_HAND_TEST_BIN=%s\nPI_OFFLINE=1\n' "$PI_HAND_TEST_BIN" >> "${GITHUB_ENV:?}"
    dirname "$PI_HAND_TEST_BIN" >> "${GITHUB_PATH:?}" ;;
  list) suite "${2:?Expected a CI suite}" list ;;
  task) task "${2:?Expected a CI task}" ;;
  build|installed) suite "$1" ;;
  consumer) consumer ;;
  terminal|development|distribution|packages) stock "$work/stock"; suite "$1" ;;
  all)
    stock "$work/stock"
    bun run format:check
    bash tests/release-ci.sh
    bun --no-env-file tests/release-simulation.ts
    if [[ -f .github/workflows/release.yml ]]; then bash tests/release-workflow.sh; fi
    if [[ -f .github/workflows/ci.yml ]]; then bash tests/ci-workflow.sh; fi
    bun run check
    suite build
    suite terminal
    suite development
    suite distribution
    consumer ;;
  *) echo "Unknown CI suite: $1" >&2; exit 2 ;;
esac
