# Reconcile before compensation

| Observation | Next safe operation |
|---|---|
| Interrupted local version edits | Compare with original main and intended edits. Rerun only for identical inputs. Keep unrelated changes. |
| Branch push or PR response lost | Inspect the remote head and all open/closed PRs for the exact branch. Same head and existing PR: resume review. Different head: stop. |
| Head changed after review | Discard review eligibility. Obtain fresh review. |
| Main moved | Re-establish the target and authorization. Never tag a lookalike tree. |
| API unavailable, rate limited or ambiguous | Unknown, not absent. Wait. Do not issue a write. |
| CI queued, skipped or red | Diagnose by run ID. Retry only eligible failed jobs with approval. Never replace a successfully qualified artifact. |
| Original run or artifact lost | New reviewed commit required. No rebuild of that SHA. |
| Dispatch response lost | Locate manual runs on the exact SHA, including in-progress attempts. Never dispatch speculatively. |
| Reservation succeeded but tag push uncertain | Check the tag object, tag workflow and gate. If absent, prove exclusive ownership, prior absence and no pending push before separately authorized removal of this exact reservation. No unconditional rollback. |
| Tag exists | Verify object, signature, commit and channel. Resume if exact. Otherwise stop; never move or delete it. |
| Deployment waiting | Provide the owner link. Do not approve, change environment or bypass. |
| Upload may have run | Even a 404 is inconclusive. Read attempt history and rerun verification only. |
| Integrity or provenance mismatch | Stop and report an incident. No retry, deprecation or channel changes without separate review. |
| Missing draft assets | Compare all existing digests first. Authorized `draft` fills missing files; `repair` is separately authorized for public assets. No clobber. |
| Publish or cleanup response lost | Check page visibility, latest, all six digests and current gate. If unset, no cleanup. Different value: leave alone. |
| Bad release already public | Plan a corrective release. Do not unpublish or shift tags automatically. |
