---
name: release-prepare
description: Prepare a reviewed pi-hand version bump, catalog image, changelog, examples and release PR in a dedicated worktree. Not for publishing.
---

Read `docs/PUBLISHING.md` and `../release/references/authorization.md`. Run `bun run release plan VERSION --json`. Check existing release PRs, npm version and remote tags. Reuse the existing branch rather than overwriting it. With scope to prepare, create a clean `release/VERSION` worktree at the reported main SHA. Use `bun install --frozen-lockfile --ignore-scripts` there.

Compare the previous shipped tag with that main SHA, not intermediate drafts. Write [bullets](templates/changelog.md) in a private file outside the worktree. Preview `bun run release prepare VERSION --file FILE`, then add `--apply` for the local edit. Inspect `git diff --check` and the five-file diff. Check the pinned image, license, notices, generated manifest and lifecycle policy. Run project checks. Sign the reviewed paths only. Request [independent review](templates/review-request.md); changes invalidate prior review.

Only when authorized to push and open a PR, use `bun run release pr VERSION --expect REVIEWED_FULL_SHA --file BODY --apply` with the reviewed [PR body](templates/pull-request.md). Verify PR head/base and use `../pr-integrate/SKILL.md` for integration. Do not tag a PR head.
