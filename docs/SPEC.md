# pi-hand specification

Early-adopter release: 0.7.1. The standalone terminal remains experimental. Reference points: FreeHand 0.1.5 and Pi 1.12.0. This is an independent extension, not a source port or a promise of parity.

## Product boundaries

- **Shipped:** `pi-hand` runs the standalone terminal with the packaged Pi runtime. `pi-hand --demo` uses a disposable profile and loopback provider. The Pi catalog installs the extension for Pi’s own interface; `pi --hand` activates the profile. The two installation paths are alternatives.
- **Authority:** trusted native interactive Pi and standalone sessions with the default prompt permit automatic reversible edits, one-call image reanalysis and separately confirmed Bash excerpt recall. `--hand-confirm-edits` requires edit approval. `--hand-read-only` disables both. Local file checkpoints require explicit options. The demo’s one synthetic cleanup approval grants no authority in real sessions.
- **First run (0.1.2):** when the standalone client has no model, show `/login` and `/model`. Discover methods from the local Pi CLI registry, filter by name, ID, model or method, and mark stored methods without probing accounts. Sign-in hands an idle empty session to Pi’s own provider command. Never send login arguments to the model or record them in chat history. Pi owns credential input and storage. Model selection and `/status` inspect configuration, not provider acceptance.
- **Compatibility:** the catalog extension runs inside the user’s Pi. Rolling host smoke tests do not replace the pinned standalone qualification or imply desktop coverage.

## Question

Can a minimal Pi profile preserve the quality and autonomy of a long FreeHand session while using Pi's existing providers, lifecycle, session tree and terminal integration? Test the simple profile before adding machinery. One long FreeHand observation had 192 calls, roughly 96% cached input and **zero** transcript edits. That is motivation for a controlled comparison, not evidence that editing or any other individual feature caused good outcomes.

## Design rules

- **Terminal coordination:** Only the active refresh may replace history or commands. After a session change, require both matching replies before accepting prompts. Background status reads never open the input gate. Route commands before recording history, and keep run outcomes independent of receipt wording. Reload and sign-in wait for queued work; provider filters are not unsent prompts. Only the client in `tui/` manages waiting prompts: the extension in `src/` takes, holds, orders, delays and sends none, and keeps no record of them. It may know whether any wait in the client, and use that only to refuse pi-hand's own context edits.

- Keep Pi responsible for the provider, transport, streaming, authentication, permissions, steering, follow-ups, persistence and retries. Pi owns the terminal and native OSC 7501 in extension mode; the optional RPC client uses Pi’s terminal library instead. Use documented extension APIs first. No global monkey patches or downstream fork.
- Keep the model-facing interface small. Prefer ordinary local tools, project instructions, skills and `--help` over a permanent registry of action schemas. Do not prescribe a planner, delegation system or coding workflow.
- Off means ordinary Pi. Turning the profile on must never enable a disabled capability. Keep project trust, operator instructions and host boundaries intact. Bash-only is a presentation choice, not isolation.
- Separate the person's display, the request sent to the model and the durable session. Verify each where relevant. Never modify Pi session files directly.
- Prefer one convention over a settings matrix. Make experimental features independently testable. No required coordinator, memory store, background service or extra database.

## Baseline (implemented)

Pi discovers `src/index.ts` via the package manifest. At `session_start`, `--hand` intersects the active tools with `bash`. At `before_agent_start` it repeats the intersection for the structured prompt and sets `customPrompt` only if there is no explicit custom or forced prompt. This trims Pi's default preamble and built-in guidance without dropping its other structured context. With Bash unavailable, expose no tools. Use a stable prefix; never put counters or time there. `/hand` reports the mode, tools and `ctx.getContextUsage()`; unknown is not zero. No changes to automatic compaction.

## Capabilities

### 1. Shell result and human display (implemented; see [M1b](M1b.md))

Keep a single `bash` declaration. Require a concise, plain-language description of the action in the person's language, a command, and support a bounded timeout with clearly documented units. The human sees the description, can inspect details and sees completion status. Preserve normal Pi cwd, environment policy, command prefixes, interruption and timeout handling. Don't override user-entered `!` commands as a side effect.

The model should see combined command output, exit status or termination reason, elapsed time, and both ends of long results. Target a 40,000-character text budget **including** the omission marker; adjust against the actual Pi serialization limit. Preserve Unicode boundaries. Stream large outputs with bounded memory. Retain complete overflow output in a private local artifact, report its path or a truthful write error, and document ownership, cleanup and retention. Do not copy logs into telemetry. A `tool_result` hook alone cannot recover a prefix Pi has already discarded. Inspect `createBashTool`, `BashOperations` and supported overrides before choosing a hook.

### 1c. Terminal presentation

Implemented in [M1c](M1c.md) as a partial timeline around native Pi messages and input.

Make the conversation the focus, using FreeHand as a visual reference. Keep the prompt, tool execution, telemetry and session history independent of presentation. The following modes apply only to interactive Pi with `--hand`; without it, even `--hand-ui on` must leave Pi alone.

| Selection | Presentation |
| --- | --- |
| `--hand` or `--hand --hand-ui auto` | Default to pi-hand unless a recognized UI extension is present. |
| `--hand --hand-ui off` | Skip M1c. Keep the M1b profile, including Bash descriptions and expandable results. |
| `--hand --hand-ui on` | Explicitly request pi-hand presentation even when a competing extension is detected. |

Decide at startup. Let `/hand` report the requested mode, effective presentation and reason for yielding. In `auto`, treat pi-open-tui's registered `/open-tui` command as a compatibility signal, not proof that its footer is active. Pi 1.10.0 exposes the custom editor factory but not the current header or footer. Do not promise universal detection or dynamically reset another extension's components. Use documented Pi hooks only; no dependency on pi-open-tui or edits to its settings.

- Connect the request, progress, tool activity and reply in a compact timeline. Prefer plain-language descriptions to raw commands. Group repetitive activity only when supported by actual events; never infer file edits from arbitrary shell text. Keep failures visible and individual calls, commands and results inspectable.
- Mark success, failure or interruption once, with elapsed time, after `agent_settled`. Do not label intermediate retries or queued work as finished. Preserve Pi's native terminal reporting.
- Keep the editor and footer minimal: model, reasoning effort and context occupancy when known. Show unknown usage honestly. Preserve input, shortcuts, completion, steering and other extensions' status messages. Put detailed metrics on demand in M2, not in a second permanent dashboard.

### 1d. Standalone RPC terminal (experimental)

The separate `./pi-hand` executable owns its fullscreen view without changing `pi --hand`. Launch one Pi RPC subprocess, request the same profile, and let Pi interpret session, model and tool selection. Never grant project trust or answer a confirmation implicitly. Preserve user drafts across RPC dialogs. Use authoritative completed messages, display deltas while streaming and settle only on `agent_settled`. Keep expansion state, viewport layout and status out of conversation history.

Show shell mode and model visibility while editing, without relying on color. Backspace on a lone `!` restores the normal prompt. Shell execution starts no model request. Route operator `!` and `!!` commands through Pi’s Bash RPC, not the model prompt or tool API. A `shell:` selector chooses an interpreter for one operator command without replacing Pi’s execution lifecycle or changing model tools. Exclude `!!` commands and results from model context without promising deletion from local history.

Render a continuous rail after Markdown layout. Keep long fenced scripts and grouped shell details individually accessible by click or keyboard. Use Pi's native image protocol and a terminal-safe fallback. File attachments must be explicit and removable before submit. See [client scope](CLIENT.md).

The self-playing `--demo` uses a disposable, offline loopback session. Only its scripted cleanup turn may answer one exact exclusion preview for the discovered synthetic width trace. The extension still validates and commits the edit; normal sessions never use the demo responder.

### 2. Telemetry

[M2a](M2.md) provides `/hand stats` on demand, plus a FreeHand-style `/status` grid in the standalone terminal. The latter uses read-only Pi RPC, not a slash prompt, and includes all session branches. Keep account details to a provider name and authentication mode; never display credentials or infer a subscription plan.

M2b adds `--hand-feedback`, disabled by default and inert without `--hand`. When Pi finishes the last pi-hand Bash result of a reply, save one numeric occupancy estimate in the details of that result, not in its text. In the documented pre-call `context` copy, append each saved estimate to its result. So every later request has the same bytes at the same place, also after a resume or a fork. Leave the saved output, other messages, user input and system instructions untouched. Never guess an unknown count or publish a new message just to deliver feedback.

M2c is off by default for now ([why](M2.md#m2c--per-call-telemetry)). `--hand-telemetry` enables it in the standalone terminal and with `pi --hand`; it is inert without the profile: use a transient numeric `context_with_system` tail on trusted, compatible models, not a new user turn. Preserve protected messages, leading prompt, tools, saved history and edit permissions. Keep M2b separate; never promote guidance or tool text to system instructions.

Separate per-call, per-run and session totals. Track available context occupancy, input, cache reads/writes, generated tokens, elapsed time, tool durations, turn count and cost when known. Explain provider-specific accounting; do not double-count cache reads. Separate user-visible status from an optional short model-facing update near the changing suffix. Avoid inserting a new system prefix on every call. Unknown/unpriced must not appear as zero/free. Keep raw commands, prompts, file contents and provider headers out of metrics.

Use `agent_settled` for final idle, not `agent_end`: queued work, retries and compaction can lead to another attempt. Test aborted, failed and resumed runs. Do not duplicate Pi's terminal status reports.

### 3. Reversible working context

[Manual inventory and projection](M3.md) use `/hand context` in both interfaces. Only an older unambiguous Bash pair or an individual image on an older original user message can be selected for editing. Explicit image omission is operator-only in the standalone inspector, replacing the selected part with a marker. Manual writes require human confirmation. A native checkpoint retires earlier decisions. Automatic overflow can replace the latest user request with a summary. M3d adds opt-in rollover protection. Automatic model edits affect the request projection, not the saved transcript.

```text
Pi session tree (authoritative) + branch-local edit decisions
               -> validated projection -> next model request
```

Use the pre-call `context` copy and persist versioned decisions with `pi.appendEntry()` outside model-visible messages. Reconstruct from the active branch on resume, switch and fork. First prove that entries can be mapped unambiguously to messages. Never use a transient array offset as durable identity. Do not store a second full transcript.

### 3d. Model-directed working context

Let the model retire obsolete earlier Bash results from future requests. The operator can require confirmation or disable model edits. Neither `--hand`, `--hand-feedback`, project trust nor permission to run Bash grants editing authority. The existing manual controls remain available independently.

**Protected rollover (`--hand-pictx` only).** Confirmed request edits do not change the history Pi compacts. The default leaves Pi’s own rollover behavior in place; it does not promise verbatim retention. The following requirements govern the separate rollover experiment. [M3c](M3.md) showed that Pi can retry with only a summary of the latest request. Keep governing instructions, user decisions, unresolved user messages and new arrivals intact through threshold compaction and overflow. Treat uncertain work as unresolved. Preserve message roles, content and order, including steering and attachments; a mention in a summary is not equivalent. If protected content exceeds the entire usable window, stop visibly and ask the operator how to proceed rather than silently dropping or summarizing it. Keep Pi’s emergency recovery enabled. If documented APIs cannot ensure this, stop the protected rollover rather than silently replaying a prompt or repeating a tool call.

**Interface and authority.** Use a small `pictx` interface through already-enabled Bash, not a new collection of tool schemas. It is a reserved Bash invocation, not an installed command. Start with bounded status/list/inspect/verify results using active-branch IDs, sizes, sanitized descriptions and decision state. Rank the same metadata by original result bytes or branch order, or filter displayed descriptions by literal substring and minimum byte count. Paginate after selection and preserve decision state. Do not expose raw history, sibling branches or a writable transcript. Treat all helper input, model text and tool output as untrusted data. Only pi-hand may validate and append a decision through Pi’s API.

- For one eligible M3 pair: exclude it, summarize its result or restore an earlier model edit. In automatic mode restrict targets to ordinary Bash pairs, record `automatic` authorization and retain operator undo. In confirmation mode show the target, effect and exact summary and require confirmation unless a matching single-use exclusion grant applies. No implicit approval in noninteractive mode.
- Keep grants revocable and in memory. Invalidate them and outstanding proposals on settlement, cancellation, restart, session or branch change, fork and compaction. Bind each proposal to its source IDs, fingerprints and branch revision. Allow the proposing tool’s own matching result to advance that revision once. Any other arrival requires a fresh preview and authorization; reject ambiguous matches. Reject stale, repeated, ambiguous or out-of-scope requests. Never override a manual decision. Undo and reset remain operator-only.
- Revalidate at a documented safe boundary before the next request, after the complete tool batch. Never change an in-flight request. Reuse M3’s append-only branch decisions, record model origin and authorization mode, label model summaries as such, and make accepted changes visible and reversible in both interfaces. No direct session-file writes. On failure retain the last valid view or Pi’s original projection, explain the fallback and leave recovery to the operator. Exclusion is not redaction: native summaries may include original results.

### 3e. Context-management strategy and evaluation

Does encouraging the model to review its working context improve long tasks enough to justify extra calls and cache disruption? Measure **completed work**, not how often the model prunes. Leaving useful history alone is a valid outcome.

**Minimum evaluation contract.** Run the [local diagnostics](M3e.md) before comparing strategies. Separate selective acquisition (search versus full read), feedback (off/on), editing capability (off/on), and authorization (unused, denied, confirmed). Use identical synthetic inputs, an independent answer key and the actual serialized requests. Select by relevance first, then by measured bytes among stale results. A larger current result is not a better eviction target. Verify recovery on resume and undo. Track the whole comparison, including discovery, receipts, operator prompts and the prefix lost to edits, not just the smaller request afterward.

These scripted choices test capability, not model judgment. For behavioral evaluation record first-edit occupancy, candidate age and size, targeted searches, later retrievals and the number of requests left to benefit. Report cumulative input, cache reads, fresh input, output, cost and quality independently. Never infer provider caching or token savings from JSON length.

Compare six pi-hand strategies with the same M2b feedback, M3d tools and approval policy. `--hand-strategy passive|instructed|pressure-aware|size-aware|adaptive|actionable` adds guidance only when both `--hand-feedback` and `--hand-pictx` are explicitly enabled in the trusted profile with pi-hand Bash and its default preamble:

- **Passive:** keep the existing discovery hint and wait for the model to act.
- **Instructed:** add one stable instruction to review older, expensive results at task boundaries when useful. Do not require an edit.
- **Pressure-aware:** suggest review only when estimated occupancy crosses a predefined threshold and eligible results exist. At an eligible Bash feedback sample, require at least 70% usage and one original pair with at least 4,096 result bytes and no active decision or manual ownership. Re-arm only below 60%. Allow at most two distinct reminders per loaded session, not per compaction. Stay silent when usage is unknown. Use the transient M2b suffix, never a changing system prefix or a saved user message.
- **Size-aware:** at a known-usage Bash sample, suggest review for one or more previously unseen eligible results of at least 16,384 UTF-8 bytes each, independent of occupancy. A reminder covers all qualifying pairs then present. A new fingerprint can trigger the second reminder.
- **Adaptive:** allow a single early size reminder only before any reminder and below 60% usage. Otherwise use the pressure rule. Reserve at least one of the two slots for pressure; a large result can qualify again at high pressure.

- **Actionable:** use adaptive timing but replace the generic reminder with the eligible original pair count, combined bytes and a bounded largest-ID inspection hint. Never interpolate descriptions or output.

All dynamic modes use the same trusted prompt checks, eligibility protections and two-reminder budget per loaded session. Results are measured individually, including Bash status. Size is not a relevance signal or an instruction to remove anything.

Use **FreeHand** as a behavioral reference on comparable work, not as another pi-hand setting. Separate spontaneous use, strategy-induced use and explicitly prompted capability checks. Keep the explicit `--hand-pictx` experiment passive by default; outside that experiment, use the proactive policy only in eligible interactive sessions; respect explicit prompts, disabled tools and project trust.

**Guidance is not permission.** The active profile determines edit authority, not prompt text or a pressure signal. Automatic edits do not authorize selective recall, manual overrides, raw history access or broader targets. The one-pair grant still requires explicit confirmation.

**Grouped proposals (default standalone or explicit experiment).** The trusted standalone client offers grouped exclusions by default with the standard prompt unless `--hand-read-only` is set. In the explicit `--hand-pictx` experiment, grouping requires both `--hand-proposals` and `--hand-batch`. The legacy `pictx exclude` group accepts 2–3 distinct untouched pairs. [Atomic housekeeping](M3.md#atomic-housekeeping-standalone-client) accepts 2–12 exclusions or summaries in one v3 decision; one item is saved as the matching single edit. Bind the action, order, fingerprints and exact summaries on replay and reversal. Require the standalone review-v1 capability and all single-edit revalidation rules. In confirmation mode and for operator reversals, display every target and effect and require fresh challenge-bound typed confirmation. No grant authorizes a group. Persist one versioned record or none. Reject overlaps. Restore by any active member or undo as one unit; bind the inverse to the exact prior record and ordered members, and preserve manual ownership. Permit operator recovery without enabling new proposals. See [controls](M3.md#grouped-exclusions-standalone-client).

### 3f. Context decision support

Within trusted, read-only `pictx` discovery, label match counts, page numbers and current-turn exclusion. Describe what is searchable without revealing protected matches. `pictx impact ID` reports bounded numeric estimates for existing discoverable IDs only. Distinguish original and projected call/result sizes, manual and group locks, and disjoint before/pair/after positions. Unknown positions must not become zeros. Never equate projected non-system message estimates with provider cache losses, net savings, headroom or permission to edit. No new write path or raw content retrieval.

**M3f.3 retained Bash evidence.** With default trusted UI settings, confirm each recall separately after reviewing the query, source and provider. `--hand-read-only` disables it. In a trusted project with enabled pi-hand Bash and `--hand-pictx`, `--hand-recall` explicitly permits the model to send a bounded excerpt from a prior active single model exclusion to the current provider without another prompt. Includes resumed and inherited branch decisions; exclusion is not redaction. Virtual or unresolved model selections are ineligible at every step. Only v1 model exclusions with exact original pair IDs and digest, a nonempty unambiguous non-helper Bash command and no manual/group lock qualify. Historical shell results may predate pi-hand; tool name does not establish implementation provenance. Never read overflow files. No cross-branch search. The command and query persist with a placeholder, not a second copy of the excerpt. Provider retention and later echoes are possible.

Allow four eligible recall requests per extension load. Invalid or ineligible requests do not count. Charge before confirmation, including refusals, timeouts, requests that become stale during the dialog, repeats, empty searches and out-of-range reads. Return at most eight numbered lines and 2,048 UTF-8 bytes after sanitization and labeling; literal search only. Deliver only to the matching next request or its exact same-leaf retry after full projection validation. Drop on unexpected input, abort, changed branch, model/provider switch, compaction or settlement. No grants or new edit authority.

**M3f.4 read-only recommendations.** `pictx review [ID]` is on-demand metadata under the same trusted discovery gate. Rank up to three unlocked, currently original Bash pairs (not helpers) by original bytes, newest first on ties. Do not treat size or age as relevance. For one ID show the prior impact estimates and conditional advice accounting for current locks, proposal availability, physical model and remaining recall attempts. No historical content, autonomous action, new permissions or net-savings prediction. In proactive mode a successful overview clears pending alerts and review reminders, records whether the inventory contains a large result, and starts a new growth measurement. A single-ID inspection does not acknowledge the overview.

### 4. Optional recovery and integrations

- Evaluate workspace checkpoints separately from conversation branches. Never silently overwrite uncommitted work or another process's changes. Prefer existing isolated worktrees if sufficient; explicit, conflict-detecting restore only.
- Verify native steering, follow-up, interruption, resume and terminal reporting before adding integration code. An optional coordinator adapter could consume sanitized settled events. No changes to shared hosts, workers or journal contracts here.
- Optional recall could run at `before_agent_start` only with explicit approval, a verified role/store and scoped results. Standalone operation must work without it. No implicit sharing across projects.

## Evidence and scope

Use small synthetic fixtures, a controlled loopback provider and joined comparisons of equivalent tasks. Measure what the provider actually receives. Test raw session retention separately. Never store production request bodies or private material in fixtures. Linux first; verify macOS independently before claiming support. Treat Windows shell semantics as an open compatibility question. Distribution remains local until explicitly approved.

### 4a–b. Standalone operator controls

Project-local `/resume` uses the public Pi session list and switch APIs only. `/checkpoint`, `/diff`, `/undo CODE` and `/discard` require the local `--workspace` opt-in and trusted built-in Bash. Limit scope to one operator-named text file, a fresh reviewed state, a retained displaced version and explicit conflict refusal. No automatic writes or tool grants. See [boundaries](CLIENT.md#project-sessions-and-file-recovery).

### Standalone clarification requests

Only the trusted standalone RPC profile with active pi-hand Bash advertises `pi-hand:ask {"text":"Which layout?","choices":["Stacked","Split"]}` in the default prompt. Omit choices for single-line text. The reserved invocation is not a shell command. The tool accepts a 140-character question, 2–5 distinct choices of up to 48 characters each, and up to 500 characters of text. Verify trust, session and tool availability at submission. Esc, cancellation and timeout do not submit partial input. The tool result is history, not an authorization grant or an editable Bash pair. No development driver is required.
