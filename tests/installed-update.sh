#!/usr/bin/env bash
# Exercise the packed CLI with a disposable Node layout and no registry traffic.
set -euo pipefail
work=$(mktemp -d)
trap 'tmux -S "$work/socket" kill-server 2>/dev/null || :; rm -rf -- "$work"' EXIT
prefix="$work/test prefix"
modules="$prefix/lib/node_modules"
pkg="$modules/@kriswill/pi-hand"
mkdir -p "$prefix/bin" "$modules/npm/bin" "$pkg" "$work/home"
cp "$(node -p process.execPath)" "$prefix/bin/node"
tar -xzf dist/npm/pi-hand.tgz -C "$pkg" --strip-components=1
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
wait_for 'npm latest: 99.0.0 · Update available.'
[[ ! -e install ]]
tm send-keys '/quit' Enter
wait_for 'RESULT=0'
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
