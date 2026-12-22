---
name: release-recover
description: Resume a stalled or interrupted pi-hand release, reconcile conflicting evidence, recover partial uploads and identify safe compensating actions.
---

Run `bun run release recover VERSION --json`. Compare live GitHub, npm and Git evidence with local `pending.json` and `events.jsonl` if present. No receipt grants authority. Consult the [compensation matrix](references/compensation-matrix.md) before retrying. Report the exact attempted action, confirmed effects, ambiguity and next safe check. Prefer waiting over repeating.

A pending file is a local exclusion fence. Only after ruling out a live local writer, verifying the exact remote result and getting operator agreement, archive that one file outside the checkout. Re-read status before any new write. Never delete another release’s state, move a tag, clobber an asset, republish after a possible upload, or change the channel as an automatic recovery.
