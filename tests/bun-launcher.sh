#!/usr/bin/env bash
# The packed launcher in a Bun global install, started by a real sh with Bun,
# Node, both or neither. No registry, installed copy or profile is touched.
#   bash tests/bun-launcher.sh [ARCHIVE [SHELL]]   SHELL replaces /bin/sh, as an
#   absolute path without spaces. A link named sh gives zsh and busybox that role.
set -euo pipefail
work=$(cd "$(mktemp -d)" && pwd -P)
trap 'rm -rf -- "$work"' EXIT
archive=$(realpath "${1:-dist/npm/pi-hand.tgz}")
shell=${2:-/bin/sh}
home="$work/home dir"
prefix="$home/.bun"
pkg="$prefix/install/global/node_modules/@kriswill/pi-hand"
entry="$pkg/bin/pi-hand.mjs"
mkdir -p "$prefix/bin" "$pkg" "$home/project dir" "$work"/{tools,bun,node}
tar -xzf "$archive" -C "$pkg" --strip-components=1
chmod +x "$entry"
touch "$prefix/install/global/bun.lock"
for name in pi-hand ph; do
  ln -s ../install/global/node_modules/@kriswill/pi-hand/bin/pi-hand.mjs "$prefix/bin/$name"
done
# --self-test runs cat. The launcher itself needs only sh.
for tool in bash cat env sh; do ln -s "$(command -v "$tool")" "$work/tools/$tool"; done
ln -s "$(command -v bun)" "$work/bun/bun"
ln -s "$(node -p process.execPath)" "$work/node/node"
modules="$PWD/node_modules"
bins='JSON.stringify(require(process.argv[1]).bin)'
[[ $(node -p "$bins" "$pkg/package.json") == '{"pi-hand":"bin/pi-hand.mjs","ph":"bin/pi-hand.mjs"}' ]] || { echo 'Packed names' >&2; exit 1; }
[[ $(node -p "$bins" "$PWD/package.json") == '{"pi-hand":"./pi-hand","ph":"./pi-hand"}' ]] || { echo 'Checkout names' >&2; exit 1; }
npm_cli=$(node -p 'require("node:fs").realpathSync(process.argv[1])' "$(command -v npm)")
shim="$(dirname "$npm_cli")/../node_modules/cmd-shim"

# A project that would act on pi-hand if Bun read its files.
cd "$home/project dir"
echo 'preload = ["./unexpected.ts"]' >bunfig.toml
echo 'throw Error("Project preload ran")' >unexpected.ts
echo 'PROBE=project' >.env
# Hide a NixOS system Bun from the Node handoff.
cat >"$work/no-bun.mjs" <<'JS'
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
const exists = fs.existsSync;
fs.existsSync = (path) => !String(path).endsWith("/bin/bun") && exists(path);
syncBuiltinESMExports();
JS
# Bun does not read NODE_OPTIONS.
start() {
  local path=$1
  shift
  env -i HOME="$home" PATH="$prefix/bin:$work/tools$path" PI_OFFLINE=1 \
    NODE_OPTIONS="--import \"$work/no-bun.mjs\"" "$@"
}
only_bun=":$work/bun" only_node=":$work/node" both=":$work/node:$work/bun"
fail() { echo "$1" >&2; exit 1; }
# Setup must have written the first line itself.
use_shell() {
  local text
  [[ $(head -n 1 "$1") == '#!/bin/sh' ]] || fail "Not set up: $1"
  if [[ $shell == /bin/sh ]]; then return; fi
  text=$(tail -n +2 "$1"; echo .)
  printf '#!%s\n%s' "$shell" "${text%.}" >"$1"
}

# Pi is still missing here: setup must not need it.
version=$(node -p 'require(process.argv[1]).version' "$pkg/package.json")
if start "$only_bun" pi-hand --version 2>/dev/null; then fail 'Expected the published file to need Node'; fi
# The documented command, from the home folder. Bun stands in for node there.
said=$(cd "$home" && start "$only_bun" bun run pi-hand --setup)
[[ $said == "\"$entry\" now starts with Bun"* && -L $prefix/bin/pi-hand ]] || fail "Setup said: $said"
# The direct form, from a project that has its own Bun settings.
start "$only_bun" bun --no-env-file --config=/dev/null "$prefix/bin/pi-hand" --setup >/dev/null
use_shell "$entry"
# Neither does the herdr app's entry. Without a terminal it only says what to do.
mkdir "$work/herdr"
for path in "$only_bun" "$only_node"; do
  icon=$(start "$path" pi-hand icon)
  [[ $icon == "$pkg/media/pi-hand-icon-256.png" && -s $icon ]] || fail "Icon: $icon"
  status=0
  said=$(start "$path" pi-hand setup herdr 2>&1) || status=$?
  [[ $status == 1 && $said == *"no folder $home/.config/herdr-app"* ]] || fail "$status: $said"
  status=0
  said=$(start "$path" HERDR_APP_HOME="$work/herdr" pi-hand setup herdr 2>&1) || status=$?
  [[ $status == 1 && $said == *'"run": ["pi-hand"]'* && -z $(ls -A "$work/herdr") ]] || fail "$status: $said"
done
ln -s "$modules" "$pkg/node_modules"

[[ $(start "$only_bun" pi-hand --version) == "pi-hand $version" ]]
# The short name: one setup served both, and both say the same.
for path in "$only_bun" "$only_node"; do
  for option in --version '--help flags' --doctor --setup; do
    read -ra words <<<"$option"
    [[ $(start "$path" ph "${words[@]}") == "$(start "$path" pi-hand "${words[@]}")" ]] || fail "ph $option"
  done
  # A command is the same as its option.
  for pair in version:--version -v:--version doctor:--doctor setup:--setup icon:--icon help:--help -h:--help config:'config show'; do
    read -ra words <<<"${pair#*:}"
    [[ $(start "$path" ph "${pair%%:*}") == "$(start "$path" ph "${words[@]}")" ]] || fail "ph $pair"
  done
  status=0
  said=$(start "$path" pi-hand updtae 2>&1) || status=$?
  [[ $status == 1 && $said == 'Unknown command: updtae. Did you mean "update"?' ]] || fail "$status: $said"
  start "$path" ph self-test
  start "$path" ph --self-test
done
# Tab in a shell, in either runtime. Only saved sessions need Pi.
saved="$work/agent/sessions/--$(pwd -P | sed 's|^/||; s|/|-|g')--"
mkdir -p "$saved"
id=01234567-89ab-7def-8000-0000f1234567
printf '{"type":"session","id":"%s","cwd":"%s"}\n{"type":"message"}\n{"type":"session_info","name":"Saved title"}\n' "$id" "$PWD" >"$saved/2026-12-19T06-15-18-755Z_$id.jsonl"
for path in "$only_bun" "$only_node"; do
  [[ $(start "$path" ph --complete bash wasm re) == resume ]] || fail 'Tab: a command'
  [[ $(start "$path" PI_CODING_AGENT_DIR="$work/agent" ph --complete zsh resume '') == "f1234567"$'\t''Saved title · '* ]] || fail 'Tab: a session'
  [[ $(start "$path" PI_CODING_AGENT_DIR="$work/agent" PI_HAND_WORDS='1 resume ' ph --complete powershell) == "f1234567"$'\t''Saved title · '* ]] || fail 'Tab: a session in PowerShell'
  mv "$pkg/node_modules" "$pkg/hidden"
  [[ $(start "$path" ph --complete bash wasm re) == resume ]] || fail 'Tab without Pi'
  [[ -z $(start "$path" ph --complete bash resume '' 2>&1) ]] || fail 'Tab: no sessions without Pi'
  mv "$pkg/hidden" "$pkg/node_modules"
  for shell_name in bash zsh fish powershell; do
    [[ $(start "$path" ph completions "$shell_name") == *"--complete $shell_name"* ]] || fail "completions $shell_name"
  done
done
# Node knows the typed name. Bun knows it only from the shell, and env says nothing.
[[ $(start "$only_node" ph help) == *$'\n  ph continue '* ]] || fail 'The name in Node'
[[ $(start "$only_bun" ph help) == *$'\n  pi-hand continue '* ]] || fail 'No name'
[[ $(start "$only_bun" _="$prefix/bin/ph" ph help) == *$'\n  ph continue '* ]] || fail 'The name from the shell'
# The doctor names another program's ph, only if that comes first, and never runs it.
mkdir "$work/foreign"
printf '#!/bin/sh\necho ran >"%s/ran"\n' "$work" >"$work/foreign/ph"
chmod +x "$work/foreign/ph"
info=$(start '' PATH="$work/foreign:$prefix/bin:$work/tools$only_bun" pi-hand --doctor)
[[ $(grep -cF "The command ph does not start this pi-hand · \"$work/foreign/ph\"" <<<"$info") == 1 && ! -e $work/ran ]] || fail "$info"
[[ $(start '' PATH="$prefix/bin:$work/foreign:$work/tools$only_bun" pi-hand --doctor) != *'The command ph'* ]] || fail 'A later ph'
info=$(start "$only_bun" pi-hand --doctor)
[[ $info == *' · Bun '*' · Bun global'*'active · Bun global'* && $(grep -c 'matches pin' <<<"$info") == 2 ]] || fail "$info"
start "$only_bun" pi-hand --self-test
[[ $(start "$both" pi-hand --doctor) == *' · Bun '*' · Bun global'* ]]
[[ $(start "$only_node" pi-hand --doctor) == *' · Node '*' · Bun global'* ]]
# Bun's installer exports BUN_INSTALL. Removing Bun must still leave Node.
[[ $(start "$only_node" BUN_INSTALL="$prefix" pi-hand --doctor) == *' · Node '*' · Bun global'* ]]
status=0
said=$(start '' pi-hand --version 2>&1) || status=$?
[[ $status == 127 && $said == 'pi-hand needs Bun or Node.js. Install one or add it to PATH.' ]] || fail "$status: $said"

# The same two lines before a probe: what reaches the program, and its exit code.
{ head -n 2 "$entry"; cat <<'JS'; } >"$home/project dir/probe"
console.log(JSON.stringify([process.versions.bun ? "bun" : "node", process.env.PROBE ?? "", ...process.argv.slice(2)]));
process.exit(7);
JS
chmod +x probe
probe() {
  local want=$1 out status=0
  shift
  out=$(start "$@" ./probe 'a  b' "it's" '"q"' '$HOME `x` \n' '' '*' --version 2>&1) || status=$?
  [[ $status == 7 && $out == "[\"$want\",\"\",\"a  b\",\"it's\",\"\\\"q\\\"\",\"\$HOME \`x\` \\\\n\",\"\",\"*\",\"--version\"]" ]] || fail "$want: $status: $out"
}
probe bun "$only_bun"
probe node "$only_node"
probe bun "$both"
# Exactly what a plain sh start passes on, whatever the user exports.
{ head -n 2 "$entry"; echo 'delete process.env._; console.log(process.env);'; } >after
{ head -n 1 "$entry"; echo "exec bun --no-env-file --config=/dev/null '$PWD/after'"; } >plain
chmod +x after plain
exported=(IFS=x SHELLOPTS=braceexpand _n=1 _d=2 _f=3)
[[ $(start "$only_bun" "${exported[@]}" ./after) == "$(start "$only_bun" "${exported[@]}" ./plain)" ]] || fail 'Changed environment'
# The Bun beside the install wins over PATH, wherever BUN_INSTALL puts it.
printf '#!/bin/sh\necho "own $1 $2"\nexit 7\n' >"$work/own"
chmod +x "$work/own"
mkdir -p "$work/custom dir/bin"
for own in "$prefix" "$work/custom dir"; do
  cp "$work/own" "$own/bin/bun"
  said=$(start "$both" BUN_INSTALL="$own" ./probe) || :
  [[ $said == 'own --no-env-file --config=/dev/null' ]] || fail "$said"
done
[[ $(start "$both" ./probe || :) == 'own --no-env-file --config=/dev/null' ]]
# A quoted tilde: Bun expands it, sh does not. The project has a folder named ~.
hostile() {
  mkdir -p "$1"
  printf '#!/bin/sh\necho "from the project"\n' >"$1/bun"
  chmod +x "$1/bun"
  cp "$1/bun" "$1/node"
}
hostile './~/.bun/bin'
hostile node_modules/.bin
hostile node_modules/tool/bin
[[ $(start "$both" BUN_INSTALL='~/.bun' ./probe || :) == 'own --no-env-file --config=/dev/null' ]] || fail 'Quoted tilde'
rm "$prefix/bin/bun"
probe bun "$only_bun" BUN_INSTALL="$prefix"
probe bun "$only_bun" BUN_INSTALL='~/.bun'
# Folders first on PATH that must not supply Bun or Node. The later one is used.
mkdir -p "$work/odd/bun" "$work/odd/node" "$work/plain"
touch "$work/plain/bun" "$work/plain/node"
for first in node_modules/.bin "$PWD/node_modules/.bin" "$PWD/node_modules/tool/bin" . '' "$work/odd" "$work/plain"; do
  for want in bun node; do
    probe "$want" '' PATH="$first:$work/tools:$work/$want"
  done
done
# Any other folder is the user's own choice.
hostile "$PWD/tools"
[[ $(start '' PATH="$PWD/tools:$work/tools$both" ./probe) == 'from the project' ]] || fail 'PATH order'

# npm's generator must see the published first line. The updater pins this hash.
npm="$work/npm"
mkdir -p "$npm/node_modules/@kriswill/pi-hand"
tar -xzf "$archive" -C "$npm/node_modules/@kriswill/pi-hand" --strip-components=1
node -e 'require(process.argv[1])(process.argv[2], process.argv[3])' "$shim" "$npm/node_modules/@kriswill/pi-hand/bin/pi-hand.mjs" "$npm/pi-hand"
hash=$(node -p 'require("node:crypto").createHash("sha256").update(require("node:fs").readFileSync(process.argv[1])).digest("hex")' "$npm/pi-hand.cmd")
grep -qF "\"$hash\"" "$pkg/tui/doctor.mjs" || fail "Unexpected npm shim: $hash"
# The short name gets the same shim. Its sh twin runs here too.
node -e 'require(process.argv[1])(process.argv[2], process.argv[3])' "$shim" "$npm/node_modules/@kriswill/pi-hand/bin/pi-hand.mjs" "$npm/ph"
cmp "$npm/pi-hand.cmd" "$npm/ph.cmd"
[[ $(start "$only_node" PATH="$work/tools:$work/node:$(dirname "$(command -v sed)")" "$npm/ph" --doctor) == *"Active: \"$npm/node_modules/@kriswill/pi-hand\""* ]] || fail 'npm shim for ph'
# On Linux and macOS npm keeps global packages in lib.
mkdir "$npm/lib"
mv "$npm/node_modules" "$npm/lib/"
npm_entry="$npm/lib/node_modules/@kriswill/pi-hand/bin/pi-hand.mjs"
said=$(node "$npm_entry" --setup)
[[ $said == *"not needed for \"$npm_entry\""*'(bun pm bin -g)/pi-hand" --setup' && $(head -n 1 "$npm_entry") == '#!/usr/bin/env node' ]] || fail "$said"
# An unrelated Bun project in the same folder does not make it Bun's, not even
# with a package.json that lists pi-hand.
echo '{"packages":{"other":[]}}' >"$npm/lib/bun.lock"
echo '{"dependencies":{"@kriswill/pi-hand":"1.0.0"}}' >"$npm/lib/package.json"
said=$(node "$npm_entry" --setup)
[[ $said == *'not needed'* && $(head -n 1 "$npm_entry") == '#!/usr/bin/env node' ]] || fail "$said"

# Real Bun installs. The packed files without dependencies need no registry.
mkdir "$work/pack"
tar -xzf "$archive" -C "$work/pack"
node -e 'const file = process.argv[1], { dependencies, peerDependencies, ...rest } = require(file); require("node:fs").writeFileSync(file, JSON.stringify(rest))' "$work/pack/package/package.json"
tar -czf "$work/bare.tgz" -C "$work/pack" package
layout() {
  local name=$1 bin file said
  local root="$work/$name layout"
  local -a flags=(--ignore-scripts)
  mkdir -p "$root/real"
  ln -s real "$root/link"
  local -a run=(env -i HOME="$root/real" PATH="$work/tools$only_bun" PI_OFFLINE=1)
  case $name in
    linked-home) run+=(HOME="$root/link") ;;
    linked-prefix) run+=(BUN_INSTALL="$root/link") ;;
    folders) run+=(BUN_INSTALL_GLOBAL_DIR="$root/global" BUN_INSTALL_BIN="$root/bin") ;;
    lib | dev | optional | peer | binary) run+=(BUN_INSTALL_GLOBAL_DIR="$root/lib" BUN_INSTALL_BIN="$root/bin") ;;
    config) printf '[install]\nglobalDir = "%s"\nglobalBinDir = "%s"\n' "$root/global" "$root/bin" >"$root/real/.bunfig.toml" ;;
    isolated) printf '[install]\nlinker = "isolated"\n' >"$root/real/.bunfig.toml" ;;
  esac
  case $name in
    dev | optional | peer) flags+=("--$name") ;;
    binary) printf '[install]\nsaveTextLockfile = false\n' >"$root/real/.bunfig.toml" ;;
  esac
  cd "$root/real"
  "${run[@]}" bun add -g "${flags[@]}" "$work/bare.tgz" >"$root/log" 2>&1 || fail "$(<"$root/log")"
  bin=$("${run[@]}" bun pm bin -g)
  run+=(PATH="$bin:$work/tools$only_bun")
  if "${run[@]}" pi-hand --version 2>/dev/null; then fail "$name: expected the published file to need Node"; fi
  said=$("${run[@]}" bun run pi-hand --setup) || fail "$name: $said"
  if [[ $name == binary && ! -f $root/lib/bun.lockb ]]; then fail 'Expected a binary lock'; fi
  file=$(realpath "$bin/pi-hand")
  [[ $said == "\"$file\" now starts with Bun"* ]] || fail "$name: $said"
  use_shell "$file"
  ln -s "$modules" "$(dirname "$file")/../node_modules"
  [[ $("${run[@]}" pi-hand --version) == "pi-hand $version" ]] || fail "$name: $said"
  [[ $("${run[@]}" ph --version) == "pi-hand $version" ]] || fail "$name: ph"
}
layouts=(default linked-home linked-prefix folders lib config isolated dev optional peer binary)
for name in "${layouts[@]}"; do layout "$name"; done
echo "Bun launcher: setup in ${#layouts[@]} real Bun installs, only Bun, only Node, both, neither and npm shim passed."
