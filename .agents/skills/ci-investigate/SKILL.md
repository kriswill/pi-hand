---
name: ci-investigate
description: Investigate delayed or failing pi-hand GitHub Actions jobs, runner queues and release verification without replaying external writes.
---

Use `bun run release diagnose --run ID` first. Identify failed steps, queued runners, skipped jobs and attempt. Confirm ref, event and SHA before taking action. Prefer structured job data to raw logs; never echo whole logs, terminal control sequences, private configuration or credentials. Use narrowly filtered, sanitized evidence if needed. Do not infer failure from a watcher timeout. For a publication job inspect whether upload was reached in any attempt before recommending a retry. Retry or cancel only if explicitly requested. Keep the current CI platform policy intact.

`diagnose` reports current jobs only. For upload history, query `gh api --paginate "repos/kriswill/pi-hand/actions/runs/ID/jobs?filter=all&per_page=100"` with the numeric run ID. Select `run_attempt` and the `Upload package to npm` step status and conclusion from each publication job. Missing, cancelled or ambiguous evidence is not permission to publish.
