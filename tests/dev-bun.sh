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
# Upgrade an existing managed installation without retaining its private bundle.
modules="$work/home/.local/share/pi-hand-dev/node_modules"
mkdir -p "$modules/@kriswill/pi-hand"
printf 'pi-hand setup-dev v1\n' > "$modules/.pi-hand-dev"
isolated bun run setup-dev
[[ ! -e "$modules/@kriswill/pi-hand" ]]
isolated pi-hand-dev --doctor | grep -F 'Checkout Pi (Bun)'
isolated pi-hand-dev --self-test | grep -F 'session resume without replay, no-tools passed.'
tm new-session -d -c "$work" -x 112 -y 30 'pi-hand-dev; echo EXIT=$?; exec bash --norc'
wait_for 'No model selected'
tm send-keys /status Enter
wait_for 'TypeScript source ·'
tm send-keys /reload Enter
wait_for 'Reloaded TypeScript in '
tm send-keys /quit Enter
wait_for EXIT=0
isolated bun run remove-dev
[[ ! -e "$work/home/.local/bin/pi-hand-dev" ]]
echo 'Bun-only dev: setup, live source, reload and removal passed.'
