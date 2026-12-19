#!/usr/bin/env bash
# Test the real dev command with no Node, npm or system Pi on PATH.
set -euo pipefail
cd -P -- "$(dirname -- "$0")/.."
work=$(cd "$(mktemp -d)" && pwd -P)
trap 'tmux -S "$work/socket" kill-server 2>/dev/null || :; rm -rf -- "$work"' EXIT
mkdir "$work/bin" "$work/home"
for tool in bun bash sh cat; do ln -s "$(command -v "$tool")" "$work/bin/$tool"; done
isolated() {
  env -i HOME="$work/home" PATH="$work/home/.local/bin:$work/bin" PI_OFFLINE=1 \
    SHELL="$work/bin/bash" LANG=C.UTF-8 "$@"
}
tm() { isolated "$(command -v tmux)" -S "$work/socket" -f /dev/null "$@"; }
wait_for() {
  local screen
  for _ in {1..400}; do
    screen=$(tm capture-pane -p)
    [[ $screen != *"$1"* ]] || return 0
    sleep .05
  done
  echo "Expected $1: $screen" >&2; exit 1
}
isolated bun run setup-dev
isolated bun -e 'const pkg = await Bun.file(process.env.HOME + "/.local/share/pi-hand-dev/node_modules/@kriswill/pi-hand/package.json").json(); if (!pkg.private || pkg.optionalDependencies) throw Error("Expected private JS build");'
isolated pi-hand-dev -j --doctor | grep -F 'Checkout Pi (Bun)'
tm new-session -d -c "$work" -x 112 -y 30 'exec bash --norc'
for flag in '' '-j'; do
  mode='JavaScript'
  if [[ -n $flag ]]; then mode='TypeScript source'; fi
  tm respawn-pane -k -c "$work" "pi-hand-dev $flag --no-session --no-mcp --no-extensions --no-tools; echo EXIT=\$?; exec bash --norc"
  wait_for 'No model selected'
  tm send-keys /status Enter
  wait_for "$mode ·"
  tm send-keys /quit Enter
  wait_for EXIT=0
done
isolated bun run remove-dev
[[ ! -e "$work/home/.local/bin/pi-hand-dev" ]]
echo 'Bun-only dev: setup, JavaScript, source and removal passed.'
