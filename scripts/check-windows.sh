#!/usr/bin/env bash
# Development-host qualification of the Windows ZIP. Not a ConPTY test.
set -euo pipefail
unset CDPATH
cd -P -- "$(dirname -- "$0")/.."
# Pi reports resolved paths; macOS temporary directories are symlinked.
work=$(cd "$(mktemp -d)" && pwd -P)
trap 'rm -rf -- "$work"' EXIT
(cd dist; sha256sum -c pi-hand-windows.zip.sha256)
bun -e 'await new Bun.Archive(Bun.file("dist/pi-hand-windows.zip"), {format:"zip"}).extract(process.argv[1])' "$work"
repo=$PWD
app=$work/pi-hand
pi=$PWD/node_modules/@earendil-works/pi-coding-agent
node=$(command -v node)
version=$("$node" -p 'require("./package.json").devDependencies["@earendil-works/pi-coding-agent"]')
actual=$("$node" -p 'require("./node_modules/@earendil-works/pi-coding-agent/package.json").version')
[[ $actual == "$version" ]] || { echo "Expected pinned Pi $version, found $actual" >&2; exit 1; }
mkdir -p "$work/bin" "$work/home" "$work/project" "$work/npm prefix/node_modules/@earendil-works"
for tool in bash sh cat grep sleep env; do ln -s "$(command -v "$tool")" "$work/bin/$tool"; done
ln -s "$pi" "$work/npm prefix/node_modules/@earendil-works/pi-coding-agent"
touch "$work/npm prefix/pi.cmd"
cd "$work/project"
run() {
  env -i HOME="$work/home" PATH="$work/bin:$prefix" LOCALAPPDATA="$work/home" LANG=C.UTF-8 "$node" "$@"
}
prefix="$work/npm prefix"
run "$app/install.mjs"
for f in LICENSE.md THIRD_PARTY_NOTICES.md; do
  cmp "$repo/$f" "$app/$f"
  cmp "$repo/$f" "$work/home/pi-hand/$f"
done
client=$work/home/pi-hand/windows/start.mjs
run "$client" --self-test
# Tab in PowerShell: the words come in a variable.
[[ $(PI_HAND_WORDS='1 --thinking h' "$node" "$client" --complete powershell) == high ]] || { echo 'No answer to Tab' >&2; exit 1; }
if run "$app/install.mjs" 2>/dev/null; then echo 'Existing install overwritten'; exit 1; fi
run "$client" --version
prefix="$work/managed/bin"
root=$work/managed/install
mkdir -p "$prefix" "$root/releases/$version/node_modules/@earendil-works"
touch "$prefix/pi.cmd" "$prefix/pi-launcher.js"
printf '%s' '{"kind":"pi-managed-install","schemaVersion":1,"layout":"releases-v1"}' > "$root/managed-install.json"
printf '%s\r\n' "$version" > "$root/current-version"
ln -s "$pi" "$root/releases/$version/node_modules/@earendil-works/pi-coding-agent"
dest="$work/Zoë's installed client"
run "$app/install.mjs" --destination "$dest"
run "$dest/windows/start.mjs" --self-test
# The ZIP has no command on PATH, so the line for the profile has the path, quoted.
line="& '${dest//\'/\'\'}/pi-hand.ps1' completions powershell | Out-String | Invoke-Expression"
guide=$(run "$dest/windows/start.mjs" completions)
grep -qxF "  $line" <<<"$guide" || { echo "Expected: $line, got: $guide" >&2; exit 1; }
printf '1.10.0\r\n' > "$root/current-version"
if run "$dest/windows/start.mjs" --version >"$work/stale" 2>&1; then echo 'Stale Pi accepted'; exit 1; fi
grep -qF 'The Windows ZIP requires managed Pi' "$work/stale"
printf '%s\r\n' "$version" > "$root/current-version"
run "$dest/windows/start.mjs" --version
# Node has no TOML parser: settings can only be read with the bundled one.
reader="$work/settings home"
mkdir -p "$reader/.config/pi-hand"
printf '[pictx]\nintroduction = "Synthetic."\n' >"$reader/.config/pi-hand/config.toml"
show() {
  env -i HOME="$reader" PATH="$work/bin:$prefix" LANG=C.UTF-8 "$node" "$dest/windows/start.mjs" config show
}
settings=$(show)
grep -Eq 'introduction +10 characters +personal' <<<"$settings"
mv "$dest/node_modules" "$work/parked"
if show >"$work/unread" 2>&1; then echo 'Settings read without the bundled parser'; exit 1; fi
grep -q 'smol-toml is missing' "$work/unread"
mv "$work/parked" "$dest/node_modules"
prefix=$work/bin
run "$app/install.mjs" --destination "$work/custom" --pi-root "$pi"
# Only the TOML reader that Node lacks. Everything else comes from Pi.
[[ $(ls -A "$dest/node_modules") == smol-toml ]]
diff -r --exclude='*.d.ts' --exclude=README.md "$repo/node_modules/smol-toml" "$dest/node_modules/smol-toml"
[[ ! -e "$work/project/.pi" && ! -e "$work/home/.pi" ]]
echo 'Host ZIP check passed: existing managed/npm/custom Pi; no global Pi, Bun or dependencies beyond the bundled smol-toml.'
# Ordinary (non-demo) launch: a disposable Pi profile and an extension confirm
# inheritance, without relying on real credentials or sending a model prompt.
agent="$work/custom agent"
mkdir -p "$agent/extensions"
printf '%s' '{"defaultProvider":"localtest","defaultModel":"profile-fixture"}' >"$agent/settings.json"
printf '%s' '{"providers":{"localtest":{"baseUrl":"http://127.0.0.1:1/v1","api":"openai-completions","apiKey":"fixture-only","models":[{"id":"profile-fixture"}]}}}' >"$agent/models.json"
cat >"$agent/extensions/local.ts" <<'JS'
export default function(pi) {
  pi.registerCommand('checkprofile',{description:'Local fixture',handler:async (_,ctx)=>{
    ctx.ui.notify('PROFILE OK: '+ctx.cwd+' '+ctx.model?.id,'info');
  }});
}
JS
sock="$work/test.sock"
trap 'tmux -S "$sock" kill-server 2>/dev/null || :; rm -rf -- "$work"' EXIT
env -i HOME="$work/home" LANG=C.UTF-8 SHELL="$(command -v bash)" PATH="$work/bin" PI_OFFLINE=1 \
  PI_CODING_AGENT_DIR="$agent" NODE="$node" APP="$dest/windows/start.mjs" \
  "$(command -v tmux)" -S "$sock" -f /dev/null new-session -d -x 130 -y 28 '"$NODE" "$APP" --no-mcp; echo RESULT=$?; sleep 30'
wait_for() {
  for _ in {1..160}; do
    screen=$(tmux -S "$sock" capture-pane -p)
    if [[ $screen == *"$1"* ]]; then return; fi
    sleep .05
  done
  echo "Expected $1: $screen" >&2; exit 1
}
wait_for 'profile-fixture · off'
tmux -S "$sock" send-keys /checkprofile Enter
wait_for "PROFILE OK: $PWD profile-fixture"
tmux -S "$sock" send-keys C-d
wait_for 'RESULT=0'
echo 'Installed profile, project directory, model, extension and clean exit passed.'
