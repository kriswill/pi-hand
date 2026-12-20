#!/usr/bin/env bash
# Print the qualifying run ID or nothing. API failures must never mean a cache miss.
set -euo pipefail
[[ $GITHUB_SHA =~ ^[0-9a-f]{40}$ ]]
api="repos/$GITHUB_REPOSITORY/actions"
runs=$(gh api --paginate "$api/workflows/ci.yml/runs?branch=main&head_sha=$GITHUB_SHA&per_page=100" |
  jq -r --arg repo "$GITHUB_REPOSITORY" --arg sha "$GITHUB_SHA" '
    .workflow_runs[] | select(.head_sha == $sha and .head_branch == "main"
      and .head_repository.full_name == $repo and .repository.full_name == $repo
      and (.event == "push" or .event == "workflow_dispatch")) | .id')
for run in $runs; do
  [[ $run =~ ^[0-9]+$ ]]
  # Include previous attempts: re-running all jobs must not erase a pass.
  # A skipped job (including a duplicate run) is not qualification evidence.
  passed=$(gh api --paginate "$api/runs/$run/jobs?filter=all&per_page=100" |
    jq -r --arg sha "$GITHUB_SHA" '.jobs[] | select(.head_sha == $sha and
      .name == "qualified" and .conclusion == "success") | .id')
  if [[ -n $passed ]]; then
    echo "$run"
    exit 0
  fi
done

# A status can only stop work. Never return a run or authorize an artifact from it.
receipt=$(gh api --paginate "repos/$GITHUB_REPOSITORY/commits/$GITHUB_SHA/statuses?per_page=100" |
  jq -r '.[] | select(.context == "pi-hand/main-qualified" and .state == "success") | .id')
if [[ -n $receipt ]]; then
  echo '::error::Already qualified, but no trusted run is available. Do not rebuild this SHA.' >&2
  exit 1
fi
