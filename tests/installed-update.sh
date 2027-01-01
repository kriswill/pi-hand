#!/usr/bin/env bash
# Exercise the packed CLI with a disposable Node layout and no registry traffic.
set -euo pipefail
# Pi and pi-hand resolve paths; macOS temporary directories are symlinked.
work=$(cd "$(mktemp -d)" && pwd -P)
trap 'tmux -S "$work/socket" kill-server 2>/dev/null || :; chmod -f u+w "$work/test prefix/"{bin,lib/node_modules,lib/node_modules/@kriswill/pi-hand} || :; rm -rf -- "$work"' EXIT
archive=$(realpath "${1:-dist/npm/pi-hand.tgz}")
bash tests/bun-launcher.sh "$archive"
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
  if (process.env.FAIL) {
    console.error(`npm error token npm_SECRET\n${process.env.FAIL}`);
    process.exit(7);
  }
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
tm respawn-pane -k "$cmd"
wait_for 'Type yes'
tm send-keys Enter
wait_for 'RESULT=0'
[[ $screen == *Cancelled* && ! -e install ]]
# A folder of another user: no question, no npm install, the command instead.
# Permission bits do not stop root, so refuse on its behalf.
cat > "$work/denied.mjs" <<'JS'
import fs from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
const access = fs.accessSync;
fs.accessSync = (path,mode) => {
  const code = process.env.DENIED || (process.getuid() === 0 && 'EACCES');
  if (code && path === process.env.PREFIX+'/bin') throw Object.assign(Error(code),{code});
  access(path,mode);
};
syncBuiltinESMExports();
JS
chmod a-w "$prefix/bin"
tm respawn-pane -k "NODE_OPTIONS=\"--import \$HOME/../denied.mjs\" $cmd"
wait_for 'RESULT='
chmod u+w "$prefix/bin"
screen=$(tm capture-pane -pJ)
[[ $screen == *"pi-hand is installed system-wide: you cannot write to \"$prefix/bin\". To update it, run:"* ]] || { echo "$screen"; exit 1; }
[[ $screen == *"sudo npm install --global --prefix='$prefix' --ignore-scripts @kriswill/pi-hand@99.0.0"*'RESULT=1'* ]]
[[ $screen != *'Type yes'* && $screen != *'Update failed'* && ! -e install ]]
# npm replaces the package from its scope folder: these two may be read-only.
chmod a-w "$modules" "$pkg"
tm respawn-pane -k "$cmd"
wait_for 'Type yes'
tm send-keys Enter
wait_for 'RESULT=0'
chmod u+w "$modules" "$pkg"
denied='NODE_OPTIONS="--import $HOME/../denied.mjs"'
tm respawn-pane -k "DENIED=ENOENT $denied $cmd"
wait_for 'Type yes'
tm send-keys Enter
wait_for 'RESULT=0'
tm respawn-pane -k "DENIED=EROFS $denied $cmd"
wait_for 'RESULT=1'
screen=$(tm capture-pane -pJ)
[[ $screen == *"\"$prefix/bin\" is on a read-only file system. Use your original installer."* && $screen != *sudo* && $screen != *'Type yes'* ]] || { echo "$screen"; exit 1; }
# npm would expand this prefix.
odd="$work/odd \${HOME}"
cp -RP "$prefix" "$odd"
ln -sfn "$odd/lib/node_modules/@kriswill/pi-hand/bin/pi-hand.mjs" "$odd/bin/pi-hand"
tm respawn-pane -k "export PREFIX='$odd'; DENIED=EACCES $denied $cmd"
wait_for 'RESULT=1'
screen=$(tm capture-pane -pJ)
[[ $screen == *'not safe to show in a command. Use your original installer.'* && $screen != *sudo* && $screen != *'Type yes'* ]] || { echo "$screen"; exit 1; }
rm -r "$odd"
[[ ! -e install ]]
for failure in 'npm error code EACCES|EACCES' 'npm error other|exit code 7' 'npm error code NPM_SECRET|exit code 7'; do
  tm respawn-pane -k "FAIL='${failure%|*}' $cmd"
  wait_for 'Type yes'
  tm send-keys yes Enter
  wait_for 'RESULT=1'
  [[ -f install && $screen == *'Update failed. Check pi-hand --version and use your original installer.'*"Reason: npm failed with ${failure#*|}."* && $screen != *SECRET* ]] || { echo "$screen"; exit 1; }
  rm install
done
tm respawn-pane -k "FAIL='npm error code EEXIST
npm error path $prefix/bin/ph' $cmd"
wait_for 'Type yes'
tm send-keys yes Enter
wait_for 'RESULT=1'
screen=$(tm capture-pane -pJ)
[[ -f install && $screen == *"Reason: npm failed with EEXIST. Another program already has the command ph or pi-hand in npm's folder. Your pi-hand was not changed."* && $screen != *"$prefix/bin/ph"* ]] || { echo "$screen"; exit 1; }
rm install
echo 'Packed update: system-wide install explained, npm failure reduced to its code.'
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
# Neither the Bun entry nor its Pi subprocess may need Node or host Pi.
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
if [ -e "$BUN_INSTALL/fail" ]; then echo 'error: ENOSPC: npm_SECRET' >&2; exit 1; fi
if [ -e "$BUN_INSTALL/half" ]; then
  while IFS= read -r line; do printf '%s\n' "$line"; done <"$BUN_INSTALL/half" >"$BUN_INSTALL/install/global/node_modules/@kriswill/pi-hand/bin/pi-hand.mjs"
  echo 'error: failed to link @kriswill/pi-hand: EEXIST' >&2
  exit 1
fi
cd "$BUN_INSTALL/install/global"
(set -C; echo called > called)
echo '{"dependencies":{"@kriswill/pi-hand":"99.0.0"}}' >package.json
cd node_modules/@kriswill/pi-hand
echo '{"name":"@kriswill/pi-hand","version":"99.0.0"}' >package.json
# Bun installs the published first line again.
{ read -r _; IFS= read -r second; } <bin/pi-hand.mjs
if [ -e "$BUN_INSTALL/no-setup" ]; then
  while IFS= read -r line; do printf '%s\n' "$line"; done <"$BUN_INSTALL/no-setup" >bin/pi-hand.mjs
  exit
fi
printf '%s\n' '#!/usr/bin/env node' "$second" "console.log('pi-hand 99.0.0')" >bin/pi-hand.mjs
SH
chmod +x "$bun_prefix/bin/bun"
# Both global trees exist, but the cache launcher is outside PATH. Neither
# the Node handoff nor the updater may select the other installation.
cache="$work/home/.cache/.bun"
mkdir -p "$work/home/.cache"
cp -R "$bun_prefix" "$cache"
rm "$cache/bin/bun"
# Simulate a host with Bun only on PATH, including on NixOS runners.
cat > "$work/no-bun.mjs" <<'JS'
import fs from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
const exists = fs.existsSync;
fs.existsSync = path => !String(path).endsWith('/bin/bun') && exists(path);
syncBuiltinESMExports();
JS
for tree in "$cache" "$bun_prefix"; do
  info=$(env -i HOME="$work/home" PATH="$PATH" "$prefix/bin/node" --import "$work/no-bun.mjs" "$tree/bin/pi-hand" --doctor)
  [[ $info == *' · Node '*' · Bun global'* ]]
done
tm respawn-pane -k '"$PREFIX/bin/node" --import "$MOCK" --import "$HOME/../no-bun.mjs" "$HOME/.cache/.bun/bin/pi-hand" --update; echo RESULT=$?; exec bash --norc'
wait_for 'RESULT=1'
[[ $screen == *'Not a supported global'*'Bun, from your home folder: '* && ! -e $cache/install/global/called ]]
# The same when npm has never installed it: its folder is then not there at all.
mv "$modules/@kriswill" "$work/npm-copy"
tm respawn-pane -k '"$PREFIX/bin/node" --import "$MOCK" --import "$HOME/../no-bun.mjs" "$HOME/.cache/.bun/bin/pi-hand" --update; echo RESULT=$?; exec bash --norc'
wait_for 'RESULT=1'
[[ $screen == *'Not a supported global'*'Bun, from your home folder: '* && $screen != *'Update failed'* && ! -e $cache/install/global/called ]]
mv "$work/npm-copy" "$modules/@kriswill"
xdg="$work/home/custom cache"
mkdir -p "$xdg"
cp -R "$cache" "$xdg/.bun"
tm respawn-pane -k 'export XDG_CACHE_HOME="$HOME/custom cache"; "$PREFIX/bin/node" "$XDG_CACHE_HOME/.bun/bin/pi-hand" --update; echo RESULT=$?; exec bash --norc'
wait_for 'Type yes'
[[ $screen == *'global bun install'*'custom cache/.bun'* ]]
tm send-keys Enter
wait_for 'RESULT=0'
[[ $screen == *Cancelled* && ! -e $xdg/.bun/install/global/called ]]
info=$(env -i HOME="$work/home" PATH="$PATH" MOCK="$work/mock.mjs" "$prefix/bin/node" "$cache/bin/pi-hand" --doctor)
[[ $info == *' · Bun '*' · Bun global'* && $info == *'Active: "'"$cache"'/install/global/node_modules/@kriswill/pi-hand"'* ]]
# A custom absolute prefix still works, even with both defaults present.
custom="$work/home/custom prefix"
cp -R "$bun_prefix" "$custom"
tm respawn-pane -k 'export BUN_INSTALL="$HOME/custom prefix"; "$PREFIX/bin/node" "$BUN_INSTALL/bin/pi-hand" --update; echo RESULT=$?; exec bash --norc'
wait_for 'Type yes'
[[ $screen == *'global bun install'*'custom prefix'* ]]
tm send-keys Enter
wait_for 'RESULT=0'
[[ $screen == *Cancelled* && ! -e $custom/install/global/called ]]
cache_cmd='"$PREFIX/bin/node" "$HOME/.cache/.bun/bin/pi-hand" --update; echo RESULT=$?; exec bash --norc'
tm respawn-pane -k "BUN_INSTALL=\"\$HOME/.bun\" NODE_OPTIONS=\"--import \$MOCK\" $cache_cmd"
wait_for 'RESULT=1'
[[ $screen == *'Not a supported global'* && ! -e $global/called && ! -e $cache/install/global/called ]]
tm respawn-pane -k "$cache_cmd"
wait_for 'Type yes'
[[ $screen == *'global bun install'*'.cache/.bun'* ]]
tm send-keys yes Enter
wait_for 'RESULT=0'
[[ -f $cache/install/global/called && ! -e $global/called && $screen == *'Installed pi-hand 99.0.0'* ]]
echo 'Bun cache: explicit override respected and only the active installation updated.'
cmd='"$PREFIX/bin/node" "$HOME/.bun/bin/pi-hand" --update; echo RESULT=$?; exec bash --norc'
tm respawn-pane -k "$cmd"
wait_for 'Type yes'
[[ $screen == *'global bun install'* && $screen == *'Multiple pi-hand installations'* && $screen == *'active · Bun global'* ]]
tm send-keys Enter
wait_for 'RESULT=0'
[[ $screen == *Cancelled* && ! -e $global/called ]]
touch "$bun_prefix/fail"
tm respawn-pane -k "$cmd"
wait_for 'Type yes'
tm send-keys yes Enter
wait_for 'RESULT=1'
[[ $screen == *'Update failed.'*'Reason: bun failed with ENOSPC.'* && $screen != *SECRET* && ! -e $global/called ]]
rm "$bun_prefix/fail"
# Bun replaced the package, then could not link ph. pi-hand must still start without Node.
tar -xzOf "$archive" package/bin/pi-hand.mjs >"$bun_prefix/half"
[[ $(head -n 1 "$bun_prefix/half") == '#!/usr/bin/env node' ]]
tm respawn-pane -k "$cmd"
wait_for 'Type yes'
tm send-keys yes Enter
wait_for 'RESULT=1'
[[ $screen == *'Update failed.'*'Reason: bun failed with '* && $screen != *'Installed pi-hand'* ]] || { echo "$screen"; exit 1; }
[[ $(env -i HOME="$work/home" PATH="$bun_prefix/bin:$work/restricted" MOCK="$work/mock.mjs" pi-hand --version) == 'pi-hand '* ]] || { echo 'Needs Node after a failed update' >&2; exit 1; }
rm "$bun_prefix/half"
tm respawn-pane -k "$cmd"
wait_for 'Type yes'
mv "$bun_prefix/bin/pi-hand" "$bun_prefix/bin/other"
tm send-keys yes Enter
wait_for 'RESULT=1'
[[ ! -e $global/called && $screen != *'┻━┻'* ]]
mv "$bun_prefix/bin/other" "$bun_prefix/bin/pi-hand"
# Setup cannot use the new launcher: no success message.
cp -R "$bun_prefix" "$work/saved"
sed 2d "$bun_pkg/bin/pi-hand.mjs" >"$bun_prefix/no-setup"
tm respawn-pane -k "$cmd"
wait_for 'Type yes'
tm send-keys yes Enter
wait_for 'RESULT=1'
[[ -f $global/called && $screen == *'Nothing was changed'*'pi-hand@99.0.0 is installed, but its setup failed. pi-hand needs Node'* && $screen != *'Installed pi-hand'* ]]
# The printed command works from a project whose own code would act on bun run.
command=$(tm capture-pane -pJ | grep -e '--setup *$')
cp "$work/saved/install/global/node_modules/@kriswill/pi-hand/bin/pi-hand.mjs" "$bun_pkg/bin/pi-hand.mjs"
echo '{"scripts":{"pi-hand":"echo Project script ran"}}' >project/package.json
said=$(cd project && env -i HOME="$work/home" MOCK="$work/mock.mjs" PATH="$bun_prefix/bin:$work/restricted" bash -c "$command" 2>&1) || :
[[ $said == "\"$bun_pkg/bin/pi-hand.mjs\" now starts with Bun, or with Node if Bun is missing." ]] || { echo "$command: $said"; exit 1; }
[[ $(head -n 1 "$bun_pkg/bin/pi-hand.mjs") == '#!/bin/sh' ]]
rm -r "$bun_prefix"
mv "$work/saved" "$bun_prefix"
tm respawn-pane -k "$cmd"
wait_for 'Type yes'
tm send-keys yes Enter
wait_for 'RESULT=0'
[[ -f $global/called && $screen == *'┻━┻  Installed pi-hand 99.0.0'* ]]
echo 'Bun global: cancellation, changed launcher refusal, failed setup and verified success passed.'
# The same command, now without Node on PATH.
[[ $(env -i HOME="$work/home" MOCK="$work/mock.mjs" PATH="$bun_prefix/bin:$work/restricted" pi-hand --version) == 'pi-hand 99.0.0' ]]
echo 'Bun global: the updated launcher starts with only Bun.'
