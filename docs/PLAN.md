# Implementation and evaluation plan

Each milestone is independently reviewable. Keep the smallest version that earns its complexity. Change the spec when measurements disprove an assumption. M0 and M1 are complete; the other milestones are proposals, not authorization to change other projects.

## M0 — Bootstrap (done)

- Private npm-compatible manifest, Bun lock, Pi-provided runtime peer, strict TypeScript. Explicit local installation and one-off invocation, no global settings.
- Opt-in `--hand`, structured minimal preamble, tools intersection and `/hand` status. No shell override.
- `bun run check` covers unit cases and real serialized Pi requests to a disposable local provider. Baseline tests check off/on, explicit constraints, one-shot loading, project instructions and appended text. This does not measure real model quality.

## M1 — Shell (done)

1. **M1a: establish the actual limit (done, [measurements](M1a.md)).** Extend the fixture with one deterministic model-requested Bash call in the temporary project. Capture a synthetic large log with distinct start/end sentinels and the next request's tool result. Compare the stock tool, baseline profile and final serialization, including nonzero status. Record version and observed limits. Write the pure, bounded head/tail formatter with tests. No real shell override yet.
2. **M1b: opt-in override ([results](M1b.md)).** Prove registration timing and schema isolation with `--hand` off and Bash unavailable. Reuse Pi's execution backend where feasible. Preserve command prefix, timeout, cancellation, exit status and errors. Add concise descriptions, display, full-output artifact handling and retention policy. Verify that another round of Pi truncation does not defeat the formatter. If public API gaps prevent parity, report them before considering patches.
3. **Acceptance:** no changed off-mode schema or tool set, no widening, valid short/long/multibyte/single-line results, complete recoverable overflow, truthful failure on disk errors, cancellation cleanup and no repeated execution. Verify the second serialized request, not only a unit-test string.

## M2 — Observability

- Counters and duration aggregation first; then optional model feedback. Test cold start, unknown usage, cached input, unpriced providers, a retry, compaction, queued prompts, cancellation, resume and final settle. Keep status messages short.
- Gate: reconcile totals with fixture usage and compare stable prefix and payload size for consecutive calls. No raw content in metrics; no duplicated final notifications.

## M3 — Context projection

- Read-only inventory and stable identity mapping; then append-only decisions, validation, preview, undo, resume/fork and manual edits. Reconcile with automatic compaction before allowing model-driven edits.
- Gate: assert unchanged original messages, branch isolation, instruction retention, paired calls/results, preservation of new arrivals and deterministic recovery from an invalid or rejected edit. Compare an unchanged request to baseline. Stop if the API cannot preserve these properties.

## M4 — Optional integrations

- Evaluate snapshots, steering and interruption behaviour on disposable worktrees. Check terminal state and user-visible progress on Linux and macOS. Keep native facilities unless a demonstrated gap warrants an extension.
- Consider standalone adapters for authorized memory recall and coordinator settlement only with the relevant owner's approval. Gate: no dependencies, extra state or notifications in standalone mode.

## Controlled comparison (repeat at each useful milestone)

| Variant | What it isolates |
| --- | --- |
| FreeHand reference | Behavioural reference, not an assumed winner |
| Stock Pi | Host baseline |
| Pi with only Bash, MCP off | Tool surface |
| pi-hand M0 | Preamble with the same shell |
| Add M1, then M2, then M3 separately | Shell output, resource feedback and projection |
| Combined profile | Interactions and regressions |

Use the same model/provider, reasoning effort, project revision, instructions, permissions and task where possible. Record differences and mark unmatched comparisons. Use fresh sessions and separate disposable worktrees. Distinguish cold/warm caches, randomize order and repeat runs. For provider-backed work agree on scope and spend first. Retain sanitized measurements, not private traces.

- Tasks: small change with tests, repository inventory, ambiguous design, debugging a failing build, independent review, long coordination and a resume/handover exercise.
- Measure correctness first (blind review, tests, rework), then intervention count, tool calls, startup and latency, context growth, cache/uncached input, output, recovery and lost decisions. Report measured quantities separately from estimates. Local fixture success is not an end-to-end model benchmark.
- Stop if a simpler configuration does as well. Before public release, revisit package scope, name availability, licensing, artifact audit, CI and distribution with Kris. No publish step is included here.
