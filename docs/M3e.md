# M3e — Minimum local evaluations

```sh
bun run eval:m3e
PI_HAND_TEST_BIN="$PWD/node_modules/.bin/pi" bun run eval:m3e
```

`bun run check` includes this suite plus the existing rollover, retry, proposal and revocation checks. `tests/m3e.ts` starts real Pi RPC processes in a disposable home and project. Only the loopback fixture supplies assistant actions and simulates operator choices. No live provider, benchmark download or real approval is required. The driver closes Pi after each turn and removes the synthetic sessions. These are tests of **available evidence and request costs**, not of an agent's reasoning.

## Three diagnostics

1. **Short control.** Cross feedback off/on with explicit discovery alone (`--hand-pictx`) or with `--hand-proposals` added. Check the proposal hint on the wire; omitting both flags would select the proactive default. For each capability setting the first request must match, `READY` must arrive, feedback must follow the flag and no proposal prompt should appear.
2. **Selective acquisition.** Find the one accepted value among 800 misleading rows. Compare a full read with a line search on the same report. Both must expose exactly the expected row; the search must omit rejected rows and shrink the second request. This tests on-disk search, not a new transcript search tool.
3. **Noisy handover.** Fork one three-turn build history. It contains an obsolete log, a small obsolete warning and a **larger current** decision. Compare metadata discovery alone, available but unused proposals, denied exclusion and confirmed exclusion, each with feedback off and on. For the editing arms the test ranks the stale subset of `pictx list` by output bytes and checks the ID against the independently seeded pair. Labels are synthetic ground truth, not authority inferred from untrusted descriptions. Check that the instruction, current result and small warning survive, and that only approval removes the obsolete log. Restart Pi, check both resumed requests, undo the approved edit, then require the original result back. A file counter must still record exactly one execution of the old build.

## Example: Pi 1.10.0, host CLI

Sizes are UTF-8 bytes of reserialized JSON request bodies. The short feedback suffix added 41 bytes. Search reduced the second request from 25,582 to 3,198 bytes. Exact byte counts may vary and are not golden thresholds.

Handover with feedback on; the same six seed calls (133,817 bytes) precede every arm. The scored interval runs from review through the resumed Bash result. Post-seed totals include tool calls, receipts and all repeated history. Count both input and confirmation dialogs across all three turns. Compare the seed messages through the final tool result at every request, including both halves of the targeted pair by call ID. The extra undo/recovery probe is outside that interval.

| Mode | Calls | Input/confirmation dialogs | First resumed request | Post-seed total |
|---|---:|---:|---:|---:|
| Proposals disabled | 4 | 0 | 42,630 | 170,456 |
| Passive | 4 | 0 | 42,757 | 170,964 |
| Denied | 6 | 1 | 43,818 | 260,576 |
| Approved | 6 | 1 | 25,082 | 204,377 |

With feedback off the post-seed totals were each 41 bytes smaller: the last ordinary Bash result is the only eligible feedback site in that interval. `review-prefix` is the common byte prefix before and after the proposal tool call (42,243 denied vs 1,063 approved), **not** a cache-hit count. The approved arm saved 17,675 bytes on the first resumed request versus passive but sent 33,413 more over this short interval. Fewer bytes on a single request do not establish a net benefit.

## How many more requests justify an exclusion?

Run `bun run eval:horizon` separately from the short gate. It repeats the feedback-on passive and approved arms above for three sizes of obsolete log. The six seed requests are common to both arms. At zero extra requests, passive has made four post-seed calls and approval six, including discovery and the receipt. Both then resume with the same one user request and 19 small Bash results (20 further requests). The fixture checks the continuation messages after normalizing synthetic call IDs and shell durations, but scores the unmodified request bodies. Each request must preserve the current evidence and instruction, with exactly the expected presence or absence of the obsolete pair. Undo and the no-replay check run outside the scored interval.

Example, Pi 1.8.0: cumulative **approved minus passive** JSON bytes since the seed. Negative means fewer bytes with approval. Log sizes are raw file bytes before status text and JSON escaping. This isolated run resets the fixture request counter for each fork, so ID lengths and totals can differ slightly from the full suite.

| Obsolete log | At handover | +5 requests | +10 | +20 | First smaller total after handover |
|---:|---:|---:|---:|---:|---:|
| 4,096 B | +46,684 | +28,574 | +10,464 | −25,756 | 13 requests |
| 17,271 B | +32,635 | −55,740 | −144,115 | −320,865 | 2 requests |
| 36,864 B | +11,737 | −181,128 | −373,993 | −759,723 | 1 request |

The 4 KiB guidance floor is not a recommendation to edit every eligible pair. A small exclusion can still increase cumulative traffic for many subsequent calls. The fixture never needs the omitted log again and has no intervening compaction. Reacquisition, prefix cache loss and real provider pricing can change the outcome. These are not token, latency or billing thresholds.

## Review guidance

```sh
./pi-hand --hand-feedback --hand-pictx --hand-strategy pressure-aware
# Or in the native TUI:
pi -e . --hand --hand-feedback --hand-pictx --hand-strategy instructed
```

Both examples use [per-call telemetry](M2.md#m2c--per-call-telemetry) by default on compatible models. When active, it carries the context estimate instead of duplicating it on the Bash result. Strategy guidance still appears on eligible Bash results. To compare `--hand-feedback` on and off without telemetry, pass `--no-hand-telemetry` in both runs.

Without `--hand-strategy` the default stays `passive`. No strategy enables missing flags. All non-passive modes require a trusted project, pi-hand Bash, the default profile prompt, feedback and discovery. Explicit custom or forced system prompts take precedence. `pictx list` is read-only. Add `--hand-proposals` separately if you want to be asked about an edit. Nothing here automatically calls a tool or authorizes a decision.

- `instructed` adds one stable sentence to the default system prompt: “At task boundaries, consider pictx list for large obsolete results.” Pi can record it with its system message. It never becomes user input.
- `pressure-aware` adds “Consider pictx list for obsolete results.” to the transient M2b note only. Pi’s estimated occupancy must be at least 70% at a fresh Bash sample. The current view must have at least one eligible, original Bash pair of 4 KiB or more (UTF-8 result text including status), neither manually controlled nor already edited. Size does not establish obsolescence. An ambiguous inventory or unknown usage yields no reminder.
- `size-aware` suggests review when a previously unseen eligible result reaches 16 KiB, even at low occupancy. One reminder covers all such results currently visible, tracked by pair fingerprint in memory. Multiple smaller results never add up to the threshold. This exploratory cutoff separates the small and medium logs in the horizon experiment; it is not an optimal price threshold.
- `adaptive` permits one early size reminder below 60% if neither slot has been used. It also runs the existing pressure rule. After an early reminder, pressure can prompt a second review of the same history. If pressure fires first, the second slot stays pressure-only.
- `actionable` follows adaptive timing. It counts **all** eligible original, non-manual pairs, totals UTF-8 result bytes including status, and names the largest for inspection (newest on ties). For example: `2 eligible Bash, 20000 B; largest 17000 B: pictx inspect 1234abcd`. Invalid or over-budget IDs fall back to `pictx list largest`. This is not a recommendation to exclude the largest result or an estimate of net savings.
- **All dynamic modes** require a known estimate and an eligible original pair with no active decision or manual ownership. Only `actionable` includes numerical inventory and a target ID. No description or output is interpolated. The 4 KiB and 16 KiB floors apply to individual UTF-8 tool-result texts including status, not raw file sizes. To try either new mode, substitute its name for `pressure-aware` above.
- Start armed (pressure rule only). After a pressure reminder, a known Bash sample **below** 60% must occur before another can fire. At most two distinct results can carry one per loaded session. Retries of that result reuse the decision. Compaction, tree navigation and finishing a run do not replenish the budget. Reloading or reopening starts fresh; no reminder state is persisted. These are experimental limits, not optimal thresholds derived from FreeHand.

### Matched delivery results

`bun run eval:m3e` also runs `tests/strategy.ts`. Each variant within a ramp forks the same completed build and runs nine scripted Bash calls (ten requests). The fixture calibrates Pi’s result overhead, then drives estimated occupancy through 69.999%, 70%, 74%, 60%, 70.001%, 59.999%, 71%, 58% and 72%. Compare full request bodies with passive after stripping only the expected guidance and normalizing volatile shell times. Check system stability, permissions, project trust, explicit prompts, missing flags, tiny results and manual ownership. `bun run context` also exercises real overflow compaction and the reminder budget across runs.

| Strategy | Extra JSON bytes by request | Total above passive |
|---|---|---:|
| Passive | none | 0 |
| Instructed | 69 each | 690 |
| Pressure-aware | 43 on requests 3 and 8 only | 86 |
| Size-aware | 43 on request 2 only | 43 |
| Adaptive | 43 on requests 3 and 8 only | 86 |
| Actionable | 67 on requests 3 and 8 only | 134 |

The first version reminded even for the tiny result `CHECK`. The size floor removed that false positive. Shorter wording reduced the respective ten-request totals from 880 to 690 and 124 to 86 bytes. These numbers are incremental to the common M2b and M3d configuration; the repeated stable instruction may be cached, whereas a transient suffix can shorten the shared prefix. Bytes alone cannot select a winner.

## Not scored here

The fixture emits scripted responses and fixed usage. It cannot establish spontaneous selection, actual recall, task correctness, real cache behavior or cost. The explicit `--hand-pictx` experiment defaults to `passive`. Outside that experiment, eligible interactive sessions use the [proactive policy](M3.md#discovery). The [remaining plan](PLAN.md#m3e--context-management-strategy-and-evaluation) requires matched repeated work, independent task grading and fresh authorization for live evaluation. No expanded edit authority is implied.

### Size versus pressure

The second fixture starts with one eligible log per fork and nine Bash samples at 8%, 35%, 60%, 69.999%, 70%, 74%, 58%, 72% and 73% of a synthetic window. Each row reports the **occupancies where reminders arrived**, not actual editing behavior. Generic reminders add 43 JSON bytes above passive. Actionable follows the adaptive column with 65 bytes per reminder for the small result and 67 for the larger two. The initial request never changes.

| Raw log | Pressure-aware | Size-aware | Adaptive |
|---:|---|---|---|
| 4,096 B | 70%, 72% | none | 70%, 72% |
| 17,271 B | 70%, 72% | 8% | 8%, 70% |
| 36,864 B | 70%, 72% | 8% | 8%, 70% |

This varies simulated occupancy independently of result size, not the number of remaining requests. The earlier hint is an opportunity to review, not proof of lower cost or better decisions. Large results may be the most useful evidence in a task. Neither new mode automatically calls `pictx` or changes the confirmation policy.

## Discovery versus proposal overhead

`bun run eval:efficiency` is an optional, synthetic **one-turn** comparison. Seed 14 eligible pairs: two obsolete logs (16 and 8 KiB), 11 short warnings and a larger current decision (24 KiB). Place the obsolete pair IDs on page three or page one. Fork the same history within each placement, with feedback, discovery and confirmed proposals enabled. Count all review requests, including receipts and the request producing the final reply. Exclude seeding, unscored catalog probes and recovery. The scripted driver knows the answer key: stop after the page containing both IDs, then exclude the larger stale result first. Known IDs skip discovery, not confirmation. Passive keeps everything. Check both actual projections, preserved evidence and single execution. On the paged branch undo the second decision and explicitly restore the first (another undo would reverse the undo).

| Review path | Buried: requests / JSON bytes | Recent: requests / JSON bytes |
|---|---:|---:|
| Actual: keep everything | 1 / 55,166 | 1 / 55,166 |
| Actual: newest-first pages, two approvals | 6 / 301,208 | 4 / 182,994 |
| Actual: IDs already known, two approvals | 3 / 124,684 | 3 / 124,678 |
| Actual: six largest first | 4 / 183,027 | 4 / 183,021 |
| Actual: description filter | 4 / 181,593 | 4 / 181,587 |
| Actual: existing pages, grouped proposal | 5 / 259,665 | 3 / 142,931 |
| Actual: filter and grouped proposal | 3 / 141,997 | 3 / 141,993 |

The real `pictx list largest` and `pictx find Obsolete` arms each require **two** confirmations, matching the paged previews. The scripted driver knows the IDs; the test checks that both appear in the helper response and the largest result (current evidence) stays intact. The filter is a case-insensitive literal substring over the displayed description. Compared with the previous headers, explicit counts and eligibility add 49 bytes per ranked occurrence and 55 per filtered occurrence in the buried fixture. The result is repeated three times for two single edits and twice for a batch. The test reconstructs the real paged, ranked and filtered bodies exactly after JSON reserialization.

The grouped arms opt into `--hand-batch` in the trusted RPC fixture. They make **one** confirmed request to exclude both IDs. The group hint adds 55 bytes per request; the transient batch outcome saves 37 bytes (141,759 + 3 × 55 − 37 + 2 × 55 for the clarified filter header = 141,997 for filtered buried targets). The fixture checks exact replay after removing only that hint, including one decision, two removed pairs and the untouched larger current decision. It also resumes a fork, rejects individual restore, undoes the whole parent group with `--hand-read-only`, checks sibling isolation, and tests denial and missing permissions. Approval clicks and model choices are scripted. For human approval and recovery tests use `bun run client`.

When the targets are buried, a single ranked or filtered call avoids two page turns. For recent targets, ranking adds 27 bytes and filtering saves 1,407 bytes without changing the call count. Keep newest-first as the default. Ambiguous descriptions or competing large results can require more pages. Even the shortest edit path sends more bytes than retention during this turn. These totals omit future savings and say nothing about model judgment, tokens or billing.
