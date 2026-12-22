---
name: release-publish
description: Validate signed tag eligibility, monitor protected npm deployment and verify published pi-hand registry bytes and provenance. Never approve on behalf of an owner.
---

Read `docs/PUBLISHING.md` and `../release/references/authorization.md`. Use `status`, `inspect` and `release-qualify` first. Hold if main moved, the gate is occupied, the channel differs from intent or an upload may already have happened. Check trusted checkout, signed identity and fetched main.

After explicit tag and publication authorization only: preview `bun run release tag VERSION --expect MERGE_SHA --channel CHANNEL`, then add `--apply`. Confirm the tag object and deployment in fresh status. Compare the tag run’s qualification and artifact digest to the manual run. Present [approval](templates/approval.md) and stop. Only the owner approves via GitHub. Do not move tags or use direct npm uploads.

Resume by observing, not repeating. Distinguish upload from `verify`. Use `bun run release verify VERSION --record` and check the channel, bytes, provenance subject/source/ref/workflow. Verify is read-only; allow propagation. Stop on mismatches. Continue to `release-notes` only when authorized. Leave any uncertain gate to `release-recover`.
