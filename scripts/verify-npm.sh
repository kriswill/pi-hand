#!/usr/bin/env bash
# Read-only: safe to repeat after a successful upload while npm propagates.
set -euo pipefail
version=${1:?expected version}
channel=${2:?expected channel}
integrity=${3:?expected sha512 integrity}
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+(-rc\.[0-9]+)?$ ]]
[[ $channel == latest || $channel == next ]]
[[ $integrity == sha512-* ]]
registry=https://registry.npmjs.org
package=@kriswill%2fpi-hand
tarball="$registry/@kriswill/pi-hand/-/pi-hand-$version.tgz"
attest="$registry/-/npm/v1/attestations/$package@$version"
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
cd "$work"
get() { curl -fsS --max-time 15 -o "$2" "$1"; }
check() {
  get "$registry/$package" metadata.json || return 1
  local actual
  actual=$(jq -r --arg v "$version" '.versions[$v].dist.integrity // empty' metadata.json) || return 1
  if [[ -n $actual && $actual != "$integrity" ]]; then
    echo '::error::Published integrity differs from the tested package.'; exit 1
  fi
  jq -e --arg v "$version" --arg tag "$channel" --arg hash "$integrity" \
    --arg tar "$tarball" --arg att "$attest" '
      .["dist-tags"][$tag] == $v and (.versions[$v].dist |
      .integrity == $hash and .tarball == $tar and .attestations.url == $att and
      .attestations.provenance.predicateType == "https://slsa.dev/provenance/v1")' metadata.json >/dev/null || return 1
  get "$attest" attestation.json || return 1
  jq -e 'any(.attestations[]; .predicateType == "https://slsa.dev/provenance/v1" and .bundle.dsseEnvelope.payload != null)' attestation.json >/dev/null || return 1
  get "$tarball" package.tgz || return 1
  actual=$(node -e 'console.log("sha512-" + require("node:crypto").createHash("sha512").update(require("node:fs").readFileSync("package.tgz")).digest("base64"))') || return 1
  if [[ $actual != "$integrity" ]]; then
    echo '::error::Downloaded npm tarball differs from the tested package.'; exit 1
  fi
}
# Bound total wall time, including slow HTTP attempts, not just sleep time.
deadline=$((SECONDS + 1200))
while ! check; do
  if [[ ${4:-} == --once ]]; then echo "Registry check incomplete. Reconcile or retry verification only." >&2; exit 1; fi
  if (( SECONDS >= deadline )); then
    echo "::error::npm $version not fully visible on $channel. Retry verification only; do not republish."
    exit 1
  fi
  echo "Waiting for npm $version ($channel): ${SECONDS}s elapsed"
  sleep 20
done
echo "Verified @kriswill/pi-hand@$version on $channel: $integrity"
