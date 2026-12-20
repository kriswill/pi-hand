#!/usr/bin/env bash
# Offline fixtures. Never contact GitHub/npm or invoke a real publisher.
set -euo pipefail
cd -- "$(dirname -- "$0")/.."
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
export PATH="$work:$PATH" GITHUB_REPOSITORY=owner/project GITHUB_SHA=0123456789012345678901234567890123456789
export FIXTURE="$work"
cat > "$work/gh" <<'MOCK'
#!/usr/bin/env bash
set -eu
case "$3" in
  */workflows/ci.yml/runs\?branch=main\&head_sha=*) cat "$FIXTURE/runs" ;;
  */runs/42/jobs\?filter=all*) cat "$FIXTURE/jobs" ;;
  */statuses\?*) cat "$FIXTURE/statuses" ;;
  *) exit 99 ;;
esac
MOCK
chmod +x "$work/gh"
lookup() { bash scripts/qualified-run.sh; }
echo '[]' > "$work/statuses"
jq -n --arg sha "$GITHUB_SHA" --arg repo "$GITHUB_REPOSITORY" '
 {id:42,head_sha:$sha,head_branch:"main",event:"push",head_repository:{full_name:$repo},repository:{full_name:$repo}} as $ok |
 {workflow_runs:[($ok + {id:1,event:"pull_request"}),($ok + {id:2,head_sha:"other"}),
 ($ok + {id:3,head_branch:"topic"}),($ok + {id:4,head_repository:{full_name:"fork"}}),$ok]}' > "$work/runs"
echo '{"jobs":[]}' > "$work/jobs"
result=$(lookup)
[[ -z $result ]]
printf '{"jobs":[{"name":"linux","head_sha":"%s","conclusion":"success","id":123}]}' "$GITHUB_SHA" > "$work/jobs"
result=$(lookup)
[[ -z $result ]]
rm "$work/jobs"
if lookup 2>/dev/null; then exit 1; fi
for conclusion in failure skipped cancelled success; do
  printf '{"jobs":[{"name":"qualified","head_sha":"%s","conclusion":"%s","id":123}]}' "$GITHUB_SHA" "$conclusion" > "$work/jobs"
  result=$(lookup)
  if [[ $conclusion == success ]]; then [[ $result == 42 ]]; else [[ -z $result ]]; fi
done
echo '{"workflow_runs":[]}' > "$work/runs"
echo '[{"id":1,"context":"pi-hand/main-qualified","state":"success"}]' > "$work/statuses"
if lookup 2>/dev/null; then exit 1; fi
rm "$work/statuses"
if lookup 2>/dev/null; then exit 1; fi
echo '[]' > "$work/statuses"
rm "$work/runs"
if lookup 2>/dev/null; then exit 1; fi

cat > "$work/curl" <<'MOCK'
#!/usr/bin/env bash
set -eu
case "$6" in
  */pi-hand-1.2.3.tgz) [[ -f $FIXTURE/ready ]] || { touch "$FIXTURE/ready"; exit 22; }; cp "$FIXTURE/tarball" "$5" ;;
  */attestations/*) cp "$FIXTURE/attestation" "$5" ;;
  */@kriswill%2fpi-hand) cp "$FIXTURE/metadata" "$5" ;;
  *) exit 99 ;;
esac
MOCK
cat > "$work/sleep" <<'MOCK'
#!/usr/bin/env bash
set -eu
[[ ! -f $FIXTURE/slept ]]
touch "$FIXTURE/slept"
MOCK
chmod +x "$work/curl" "$work/sleep"
echo 'tested bytes' > "$work/tarball"
sri="sha512-$(node -e 'console.log(require("node:crypto").createHash("sha512").update("tested bytes\n").digest("base64"))')"
cat > "$work/metadata" <<JSON
{"dist-tags":{"latest":"1.2.3"},"versions":{"1.2.3":{"dist":{"integrity":"$sri","tarball":"https://registry.npmjs.org/@kriswill/pi-hand/-/pi-hand-1.2.3.tgz","attestations":{"url":"https://registry.npmjs.org/-/npm/v1/attestations/@kriswill%2fpi-hand@1.2.3","provenance":{"predicateType":"https://slsa.dev/provenance/v1"}}}}}}
JSON
echo '{"attestations":[{"predicateType":"https://slsa.dev/provenance/v1","bundle":{"dsseEnvelope":{"payload":"example"}}}]}' > "$work/attestation"
verify() { bash scripts/verify-npm.sh 1.2.3 latest "$1"; }
verify "$sri"
[[ -f $work/slept ]]
if verify sha512-other >/dev/null; then exit 1; fi
echo 'changed bytes' > "$work/tarball"
if verify "$sri" >/dev/null; then exit 1; fi
echo 'Release fixture: trusted run selection, missing evidence, delayed download and mismatches passed.'
