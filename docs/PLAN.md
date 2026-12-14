# Implementation and evaluation plan

Each milestone is independently reviewable. Keep the smallest version that earns its complexity. Change the spec when measurements disprove an assumption. M0 through M1c are complete. M1d is an experimental standalone client. M2 accounting and opt-in model feedback are complete. M3 manual projection and synthetic compaction tests are complete. Model-driven editing is gated. No milestone authorizes changes to other projects.

## M0 — Bootstrap (done)

- Private npm-compatible manifest, Bun lock, Pi-provided runtime peer, strict TypeScript. Explicit local installation and one-off invocation, no global settings.
- Opt-in `--hand`, structured minimal preamble, tools intersection and `/hand` status. No shell override.
- `bun run check` covers unit cases and real serialized Pi requests to a disposable local provider. Baseline tests check off/on, explicit constraints, one-shot loading, project instructions and appended text. This does not measure real model quality.

## M1a–M1b — Shell (done)

1. **M1a: establish the actual limit (done, [measurements](M1a.md)).** Extend the fixture with one deterministic model-requested Bash call in the temporary project. Capture a synthetic large log with distinct start/end sentinels and the next request's tool result. Compare the stock tool, baseline profile and final serialization, including nonzero status. Record version and observed limits. Write the pure, bounded head/tail formatter with tests. No real shell override yet.
2. **M1b: opt-in override ([results](M1b.md)).** Prove registration timing and schema isolation with `--hand` off and Bash unavailable. Reuse Pi's execution backend where feasible. Preserve command prefix, timeout, cancellation, exit status and errors. Add concise descriptions, display, full-output artifact handling and retention policy. Verify that another round of Pi truncation does not defeat the formatter. If public API gaps prevent parity, report them before considering patches.
3. **Acceptance:** no changed off-mode schema or tool set, no widening, valid short/long/multibyte/single-line results, complete recoverable overflow, truthful failure on disk errors, cancellation cleanup and no repeated execution. Verify the second serialized request, not only a unit-test string.

## M1c — FreeHand-style terminal UX (done, [results](M1c.md))

1. **Prove coexistence first.** Implement the [presentation modes](SPEC.md#1c-terminal-presentation) and `/hand` diagnostics. Check `pi.getCommands()` and `ctx.ui.getEditorComponent()` at startup. Test both extension load orders and a synthetic competing UI. Yield in `auto` without taking over the editor, header, footer or tool rows. Keep noninteractive runs unchanged.
2. **Prototype the display.** Start with Pi's tool renderers, widgets and footer. Try a connected progression from request to settled outcome, compact activity summaries, expandable details and a quiet input area. Change the editor or header only where needed. Document any limits on rendering native messages; prefer a partial timeline to patching Pi or replaying the transcript.
3. **Compare in a real terminal.** Use disposable projects and synthetic loopback turns. Compare stock Pi, M1b (`--hand --hand-ui off`), isolated pi-hand (`pi --no-extensions --no-mcp -e . --hand`) and pi-hand alongside pi-open-tui. Leave pi-open-tui installed. Exercise `auto`, `off` and `on`, narrow and wide layouts, resize, expansion, errors, cancellation, queued work, retry and reload. Record sanitized observations, not private terminal captures.
4. **Acceptance.** Verify that `--hand-ui on` without `--hand` leaves ordinary Pi unchanged and that noninteractive `--hand --hand-ui on` retains M1b behavior without mounting UI components. Confirm readable progress and a single truthful completion, no duplicate components after reload, working input and shortcuts, and no lost extension statuses. Compare prompt, tool schemas, calls, results and retained session messages across UI modes, accounting for volatile IDs, paths and timings. No presentation-only messages in requests or history. Run `bun run check` and obtain independent review before integration.

## M1d — Separate RPC terminal (experimental)

- Build from the [one-turn preview](RPC-PREVIEW.md) without replacing the extension path. Verify the [client](CLIENT.md) in isolated fullscreen terminals with loopback Pi. Test script folding, clicks, images, dialogs, steering, queueing, abort, session restore, disabled tools and shutdown.
- Keep the normal Pi TUI available. Do not claim complete parity: preserve explicit trust and require separate testing for live providers, full keyboard customization and additional terminal protocols.

## M2 — Observability (done, [accounting and feedback](M2.md))

- Keep accounting available with the M1c UI off. Offer details on demand rather than duplicating pi-open-tui’s footer or settled summary.
- Counters and duration aggregation first; then optional model feedback. Test cold start, unknown usage, cached input, unpriced providers, a retry, compaction, queued prompts, cancellation, resume and final settle. Keep status messages short.
- Gate: reconcile totals with fixture usage and compare stable prefix and payload size for consecutive calls. No raw content in metrics; no duplicated final notifications.

## M3 — Context projection

- **M3a–b: [manual controls](M3.md)** — source-ID inventory, confirmed summaries and whole-pair exclusions, undo, restore, reset, real request comparison, branch and checkpoint tests.
- **M3c: [automatic recovery tested](M3.md)** — Pi can summarize the latest user request on overflow. Keep model-initiated edits disabled pending a reliable rollover policy and explicit authorization.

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
| M1b with M1c off | Shell output and execution |
| M1c on vs off, then alongside pi-open-tui | Readability, interaction and coexistence |
| Add M2, then M3 separately | Resource feedback and projection |
| Combined profile | Interactions and regressions |

Use the same model/provider, reasoning effort, project revision, instructions, permissions and task where possible. Record differences and mark unmatched comparisons. Use fresh sessions and separate disposable worktrees. Distinguish cold/warm caches, randomize order and repeat runs. For provider-backed work agree on scope and spend first. Retain sanitized measurements, not private traces.

- Tasks: small change with tests, repository inventory, ambiguous design, debugging a failing build, independent review, long coordination and a resume/handover exercise.
- Measure correctness first (blind review, tests, rework), then intervention count, tool calls, startup and latency, context growth, cache/uncached input, output, recovery and lost decisions. Report measured quantities separately from estimates. Local fixture success is not an end-to-end model benchmark.
- Stop if a simpler configuration does as well. Before public release, revisit package scope, name availability, licensing, artifact audit, CI and distribution with Kris. No publish step is included here.
