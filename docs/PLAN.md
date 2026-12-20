# Implementation and evaluation plan

Each milestone is independently reviewable. Keep the smallest version that earns its complexity. Change the spec when measurements disprove an assumption. M0 through M1c are complete. M1d is an experimental standalone client. M2 accounting and opt-in model feedback are complete. M3 manual projection and synthetic compaction tests are complete. M3d is implemented with automatic edits, optional confirmation and opt-in single-use exclusions. M3e local diagnostics and strategy delivery are implemented; behavioral trials remain planned. No milestone authorizes changes to other projects.

## Public product priorities

The [GitHub repository](https://github.com/kriswill/pi-hand) and [npm package](https://www.npmjs.com/package/@kriswill/pi-hand) are public. The [Pi catalog](https://pi.dev/packages/@kriswill/pi-hand) lists the extension from npm. The root manifest stays private to prevent accidental publication. The milestone sections below preserve implementation history, not a list of required setup steps.

1. **First run (0.1.2).** From PowerShell with Node, npm and Git Bash but no global Pi or existing profile, install only pi-hand. Launch `pi-hand.cmd`, discover `/login`, choose Anthropic, use Pi’s own prompt, choose `/model` and verify `/status` without a model request. Check cancellation, no models, configured restart and the account-free demo. The packaged Linux tests and a clean Windows 11 desktop walkthrough used synthetic data. Browser OAuth was intercepted before sign-in; live provider acceptance was not tested.
2. **Catalog compatibility.** Keep stock Pi 1.10.0 pinned for release checks. Run the [separate packed extension smoke test](DEVELOPMENT.md#rolling-pi-compatibility) on stable Pi weekly and on demand. Check npm `next` when available, without making it a release gate. Never change pins automatically.
3. **Deferred:** comparative agent and model analysis. Existing scripted measurements are not behavioral rankings. Live trials require new scope and budget approval.
4. **Contributor guidance.** Keep the public install routes, experimental features and [release approvals](PUBLISHING.md) distinct. A reviewed change does not authorize deployment.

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
- **M3c: [automatic recovery tested](M3.md)** — Pi can summarize the latest user request on overflow. M3d adds a guarded path and explicit authorization.

### M3d — Model-directed working context (automatic by default; confirmation and protected rollover opt-in)

Follow the [M3d specification](SPEC.md#3d-model-directed-working-context). Review each step separately. A passing inventory test does not authorize writes.

1. **Prove rollover safety for the `--hand-pictx` experiment.** Reproduce M3c on edited and control forks. Test Pi’s documented compaction and pre-call hooks with short requests, requests larger than the retention budget but still within the usable window, multiple unresolved messages, steering, queued follow-ups and attachments. Compare complete user-role content and ordering on the actual retry and next ordinary request, not just markers. Separately test protected content too large for the whole usable window: require a visible stop for operator intervention, not a summary-only retry. Check governing instructions, summary boundaries and exactly-once execution. If preservation cannot be guaranteed, document the gap and stop the protected rollover. Default request edits leave native compaction unchanged.
2. **Prototype read-only discovery.** Evaluate `pictx` using the existing Bash path. Verify bounded metadata, stable identity after resume, branch isolation and no changes to tool schemas or requests when disabled. Reject access when Bash is disabled or the session cannot be identified. Measure request overhead and common-prefix changes against M2b and manual M3.
3. **Test confirmed proposals.** Independently of the protected rollover experiment, preview a single eligible change in native Pi and the standalone client. Recheck the branch, target and approval at commit time. Verify that the proposing tool’s matching result alone does not expire a proposal, but an intervening message requires a new preview and authorization. Test denial, missing UI, stale previews, malformed input, duplicate requests, cancellation, concurrent tools, compaction and branch switches. Prove no unauthorized entry was appended. Compare the next serialized request, original session messages and operator-visible history; exercise restore, undo and reset without re-execution.
4. **Evaluate limited delegation last.** Require separate operator opt-in and independent review of the authorization boundary. Test scope and count exhaustion, revocation, expiry, forged approvals in tool output, protected targets, manual overrides and non-inheritance across forks or restarts. Verify that provider rejection or invalid projection produces a visible, deterministic recovery path without a pi-hand resend.

**Acceptance:** Use disposable sessions and loopback fixtures on host and pinned Pi. Require unchanged requests for no-op projections, intact call/result groups, no lost arrivals and no second transcript. Report measured savings and limitations. Keep delegation disabled if any gate fails; live comparisons require separate approval.

### M3e — Context-management strategy and evaluation

**Starting evidence.** In one matched `gpt-6.3-astra` low-effort debugging trial, M2b and M3d produced the same passing fix in five calls each (4,829 vs 4,877 fresh input tokens). M3d did not invoke `pictx` spontaneously. In a separate prompted follow-up it listed, proposed exclusion and inspected the target after denial. This establishes discoverability with prompting, not savings from edits or performance under pressure.

**Minimum local gate (implemented).** `bun run eval:m3e` is part of `bun run check`. Reuse M3c–d’s existing rollover, recovery and authorization tests. Add only a short control, matched selective search and a noisy handover on shared ancestry. Cross feedback off/on with four `--hand-pictx` arms: proposals disabled, enabled but unused, denied and approved. Fail on wrong evidence, stale targeting, replay, failed undo or a changed call budget. See [protocol, results and limits](M3e.md).

**[Discovery comparison](M3e.md#discovery-versus-proposal-overhead) implemented.** `bun run eval:efficiency` measures ranked and description-filtered discovery against newest-first pagination, keeping the same two individually confirmed targets. Compare against a separate opt-in grouped arm with one complete preview and one atomic decision. Require real client resize and cancellation tests, grant isolation, whole-group undo, fork isolation and recovery with batch mode off.

**[Strategy delivery](M3e.md#review-guidance) implemented; live outcomes pending.** Local gate: matched ten-request ramps per CLI (pressure thresholds plus 4,096, 17,271 and 36,864-byte logs), at most two reminders and at most 96 extra JSON bytes per request. Test eligibility, hysteresis and rollover separately. No behavioral claim based on scripted calls.

1. **Define the comparison.** Use the [M3e strategies](SPEC.md#3e-context-management-strategy-and-evaluation) and the [controlled comparison](#controlled-comparison-repeat-at-each-useful-milestone) below. Match tasks, model, reasoning effort, tools and permissions across pi-hand variants. Keep M2b alone as a cost control. Report unmatched FreeHand differences separately. Set thresholds, reminder limits, success criteria, repetitions and stop budgets before testing.
2. **Prove delivery locally (implemented).** Use disposable loopback sessions to inspect actual requests below, at and above thresholds, after pressure drops and after rollover. Check unknown usage, no eligible pairs, disabled features and explicit prompts. Verify stable prefixes within each strategy, bounded suffixes, no persisted reminders and no expansion of M3d authority.
3. **Evaluate outcomes.** Include a short negative control, a long noisy build/debug task with obsolete output, and a resume or handover requiring earlier decisions. Test both approved edits and denials, including later recall and undo. Run explicit discovery probes separately from the scored tasks. Obtain fresh approval for provider scope and spend before any new live runs. Randomize order, repeat in fresh sessions and retain only sanitized measurements.
4. **External reference.** Use [FreeHand’s Harbor instructions](https://github.com/microsoft/FreeHand/blob/main/docs/benchmarks.md) and [ablation study](https://arxiv.org/abs/2612.02442) as methodology, not local scores. The combined ablation cannot isolate feedback from editing. Start with matched short automation and longer terminal or document tasks; consider a local Harbor adapter only after confirming task access, isolation, grading and budget. Keep external datasets, desktop tasks and provider spend out of CI.
5. **Decide.** Score independent tests and retained instructions first. Compare whole-task fresh and cached input, output, cache disruption, cost where known, time, calls, compactions, interventions, reversals and rework. Include guidance, helper calls, receipts and retries. Report bytes omitted separately from net token savings. Record whether broader delegation warrants a separate proposal; do not enable it here.

**Acceptance:** Document matched results, variation, failures and limitations. Stop on unauthorized edits, lost instructions or repeated execution. Recommend a change only for repeatable net benefit without worse correctness or recovery; keep `passive` as the `--hand-pictx` experiment’s baseline if results tie or are inconclusive. This comparison does not set the normal interactive policy.

### M3f — Context decision support

1. **Discovery clarity.** Return filtered counts separately from page numbers, state the description-only boundary and reproduce two small same-description results across a real user-turn boundary. Recheck the cost of repeated headers.
2. **Read-only impact estimates.** Reuse the active projector for gross and currently visible pair sizes and surrounding positions. Test identical content, summary, exclusion, restoration, manual/batch locks, reset, stale and sibling targets. Measure serialized overhead. See [M3 controls](M3.md#decision-support).
3. **Bounded evidence recall.** With separate design and implementation review, require separate confirmation per excerpt by default; permit preauthorization only via `--hand-recall` under trusted `--hand-pictx` per [M3f](SPEC.md#3f-context-decision-support). Test consent, limits, same-leaf retries, changed copies, eligibility, session/model changes, wire delivery and no duplicate persistence. No broader edits, automatic probes, external recall or cache recommendations. See [matched recall evaluation](M3.md#selective-recall-versus-full-restoration).

4. **On-demand recommendations.** Validate ranking and age by entry identity, existing impact estimates, locked and ineligible states, permission and recall-budget changes. Measure serialized overhead without modifying the automatic guidance policy. See [M3f.4](M3.md#on-demand-review).

## M3e.5–6 — Sustained and comparative exercises

[Scripted maintenance and matched controls](RELEASE.md#scripted-maintenance-and-comparison) implemented. Live comparisons, including the FreeHand reference, still require a separately approved experiment. No live cost or quality claims from replay.

## M4 — Optional integrations

- M4a–b: opt-in local one-file recovery and a current-project session picker implemented for the standalone Linux client. See [scope](CLIENT.md#project-sessions-and-file-recovery). Worktree-wide automation and session trees are not included.
- [Local release qualification](RELEASE.md): signed-source packaging, isolated install, loopback and terminal checks. No global registration, publication or automatic integration into main.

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
- Stop if a simpler configuration does as well. Before public release, revisit package scope, name availability, MIT notice coverage, artifact audit, CI and distribution with Kris. See [release gates](PUBLISHING.md); publication remains separately authorized.
