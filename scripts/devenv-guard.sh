#!/usr/bin/env bash
# Commits in a guarded worktree need its own devenv shell. Entering that shell
# runs "install" (scripts/devenv-guard.nix); Git runs "check" before a commit.
set -euo pipefail
name=pi-hand-devenv
# Git's settings are shared by all worktrees, so this entry does nothing without
# the marker file in a worktree's own Git folder, or if the index has no guard.
command='[ ! -e "$(git rev-parse --git-dir)/pi-hand-devenv" ] || ! git ls-files --error-unmatch scripts/devenv-guard.sh >/dev/null 2>&1 || { [ -s scripts/devenv-guard.sh ] && exec bash scripts/devenv-guard.sh check; echo "Not committed. scripts/devenv-guard.sh is missing or empty: git restore scripts/devenv-guard.sh"; echo "Then commit inside: devenv shell, or with: devenv shell -- git commit"; exit 1; } >&2'
say() { printf '%s\n' "$@" >&2; }

install() {
  local prefix marker hooks half ours found tries=0
  # A wrapper's GIT_DIR or GIT_COMMON_DIR would name another repository.
  unset CDPATH $(git rev-parse --local-env-vars)
  cd -P -- "$(dirname -- "$0")/.."
  # In a source archive, Git would answer for a repository around it.
  if ! prefix=$(git rev-parse --show-prefix 2>/dev/null) || [[ -n $prefix ]]; then
    say 'No commit guard: it needs a Git checkout of pi-hand.'
    return 1
  fi
  half=$(printf 'local\t%s' "hook.$name.command $command")
  ours=$(printf '%s\nlocal\t%s' "$half" "hook.$name.event pre-commit")
  found=$(git config --show-scope --get-regexp "^hook\.$name\.(command|event)$" 2>/dev/null) || true
  if [[ -n $found && $found != "$half" && $found != "$ours" ]]; then
    say "No commit guard: hook.$name already has other settings. Nothing changed:" "$found" \
      "To remove them: git config --remove-section hook.$name (with --global if the line starts with global). Then enter the shell again."
    return 1
  fi
  hooks=$(git -c "hook.$name.event=pre-commit" -c "hook.$name.command=true" hook list pre-commit 2>/dev/null) || true
  if ! grep -qx "$name" <<<"$hooks"; then
    say "No commit guard: $(git --version) does not run it. It needs Git 2.54 or later, and neither hook.$name.enabled nor hook.pre-commit.enabled may be false."
    return 1
  fi
  # Another first entry may hold the lock on the settings for a moment.
  until [[ $found == "$ours" ]] || { git config --local "hook.$name.command" "$command" && git config --local "hook.$name.event" pre-commit; } 2>/dev/null; do
    ((++tries < 5)) || { say "No commit guard: cannot write $(git rev-parse --git-common-dir)/config. Is an old config.lock beside it?"; return 1; }
    sleep 0.1
  done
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
