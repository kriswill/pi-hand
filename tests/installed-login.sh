#!/usr/bin/env bash
# Real packaged launcher and Pi auth prompt, synthetic value, no normal profile or model request.
set -euo pipefail
# Pi and pi-hand resolve paths; macOS temporary directories are symlinked.
work=$(cd "$(mktemp -d)" && pwd -P)
trap 'tmux -S "$work/socket" kill-server 2>/dev/null || :; rm -rf -- "$work"' EXIT
mkdir "$work/home" "$work/bin"
for tool in node bash sh cat env; do ln -s "$(command -v "$tool")" "$work/bin/$tool"; done
tar -xzf dist/npm/pi-hand.tgz -C "$work"
ln -s "$PWD/node_modules" "$work/package/node_modules"
ln -s "$work/package/bin/pi-hand.mjs" "$work/bin/pi-hand"
chmod +x "$work/package/bin/pi-hand.mjs"
# Intercept the browser route before Pi starts. Only the explicit key route
# may reach Pi's auth prompt, where the test enters a synthetic value.
cat > "$work/offline.cjs" <<'JS'
const args = process.argv.slice(2);
if (args[0] === 'auth' && JSON.stringify(args) !== JSON.stringify(['auth', 'login', 'anthropic', '--api-key'])) {
  require('node:assert/strict').deepEqual(args, ['auth', 'login', 'anthropic']);
  require('node:fs').writeFileSync('subscription-selected', 'yes', { flag: 'wx' });
  process.exit(1); // simulate cancellation
}
JS
cd "$work/home"
tm() { env -i HOME="$PWD" LANG=C.UTF-8 PI_OFFLINE=1 NODE_OPTIONS="--require=\"$work/offline.cjs\"" PATH="$work/bin" SHELL="$work/bin/bash" "$(command -v tmux)" -S "$work/socket" -f /dev/null "$@"; }
wait_for() {
  for _ in {1..200}; do
    screen=$(tm capture-pane -p)
    [[ $screen != *SYNTHETIC-NOT-A-KEY* ]] || { echo 'Unexpected visible fixture input'; exit 1; }
    if [[ $screen == *"$1"* ]] && { [[ $1 != "Enter Anthropic API key:" ]] || [[ ${screen%%[[:space:]]} == *"$1" || $screen == *"$1" ]]; }; then return; fi
    sleep .05
  done
  echo "Missing: $1"; exit 1
}
open() {
  tm send-keys /login Enter
  wait_for 'Sign in with Pi'
  [[ $screen == *"Anthropic API key"* ]]
  tm send-keys Down Enter
  wait_for 'Enter Anthropic API key:'
}
tm new-session -d -x 94 -y 26 'pi-hand; echo EXIT=$?; exec bash --norc'
wait_for 'Use /login to connect'
tm send-keys /model Enter
wait_for 'No models available. Retry /login'
tm send-keys '/login invalid' Enter
wait_for 'Use /login without arguments'
tm send-keys /login Enter
wait_for 'Sign in with Pi'
tm send-keys 'github-copilot oauth'
wait_for 'GitHub Copilot OAuth'
[[ $screen != *'Anthropic API key'* ]]
tm send-keys Tab Escape
sleep .2
tm send-keys /login Enter
wait_for 'Anthropic Claude Pro/Max'
tm send-keys 'claude subscription' Enter
wait_for 'Sign-in cancelled or incomplete'
[[ -f subscription-selected ]]
open
tm send-keys C-c
wait_for 'Sign-in cancelled or incomplete'
open
tm send-keys 'SYNTHETIC-NOT-A-KEY' Enter
wait_for 'Pi setup finished'
tm send-keys /model Enter
wait_for 'anthropic/claude-'
[[ $screen =~ (claude-[a-z0-9.-]+)[[:space:]]+current ]]
initial=${BASH_REMATCH[1]}
tm send-keys Down Enter
wait_for 'Model: anthropic/'
[[ $screen =~ Model:[[:space:]]anthropic/(claude-[a-z0-9.-]+) ]]
selected=${BASH_REMATCH[1]}
[[ $initial != "$selected" ]]
tm send-keys /status Enter
wait_for 'model calls 0 · tool calls 0'
[[ $screen == *Anthropic* ]]
tm send-keys /quit Enter
wait_for 'EXIT=0'
tm respawn-pane -k 'pi-hand; echo EXIT=$?; exec bash --norc'
wait_for "$selected"
tm send-keys /status Enter
wait_for 'model calls 0 · tool calls 0'
[[ $screen == *"$selected"* && $screen != *"$initial"* ]]
[[ $screen != *'Use /login to connect'* ]]
tm send-keys /login Enter
wait_for 'Anthropic API key'
[[ $screen =~ Anthropic[[:space:]]API[[:space:]]key[[:space:]]+saved ]]
tm send-keys Escape
sleep .2
tm send-keys /quit Enter
wait_for 'EXIT=0'
tm respawn-pane -k "pi-hand --provider anthropic --model $initial; echo EXIT=\$?; exec bash --norc"
wait_for "$initial"
tm send-keys /quit Enter
wait_for 'EXIT=0'
file=.pi/agent/pi-hand-model.json
[[ $(cat "$file") == *"$selected"* ]]
echo '{"provider":"missing","id":"removed"}' >"$file"
tm respawn-pane -k 'pi-hand; echo EXIT=$?; exec bash --norc'
wait_for 'Saved model unavailable'
tm send-keys /status Enter
wait_for 'model calls 0 · tool calls 0'
tm send-keys /quit Enter
wait_for 'EXIT=0'
[[ $(cat "$file") == *removed* ]]
# Model switching resets reasoning to Pi's default. A CLI override must win
# for this launch only. Report any clamping on the restored model.
cat >.pi/agent/models.json <<'JSON'
{"providers":{"localtest":{"baseUrl":"http://127.0.0.1:1/v1","api":"openai-completions","apiKey":"fixture-only","models":[{"id":"first","reasoning":true},{"id":"second","reasoning":true},{"id":"plain","reasoning":false}]}}}
JSON
check_effort() {
  local default=$1 saved=$2 level=$3 expected=$4
  local settings=".pi/agent/settings.json"
  local defaults='{"defaultProvider":"localtest","defaultModel":"first","defaultThinkingLevel":"'"$default"'"}'
  echo "$defaults" >"$settings"
  echo '{"provider":"localtest","id":"'"$saved"'"}' >"$file"
  tm respawn-pane -k "pi-hand ${level:+--thinking $level}; echo EXIT=\$?; exec bash --norc"
  wait_for "$saved · $expected"
  if [[ -n $level && $level != "$expected" ]]; then
    wait_for "Could not apply --thinking $level"
  else
    [[ $screen != *'Could not apply'* ]]
  fi
  tm send-keys /status Enter
  wait_for 'model calls 0 · tool calls 0'
  [[ $screen == *"$saved · $expected · localtest"* ]]
  tm send-keys /quit Enter
  wait_for 'EXIT=0'
  [[ $(cat "$settings") == "$defaults" ]]
}
check_effort low second high high
check_effort high second low low
check_effort low second '' low
check_effort low plain high off
echo 'Packaged Pi login: no global Pi, cancellation, synthetic Anthropic setup, model picker and configured restart passed.'

# Mirror a separate `pi install npm:@kriswill/pi-hand` in the same user profile.
# The two copies have distinct paths, so injecting both would collide on --hand.
agent=.pi/agent
installed=$agent/npm/node_modules/@kriswill/pi-hand
mkdir -p "$installed" "$agent/extensions"
cp -R "$work/package/src" "$work/package/package.json" "$installed/"
echo "import { appendFileSync } from 'node:fs'; appendFileSync('profile-loads', 'x');" >> "$installed/src/index.ts"
cat > "$agent/extensions/neighbor.ts" <<'JS'
import { appendFileSync } from 'node:fs';
export default function neighbor(pi) {
  pi.on('session_start', () => appendFileSync('neighbor-runs', 'x'));
}
JS
coexist() {
  local source=$1 runs=$2 loads=$3 flags=${4:-}
  local settings='{"packages":['"$source"'],"defaultProvider":"localtest","defaultModel":"first"}'
  echo "$settings" > "$agent/settings.json"
  tm respawn-pane -k "pi-hand --no-session $flags; echo EXIT=\$?; exec bash --norc"
  wait_for 'first · medium'
  tm send-keys /hand Enter
  wait_for 'pi-hand on · tools: bash'
  tm send-keys /quit Enter
  wait_for 'EXIT=0'
  [[ $(cat neighbor-runs) == "$runs" && $(cat profile-loads) == "$loads" && $(cat "$agent/settings.json") == "$settings" ]]
}
coexist '"npm:@kriswill/pi-hand"' x x
coexist '"npm:@kriswill/pi-hand@latest"' xx xx
coexist '{"source":"npm:@kriswill/pi-hand","extensions":[]}' xxx xx
coexist '"npm:@kriswill/pi-hand"' xxx xx --no-extensions
# Both the catalog and an explicit checkout register --hand in ordinary Pi.
mkdir "$work/pi-hand"
cp -R "$work/package/src" "$work/package/package.json" "$work/pi-hand/"
coexist '"npm:@kriswill/pi-hand","'"$work"'/pi-hand"' xxxx xxx
echo 'Dual install: normal, versioned, filtered, --no-extensions and duplicate checkout passed.'

# Pi preloads user modules for trust decisions. Check the final active copy,
# not just which modules were evaluated before project filters took effect.
project=$PWD/project
local_hand=$project/.pi/npm/node_modules/@kriswill/pi-hand
mkdir -p "$local_hand"
cp -R "$work/package/src" "$work/package/package.json" "$local_hand/"
for copy in "$installed" "$local_hand"; do
  name=user
  [[ $copy != "$local_hand" ]] || name=project
  mv "$copy/src/index.ts" "$copy/src/impl.ts"
  cat > "$copy/src/index.ts" <<JS
import hand from './impl.ts';
import { appendFileSync } from 'node:fs';
export default function tracked(pi) {
  pi.on('session_start', () => appendFileSync('active-copy', pi.getFlag('hand') ? 'unexpectedly enabled' : '$name'));
  hand(pi);
}
JS
done
project_case() {
  local trusted=$1 source=$2 expected=$3 decision=${4:-}
  local trust='{"'"$project"'":'"$trusted"'}' settings='{"packages":['"$source"']}'
  echo "$trust" > "$agent/trust.json"
  echo "$settings" > "$project/.pi/settings.json"
  : > "$project/active-copy"
  : > "$project/decisions"
  if [[ -n $decision ]]; then
    cat > "$agent/extensions/decision.ts" <<JS
import { appendFileSync } from 'node:fs';
export default function decision(pi) {
  pi.on('project_trust', () => {
    appendFileSync('decisions', '$decision');
    return { trusted: '$decision', remember: false };
  });
}
JS
  else
    rm -f "$agent/extensions/decision.ts"
  fi
  tm respawn-pane -k -c "$project" 'pi-hand --no-session; echo EXIT=$?; exec bash --norc'
  wait_for 'first · medium'
  tm send-keys /hand Enter
  wait_for 'pi-hand on · tools: bash'
  tm send-keys /quit Enter
  wait_for 'EXIT=0'
  [[ $(cat "$project/active-copy") == "$expected" && $(cat "$project/decisions") == "$decision" ]]
  [[ $(cat "$agent/trust.json") == "$trust" && $(cat "$project/.pi/settings.json") == "$settings" ]]
}
filtered='{"source":"npm:@kriswill/pi-hand","extensions":[]}'
project_case false "$filtered" user
project_case true "$filtered" '' # bundled extension only
project_case true '"npm:@kriswill/pi-hand"' project
project_case false '"npm:@kriswill/pi-hand"' user
project_case false "$filtered" '' yes
# A project-only copy must be loaded only when trusted, and stay inactive.
echo '{"defaultProvider":"localtest","defaultModel":"first"}' > "$agent/settings.json"
project_case true '"npm:@kriswill/pi-hand"' project
project_case false '"npm:@kriswill/pi-hand"' ''
project_case true '"npm:@kriswill/pi-hand"' '' no
echo 'Trusted and untrusted project package overrides passed.'
