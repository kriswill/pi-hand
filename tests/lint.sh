#!/usr/bin/env bash
# Run the real preset without changing the checkout's diagnostics or baseline.
set -euo pipefail
cd -P -- "$(dirname -- "$0")/.."
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
cp oxlint.config.ts tsconfig.json "$work/"
ln -s "$PWD/node_modules" "$work/node_modules"
cp scripts/lint.ts "$work/"
cd "$work"
mkdir src tui tests scripts bin windows dev
echo 'export {};' >start.ts
for dir in tui tests scripts bin windows dev; do echo 'export {};' > "$dir/empty.ts"; done
probe() {
  echo 'export function example() {'
  for ((i=0;i<$1;i++)); do echo '  Math.random();'; done
  echo '}'
}
reject() {
  if bun run ./lint.ts "$@" >result 2>&1; then cat result; exit 1; fi
}
probe 60 >src/sample.ts
echo 'src/sample.ts: The function `example` has too many lines (63). Maximum allowed is 60. [Error/eslint(max-lines-per-function)]' >lint-baseline.txt
reject
grep -q 'stale lint entries' result
bun run ./lint.ts --prune
grep -q 'too many lines (62)' lint-baseline.txt
bun run ./lint.ts
cp lint-baseline.txt before
probe 61 >src/sample.ts
reject --prune
grep -q 'too many lines (63)' result
cmp before lint-baseline.txt
# Editing the proposed baseline can fool the local gate but not the PR comparison.
sed 's/(62)/(63)/' before >lint-baseline.txt
bun run ./lint.ts
reject --against before
grep -q 'too many lines (63)' result
probe 60 >src/sample.ts
bun run ./lint.ts --prune
bun run ./lint.ts --against before
echo 'export function bad() { Promise.resolve(1); }' >src/sample.ts
reject --prune
grep -q 'no-floating-promises' result
cmp before lint-baseline.txt
echo 'export {};' >src/sample.ts
bun run ./lint.ts --prune
[[ ! -s lint-baseline.txt ]]
bun run ./lint.ts
# The shared preset exempts test files. Our test doubles must stay type-safe.
cat >tests/unsafe.test.ts <<'TS'
export function fixture(input: any, optional?: string) {
  const parsed = JSON.parse(input);
  return optional!.includes(parsed.name);
}
TS
reject
grep -q 'no-explicit-any' result
grep -q 'no-non-null-assertion' result
grep -q 'no-unsafe-assignment' result
grep -q 'no-unsafe-member-access' result
grep -q 'no-unsafe-argument' result
