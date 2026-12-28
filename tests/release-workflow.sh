#!/usr/bin/env bash
# Exercise the real embedded shell with synthetic archives and no network.
set -euo pipefail
cd -- "$(dirname -- "$0")/.."
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
export FIXTURE="$work" GITHUB_STEP_SUMMARY="$work/summary" GITHUB_OUTPUT="$work/outputs"
bun -e '
  const {jobs} = Bun.YAML.parse(await Bun.file(".github/workflows/release.yml").text());
  const upload = jobs.publish.steps.at(-1);
  if (upload.name !== "Upload package to npm" || !upload.if.includes("steps.preflight.outputs.upload")) throw Error("unguarded upload");
  for (const [name, step] of Object.entries({validate:jobs.validate.steps.at(-1),preflight:jobs.publish.steps.at(-2),upload})) {
    await Bun.write(process.env.FIXTURE + "/" + name, step.run);
  }'
cd "$work"
# Never let an extracted workflow step reach the real npm client.
cat > npm <<'MOCK'
#!/usr/bin/env bash
touch "$FIXTURE/npm-called"
exit 99
MOCK
chmod +x npm
export PATH="$work:$PATH"
mkdir package
export GITHUB_EVENT_NAME=push LATEST_TAG='' GITHUB_RUN_ATTEMPT=1 CHANNEL=latest
manifest() {
  printf '{"name":"@kriswill/pi-hand","version":"%s","license":"MIT","dependencies":{"smol-toml":"1.9.1"},"repository":{"url":"git+https://github.com/kriswill/pi-hand.git"}}' "$1" > package/package.json
  tar -czf pi-hand.tgz package/package.json
  export GITHUB_REF_NAME="v$1" APPROVED_TAG="v$1"
  : > "$GITHUB_OUTPUT"
  bash -eo pipefail validate >/dev/null
  grep -qx "channel=$2" "$GITHUB_OUTPUT"
  grep -q '^integrity=sha512-' "$GITHUB_OUTPUT"
}
manifest 1.2.3-rc.1 next
LATEST_TAG=v1.2.3-rc.1 manifest 1.2.3-rc.1 latest
manifest 1.2.3 latest
grep -q 'Tag validated' "$GITHUB_STEP_SUMMARY"
GITHUB_EVENT_NAME=workflow_dispatch manifest 1.2.3 latest
grep -q 'Validation only' "$GITHUB_STEP_SUMMARY"
grep -q 'npm integrity: <code>sha512-' "$GITHUB_STEP_SUMMARY"
if GITHUB_REF_NAME=v9.9.9 bash -eo pipefail validate >/dev/null; then exit 1; fi
DIGEST=$(sed -n 's/^digest=//p' "$GITHUB_OUTPUT")
export DIGEST
cat > curl <<'MOCK'
#!/usr/bin/env bash
echo "$HTTP_STATUS"
MOCK
cat > gh <<'MOCK'
#!/usr/bin/env bash
set -eu
[[ $3 == */runs/123/jobs\?filter=all* ]]
cat "$FIXTURE/prior"
MOCK
chmod +x curl gh
export HTTP_STATUS=404 GITHUB_REPOSITORY=owner/project GITHUB_RUN_ID=123
# Never invoke npm. Check the actual preflight output that gates the upload step.
preflight() {
  : > "$GITHUB_OUTPUT"
  bash preflight >/dev/null
}
preflight
grep -qx upload=true "$GITHUB_OUTPUT"
export GITHUB_RUN_ATTEMPT=2
if preflight 2>/dev/null; then exit 1; fi # no attempt history
for prior in skipped success failure cancelled; do
  printf '{"jobs":[{"run_attempt":1,"steps":[{"name":"Upload package to npm","conclusion":"%s"}]}]}' "$prior" > prior
  if [[ $prior == skipped ]]; then
    preflight
    grep -qx upload=true "$GITHUB_OUTPUT"
  elif preflight; then exit 1; fi
done
# The live job also appears in filter=all with a pending upload step.
echo '{"jobs":[{"run_attempt":1,"steps":[]},{"run_attempt":2,"steps":[{"name":"Upload package to npm","conclusion":null}]}]}' > prior
preflight
grep -qx upload=true "$GITHUB_OUTPUT"
HTTP_STATUS=200 preflight
[[ ! -s $GITHUB_OUTPUT ]]
if DIGEST=bad preflight 2>/dev/null; then exit 1; fi
if HTTP_STATUS=503 preflight; then exit 1; fi
[[ ! -e npm-called ]]
echo 'Release workflow: channel, tag, digest, upload and retry guards passed.'
