#!/usr/bin/env bash
# Package the reviewed commit, not ignored files in a developer's checkout.
set -euo pipefail
unset CDPATH
cd -P -- "$(dirname -- "$0")/.."
git diff --quiet HEAD -- || { echo 'Commit or remove tracked changes before packaging.' >&2; exit 1; }
if [[ ${1:-} == --release-tag ]]; then
  tag="v$(bun --print 'require("./package.json").version')"
  git verify-tag "$tag"
  [[ $(git rev-parse "refs/tags/$tag^{commit}") == "$(git rev-parse HEAD)" ]]
else
  git verify-commit HEAD
fi
git ls-files -- LICENSE.md README.md THIRD_PARTY_NOTICES.md package.json bun.lock pi-hand 'docs/*.md' 'src/*.ts' 'tui/*.ts' tests/fixture.ts tests/node-loopback.ts tests/assets/checks.png tests/assets/footer.png | cmp - scripts/runtime.files
version=$(bun --print 'require("./package.json").version')
base="pi-hand-$version"
mkdir -p dist
out=$(mktemp -d "$PWD/dist/.build.XXXXXXXX")
trap 'rm -rf -- "$out"' EXIT
git archive --format=tar --prefix="$base/" HEAD -- LICENSE.md README.md THIRD_PARTY_NOTICES.md AGENTS.md bin/pi-hand.mjs scripts/pack-npm.mjs scripts/setup-dev.ts scripts/dev-launcher.ts scripts/dev-profile.ts scripts/dev-windows.ts scripts/bun-bin/pi scripts/check-npm.sh scripts/check-lifecycle.mjs scripts/check-upstream.sh scripts/ci.sh scripts/qualified-run.sh scripts/verify-npm.sh install.sh pi-hand package.json bun.lock tsconfig.json oxlint.config.ts lint-baseline.txt scripts/lint.ts \
  'docs/*.md' 'src/*.ts' 'tui/*.ts' 'tests/*.ts' tests/release-ci.sh tests/lint.sh tests/installed-update.sh tests/installed-login.sh tests/dev-bun.sh tests/assets/checks.png tests/assets/footer.png scripts/package.sh scripts/check-release.sh scripts/runtime.files install.ps1 install.mjs pi-hand.ps1 scripts/windows.sh scripts/check-windows.sh windows/locate.mjs windows/start.mjs | gzip -n >"$out/$base.tgz"
tar -tzf "$out/$base.tgz" | awk -v prefix="$base/" 'index($0,prefix)!=1 || /\/\.|\.jsonl|node_modules|\.env/ {bad=1} END {exit bad}'
mv -- "$out/$base.tgz" dist/
cd dist
sha256sum "$base.tgz" >"$base.tgz.sha256"
cat "$base.tgz.sha256"
