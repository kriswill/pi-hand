#!/usr/bin/env bash
# Exercise the packed CLI with a disposable Node layout and no registry traffic.
set -euo pipefail
# Pi and pi-hand resolve paths; macOS temporary directories are symlinked.
work=$(cd "$(mktemp -d)" && pwd -P)
trap 'tmux -S "$work/socket" kill-server 2>/dev/null || :; rm -rf -- "$work"' EXIT
archive=${1:-dist/npm/pi-hand.tgz}
prefix="$work/test prefix"
modules="$prefix/lib/node_modules"
pkg="$modules/@kriswill/pi-hand"
mkdir -p "$prefix/bin" "$modules/npm/bin" "$pkg" "$work/home"
cp "$(node -p process.execPath)" "$prefix/bin/node"
tar -xzf "$archive" -C "$pkg" --strip-components=1
cp "$pkg/package.json" "$work/initial.json"
ln -s "$PWD/node_modules" "$pkg/node_modules"
ln -s "$pkg/bin/pi-hand.mjs" "$prefix/bin/pi-hand"
cat > "$work/mock.mjs" <<'JS'
// Only the parent should see the simulated registry. Keep the RPC child offline.
process.env.NODE_OPTIONS = `--import=${new URL('./offline.mjs',import.meta.url)}`;
globalThis.fetch = async url => {
  if (url !== 'https://registry.npmjs.org/-/package/@kriswill%2fpi-hand/dist-tags') throw Error();
  return Response.json({latest:'99.0.0'});
};
JS
echo "process.env.PI_OFFLINE = '1';" > "$work/offline.mjs"
cat > "$modules/npm/bin/npm-cli.js" <<'JS'
const fs = require('node:fs'), assert = require('node:assert/strict');
const [action,...args] = process.argv.slice(2), prefix = process.env.PREFIX;
if (action === 'prefix') console.log(prefix);
else if (action === 'config') console.log('https://registry.npmjs.org/');
else {
  assert.equal(action,'install');
  assert.equal(args.at(-1),'@kriswill/pi-hand@99.0.0');
  for (const flag of ['--ignore-scripts','--global',`--prefix=${prefix}`,'--registry=https://registry.npmjs.org/']) assert(args.includes(flag));
  fs.writeFileSync(process.env.HOME+'/install','called',{flag:'wx'});
  const root = prefix+'/lib/node_modules/@kriswill/pi-hand';
  fs.writeFileSync(root+'/package.json',JSON.stringify({...require(root+'/package.json'),version:'99.0.0'}));
  if (!process.env.STALE) fs.writeFileSync(root+'/bin/pi-hand.mjs',"console.log('pi-hand 99.0.0')");
}
JS
bun_prefix="$work/home/.bun"
global="$bun_prefix/install/global"
bun_pkg="$global/node_modules/@kriswill/pi-hand"
mkdir -p "$bun_prefix/bin" "$bun_pkg"
tar -xzf "$archive" -C "$bun_pkg" --strip-components=1
ln -s "$PWD/node_modules" "$bun_pkg/node_modules"
ln -s ../install/global/node_modules/@kriswill/pi-hand/bin/pi-hand.mjs "$bun_prefix/bin/pi-hand"
touch "$global/bun.lock"
node -e 'const {name,version}=require(process.argv[1]); console.log(JSON.stringify({dependencies:{[name]:"^"+version}}))' "$bun_pkg/package.json" > "$global/package.json"
export PATH="$bun_prefix/bin:$prefix/bin:$PATH"
info=$("$prefix/bin/node" "$prefix/bin/pi-hand" --doctor)
[[ $info == *'Multiple pi-hand installations'* && $info == *'Bun global'*'active · npm layout'* ]]
[[ $(grep -c 'matches pin' <<<"$info") == 2 ]]
cd "$work/home"
tm() { env -i PATH="$PATH" LANG=C.UTF-8 HOME="$PWD" PREFIX="$prefix" MOCK="$work/mock.mjs" SHELL="$(command -v bash)" tmux -S "$work/socket" -f /dev/null "$@"; }
wait_for() {
  for _ in {1..120}; do
    screen=$(tm capture-pane -p)
    if [[ $screen == *"$1"* ]]; then return; fi
    sleep .05
  done
  echo "$screen"; exit 1
}
cmd='"$PREFIX/bin/node" --import "$MOCK" "$PREFIX/bin/pi-hand" --update; echo RESULT=$?; exec bash --norc'
tm new-session -d -x 120 -y 28 '"$PREFIX/bin/node" --import "$MOCK" "$PREFIX/bin/pi-hand" --no-extensions --no-mcp --no-session; echo RESULT=$?; exec bash --norc'
wait_for '↑ pi-hand 99.0.0 available · /update'
tm send-keys '/update' Enter
wait_for 'Verify the destination before confirming.'
[[ $screen == *'Multiple pi-hand installations'*'same launcher by absolute path with --update'* ]]
[[ $screen != *'pi-hand --update'* && $screen != *'pi-hand.cmd --update'* ]]
[[ $screen == *'npm latest: 99.0.0 · Update available.'* ]]
tm send-keys '/status' Enter
wait_for 'Runtime '
[[ $screen == *'Runtime'*'Node '* ]]
[[ ! -e install ]]
tm send-keys '/quit' Enter
wait_for 'RESULT=0'
# Keep the UI check above on JS so its fetch mock stays in the parent.
# --update itself must stay in JS even with a usable native dependency.
if [[ -n ${2:-} ]]; then
  for root in "$pkg" "$bun_pkg"; do
    platform="$root/node_modules/@kriswill/pi-hand-linux-x64"
    rm "$root/node_modules"
    mkdir -p "$platform"
    ln -s "$OLDPWD/node_modules/@earendil-works" "$root/node_modules/@earendil-works"
    tar -xzf "$2" -C "$platform" --strip-components=1
  done
  "$prefix/bin/node" "$prefix/bin/pi-hand" --self-test | grep -F 'Native frontend RPC check passed.'
fi
tm respawn-pane -k "$cmd"
wait_for 'Type yes'
tm send-keys Enter
wait_for 'RESULT=0'
[[ $screen == *Cancelled* && ! -e install ]]
for stale in 1 ''; do
  tm respawn-pane -k "STALE=$stale $cmd"
  wait_for 'Type yes'
  tm send-keys yes Enter
  if [[ $stale ]]; then
    wait_for 'RESULT=1'
    [[ -f install && $screen != *'┻━┻'* ]]
    rm install
    cp "$work/initial.json" "$pkg/package.json"
  else
    wait_for 'RESULT=0'
    [[ -f install && $screen == *'┻━┻  Installed pi-hand 99.0.0'* ]]
  fi
done
echo 'Packed update: cancellation, stale launcher rejection and verified success passed.'

# The shared shim must hand control to Bun before loading Pi. Intercept
# the version lookup and package-manager write; run the actual client in Bun.
ln -s "$(command -v bun)" "$work/real-bun"
# Neither the native Bun entry nor its Pi subprocess may need Node or host Pi.
mkdir "$work/restricted"
for tool in bash cat env sh; do ln -s "$(command -v "$tool")" "$work/restricted/$tool"; done
mkdir project
cd project
echo 'preload = ["./unexpected.ts"]' >bunfig.toml
echo 'throw Error("Project preload ran")' >unexpected.ts
env -i HOME="$work/home" PATH="$work/restricted" PI_OFFLINE=1 "$(command -v bun)" --no-env-file --config=/dev/null "$bun_prefix/bin/pi-hand" --self-test
cd ..
cat > "$bun_prefix/bin/bun" <<'SH'
#!/bin/sh
set -eu
if [ "$1" != add ]; then
  [ "$1" = --no-env-file ] && [ "$2" = --config=/dev/null ] || exit 1
  exec "$HOME/../real-bun" --preload "$MOCK" "$@"
fi
[ "$*" = 'add --global --exact --ignore-scripts --registry=https://registry.npmjs.org/ @kriswill/pi-hand@99.0.0' ]
[ "$(cd "$HOME" && pwd -P)" = "$(pwd -P)" ] && [ -z "${NODE_OPTIONS:-}${PREFIX:-}" ] || exit 1
cd "$BUN_INSTALL/install/global"
(set -C; echo called > called)
echo '{"dependencies":{"@kriswill/pi-hand":"99.0.0"}}' >package.json
cd node_modules/@kriswill/pi-hand
echo '{"name":"@kriswill/pi-hand","version":"99.0.0"}' >package.json
echo "console.log('pi-hand 99.0.0')" >bin/pi-hand.mjs
SH
chmod +x "$bun_prefix/bin/bun"
cmd='"$PREFIX/bin/node" "$HOME/.bun/bin/pi-hand" --update; echo RESULT=$?; exec bash --norc'
tm respawn-pane -k "$cmd"
wait_for 'Type yes'
[[ $screen == *'global bun install'* && $screen == *'Multiple pi-hand installations'* && $screen == *'active · Bun global'* ]]
tm send-keys Enter
wait_for 'RESULT=0'
[[ $screen == *Cancelled* && ! -e $global/called ]]
tm respawn-pane -k "$cmd"
wait_for 'Type yes'
mv "$bun_prefix/bin/pi-hand" "$bun_prefix/bin/other"
tm send-keys yes Enter
wait_for 'RESULT=1'
[[ ! -e $global/called && $screen != *'┻━┻'* ]]
mv "$bun_prefix/bin/other" "$bun_prefix/bin/pi-hand"
tm respawn-pane -k "$cmd"
wait_for 'Type yes'
tm send-keys yes Enter
wait_for 'RESULT=0'
[[ -f $global/called && $screen == *'┻━┻  Installed pi-hand 99.0.0'* ]]
echo 'Bun global: cancellation, changed launcher refusal and verified success passed.'
