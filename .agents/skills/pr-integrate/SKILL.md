---
name: pr-integrate
description: Review, push and integrate a pi-hand PR when explicitly requested; pin the reviewed commit, check blockers and verify the merge.
---

Check `AGENTS.md`, status and base. Confirm the exact signed commits, changed files, local checks and independent review. Never push unrequested branches. For a version PR use `release-prepare`. Inspect existing PRs before creating one. Re-review changes after any finding.

If explicitly asked to merge on green, wait for checks on the exact head, inspect required checks, requested changes and unresolved review threads, and confirm base and mergeability. No bypass or admin merge. Use `gh pr merge NUMBER --merge --match-head-commit FULL_SHA` only if authorized and clear. Verify merged head, merge commit and remote main. A merged PR is not a qualified release. Report links and gaps.
