---
name: release-notes
description: Draft concise user-facing release notes for pi-hand, stage the six qualified downloads and audit a GitHub Release. Writing notes alone does not authorize publication.
---

Generate a starting point with `bun run release notes VERSION --previous PREVIOUS`. Check shipped differences and linked PRs. Use the bare version title and [notes layout](templates/github-release.md). Keep reviewed notes outside the tree. Omit empty headings, unshipped fixes, internal trials and invented improvements.

Run `bun run release assets VERSION --record` to compare six expected files against any page. This stages in disposable storage only. Confirm registry verification and inspect digests. Preview `bun run release draft VERSION --expect MERGE_SHA --file NOTES`; only with permission add `--apply`. Inspect the actual draft, title, visibility and six digests. Use `publish-page` with the same parameters only after authorization for a public release. Never replace existing assets. For partial releases see `../release-recover/SKILL.md`.

Verify `bun run release audit VERSION --record` and latest status. With separate cleanup scope run `bun run release cleanup VERSION --expect MERGE_SHA --apply` under exclusive operator control. Re-read status. Report [completion](templates/announcement.md) only for observed outcomes.
