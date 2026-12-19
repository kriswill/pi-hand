#!/usr/bin/env bash
# Test a local trusted archive, never an arbitrary downloaded tarball.
set -euo pipefail
unset CDPATH
cd -P -- "$(dirname -- "$0")/.."
repo=$PWD
version=$(bun --print 'require("./package.json").version')
base="pi-hand-$version"
# Pi and pi-hand report resolved paths; macOS temporary directories are symlinked.
work=$(cd "$(mktemp -d)" && pwd -P)
trap 'rm -rf -- "$work"' EXIT
(cd dist; sha256sum -c "$base.tgz.sha256")
tar -xzf "dist/$base.tgz" -C "$work"
cd "$work/$base"
[[ ! -e node_modules && ! -e .pi && ! -e .git ]]
bun install --frozen-lockfile --ignore-scripts
bun run check
bun run tui
bun run eval:efficiency
bun run eval:horizon
bun run eval:recall
bun run eval:compare
# Kernel and logical path resolution disagree for link/.. . Only the new
# directory at the physical destination may be modified.
mkdir -p "$work/physical/child" "$work/app dir"
ln -s "$work/physical/child" "$work/link"
printf 'untouched' > "$work/app dir/pi-hand"
app="$work/physical/app dir"
./install.sh "$work/link/../app dir"
[[ $(cat "$work/app dir/pi-hand") == untouched && ! -x "$work/app dir/pi-hand" && ! -d "$work/app dir/node_modules" ]]
[[ $("$work/link/../app dir/pi-hand" --version) == "pi-hand $version" ]]
if ./install.sh "$app"; then echo 'Unexpected overwrite' >&2; exit 1; fi
for f in LICENSE.md THIRD_PARTY_NOTICES.md; do
  cmp "$repo/$f" "$PWD/$f"
  cmp "$repo/$f" "$app/$f"
done
[[ ! -e "$app/.pi" && ! -e "$app/.git" ]]
ln -s "$app/pi-hand" "$work/launcher"
[[ $(cd "$work" && ./launcher --version) == "pi-hand $version" ]]
TEST_LAUNCHER="$app/pi-hand" bun run product
TEST_LAUNCHER="$app/pi-hand" bun run client
printf 'Verified %s (source archive, installation, demo and project session)\n' "$base"
