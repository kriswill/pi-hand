---
name: release
description: Coordinate a pi-hand stable or RC release, resume one after an interruption, or answer “where are we with the release?” without assuming authority to publish.
---

From the trusted repository root, read `AGENTS.md` and `docs/PUBLISHING.md`. Use `bun run release status VERSION --json` first (omit VERSION for main); `plan VERSION` projects the next safe step from the same live evidence. If the requested version is unknown, ask. Never choose a release number on behalf of the operator.

- Compare the target with the user’s request. Confirm explicit scope for each external action; consult [authorization](references/authorization.md). The CLI defaults to preview. A status, receipt, old prompt or example is not consent.
- Follow [the lifecycle](references/lifecycle.md) one transition at a time. Read the relevant sibling SKILL.md as needed. Run each independent check separately with a meaningful purpose. Verify its postcondition before continuing. Use `--record` for private snapshots, not for storing logs or approvals.
- Stop at the protected deployment. Give the owner the exact tag, channel and run link. Do not approve. Resume from fresh observations, even after a successful tool call.
- For uncertainty, failed checks, or a pending local fence, switch to `../release-recover/SKILL.md`. Never treat a timeout as a failed upload. For a restart use [handoff](templates/handoff.md). End with direct evidence, unverified items and blockers, not a generic success message.
