#!/usr/bin/env bash
# Commits in a guarded worktree need its own devenv shell. Entering that shell
# runs "install" (scripts/devenv-guard.nix); Git runs "check" before a commit.
set -euo pipefail
name=pi-hand-devenv
# Git's settings are shared by all worktrees, so this entry does nothing without
# the marker file in a worktree's own Git folder, or on a branch without a guard.
command='[ ! -e "$(git rev-parse --git-dir)/pi-hand-devenv" ] || [ ! -e scripts/devenv-guard.sh ] || bash scripts/devenv-guard.sh check'
say() { printf '%s\n' "$@" >&2; }

install() {
  local prefix marker hooks
  unset CDPATH
  cd -P -- "$(dirname -- "$0")/.."
  # In a source archive, Git would answer for a repository around it.
  if ! prefix=$(git rev-parse --show-prefix 2>/dev/null) || [[ -n $prefix ]]; then
    say 'No commit guard: it needs a Git checkout of pi-hand.'
    return 1
  fi
  hooks=$(git -c "hook.$name.event=pre-commit" -c "hook.$name.command=true" hook list pre-commit 2>/dev/null) || true
  if ! grep -qx "$name" <<<"$hooks"; then
    say "No commit guard: $(git --version) does not run it. It needs Git 2.54 or later, and hook.$name.enabled must not be false."
    return 1
  fi
  if [[ $(git config --local --get-all "hook.$name.command") != "$command" ]]; then
    git config --local --replace-all "hook.$name.command" "$command"
  fi
  if [[ $(git config --local --get-all "hook.$name.event") != pre-commit ]]; then
    git config --local --replace-all "hook.$name.event" pre-commit
  fi
  marker=$(git rev-parse --git-dir)/$name
  if [[ ! -e $marker ]]; then
    : >"$marker"
    say 'Commits in this worktree now need its devenv shell.'
  fi
}

check() {
  if [[ -z ${PI_HAND_DEVENV:-} || ! ${DEVENV_ROOT:-} -ef . ]]; then
    say "Not committed. Commits here need the devenv shell of $PWD" \
      "${DEVENV_ROOT:+This shell belongs to $DEVENV_ROOT}" \
      'Enter it:           devenv shell' \
      'Or for one commit:  devenv shell -- git commit'
    return 1
  fi
  exec bun --no-env-file scripts/pre-commit.ts
}

case ${1:-} in
  install | check) "$1" ;;
  *) say 'Usage: devenv-guard.sh install|check'; exit 2 ;;
esac
