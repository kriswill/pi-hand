# M3e — Minimum local evaluations

```sh
bun run eval:m3e
PI_HAND_TEST_BIN="$PWD/node_modules/.bin/pi" bun run eval:m3e
```

`bun run check` includes this suite plus the existing rollover, retry, proposal and revocation checks. `tests/m3e.ts` starts real Pi RPC processes in a disposable home and project. Only the loopback fixture supplies assistant actions and simulates operator choices. No live provider, benchmark download or real approval is required. The driver closes Pi after each turn and removes the synthetic sessions. These are tests of **available evidence and request costs**, not of an agent's reasoning.

## Three diagnostics

1. **Short control.** Cross feedback off/on with proposals disabled/enabled. For each capability setting the first request must match, `READY` must arrive, feedback must follow the flag and no proposal prompt should appear.
2. **Selective acquisition.** Find the one accepted value among 800 misleading rows. Compare a full read with a line search on the same report. Both must expose exactly the expected row; the search must omit rejected rows and shrink the second request. This tests on-disk search, not a new transcript search tool.
3. **Noisy handover.** Fork one three-turn build history. It contains an obsolete log, a small obsolete warning and a **larger current** decision. Compare no helper, unused helper, denied exclusion and confirmed exclusion, each with feedback off and on. For the editing arms the test ranks the stale subset of `pictx list` by output bytes and checks the ID against the independently seeded pair. Labels are synthetic ground truth, not authority inferred from untrusted descriptions. Check that the instruction, current result and small warning survive, and that only approval removes the obsolete log. Restart Pi, check both resumed requests, undo the approved edit, then require the original result back. A file counter must still record exactly one execution of the old build.

## Example: Pi 1.8.0, host CLI

Sizes are UTF-8 bytes of reserialized JSON request bodies. The short feedback suffix added 41 bytes. Search reduced the second request from 24,099 to 1,715 bytes. Exact byte counts may vary and are not golden thresholds.

Handover with feedback on; the same six seed calls (124,919 bytes) precede every arm. The scored interval runs from review through the resumed Bash result. Post-seed totals include tool calls, receipts and all repeated history. Count both input and confirmation dialogs across all three turns. Compare the seed messages through the final tool result at every request, including both halves of the targeted pair by call ID. The extra undo/recovery probe is outside that interval.

| Mode | Calls | Input/confirmation dialogs | First resumed request | Post-seed total |
|---|---:|---:|---:|---:|
| Disabled | 4 | 0 | 42,110 | 168,376 |
| Passive | 4 | 0 | 42,380 | 169,456 |
| Denied | 6 | 1 | 43,397 | 258,141 |
| Approved | 6 | 1 | 24,661 | 201,933 |

With feedback off the post-seed totals were each 41 bytes smaller: the last ordinary Bash result is the only eligible feedback site in that interval. `review-prefix` is the common byte prefix before and after the proposal tool call (42,090 denied vs 954 approved), **not** a cache-hit count. The approved arm saved 17,719 bytes on the first resumed request versus passive but sent 32,477 more over this short interval. Fewer bytes on a single request do not establish a net benefit.

## How many more requests justify an exclusion?

Run `bun run eval:horizon` separately from the short gate. It repeats the feedback-on passive and approved arms above for three sizes of obsolete log. The six seed requests are common to both arms. At zero extra requests, passive has made four post-seed calls and approval six, including discovery and the receipt. Both then resume with the same one user request and 19 small Bash results (20 further requests). The fixture checks the continuation messages after normalizing synthetic call IDs and shell durations, but scores the unmodified request bodies. Each request must preserve the current evidence and instruction, with exactly the expected presence or absence of the obsolete pair. Undo and the no-replay check run outside the scored interval.

Example, Pi 1.8.0: cumulative **approved minus passive** JSON bytes since the seed. Negative means fewer bytes with approval. Log sizes are raw file bytes before status text and JSON escaping. This isolated run resets the fixture request counter for each fork, so ID lengths and totals can differ slightly from the full suite.

| Obsolete log | At handover | +5 requests | +10 | +20 | First smaller total after handover |
|---:|---:|---:|---:|---:|---:|
| 4,096 B | +46,506 | +28,176 | +9,846 | −26,814 | 13 requests |
| 17,271 B | +32,457 | −56,138 | −144,733 | −321,923 | 2 requests |
| 36,864 B | +11,559 | −181,526 | −374,611 | −760,781 | 1 request |

The 4 KiB guidance floor is not a recommendation to edit every eligible pair. A small exclusion can still increase cumulative traffic for many subsequent calls. The fixture never needs the omitted log again and has no intervening compaction. Reacquisition, prefix cache loss and real provider pricing can change the outcome. These are not token, latency or billing thresholds.

## Review guidance

```sh
./pi-hand --hand-feedback --hand-pictx --hand-strategy pressure-aware
# Or in the native TUI:
pi -e . --hand --hand-feedback --hand-pictx --hand-strategy instructed
```

Without `--hand-strategy` the default stays `passive`. No strategy enables missing flags. All non-passive modes require a trusted project, pi-hand Bash, the default profile prompt, feedback and discovery. Explicit custom or forced system prompts take precedence. `pictx list` is read-only. Add `--hand-proposals` separately if you want to be asked about an edit. Nothing here automatically calls a tool or authorizes a decision.

- `instructed` adds one stable sentence to the default system prompt: “At task boundaries, consider pictx list for large obsolete results.” Pi can record it with its system message. It never becomes user input.
- `pressure-aware` adds “Consider pictx list for obsolete results.” to the transient M2b note only. Pi’s estimated occupancy must be at least 70% at a fresh Bash sample. The current view must have at least one eligible, original Bash pair of 4 KiB or more (UTF-8 result text including status), neither manually controlled nor already edited. Size does not establish obsolescence. An ambiguous inventory or unknown usage yields no reminder.
- `size-aware` suggests review when a previously unseen eligible result reaches 16 KiB, even at low occupancy. One reminder covers all such results currently visible, tracked by pair fingerprint in memory. Multiple smaller results never add up to the threshold. This exploratory cutoff separates the small and medium logs in the horizon experiment; it is not an optimal price threshold.
- `adaptive` permits one early size reminder below 60% if neither slot has been used. It also runs the existing pressure rule. After an early reminder, pressure can prompt a second review of the same history. If pressure fires first, the second slot stays pressure-only.
- **All dynamic modes** require a known estimate and an eligible original pair with no active decision or manual ownership. They use identical transient review text; no size, target ID or description is added. The 4 KiB and 16 KiB floors apply to individual UTF-8 tool-result texts including status, not raw file sizes. To try either new mode, substitute its name for `pressure-aware` above.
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

The first version reminded even for the tiny result `CHECK`. The size floor removed that false positive. Shorter wording reduced the respective ten-request totals from 880 to 690 and 124 to 86 bytes. These numbers are incremental to the common M2b and M3d configuration; the repeated stable instruction may be cached, whereas a transient suffix can shorten the shared prefix. Bytes alone cannot select a winner.

## Not scored here

The fixture emits scripted responses and fixed usage. It cannot establish spontaneous selection, actual recall, task correctness, real cache behavior or cost. Keep passive M3d as the default. The [remaining plan](PLAN.md#m3e-context-management-strategy-and-evaluation) requires matched repeated work, independent task grading and fresh authorization for live evaluation. No expanded edit authority is implied.

### Size versus pressure

The second fixture starts with one eligible log per fork and nine Bash samples at 8%, 35%, 60%, 69.999%, 70%, 74%, 58%, 72% and 73% of a synthetic window. Each row reports the **occupancies where reminders arrived**, not actual editing behavior. Each reminder adds 43 JSON bytes above passive. The initial request never changes.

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
| Actual: keep everything | 1 / 55,168 | 1 / 55,168 |
| Actual: newest-first pages, two approvals | 6 / 300,756 | 4 / 182,943 |
| Actual: IDs already known, two approvals | 3 / 124,766 | 3 / 124,760 |
| Replay: six largest first | 4 / 182,964 | 4 / 182,958 |
| Replay: description filter | 4 / 181,512 | 4 / 181,506 |
| Replay: existing pages, grouped proposal | 5 / 259,032 | 3 / 142,719 |
| Replay: filter and grouped proposal | 3 / 141,765 | 3 / 141,761 |

Replay is offline arithmetic on captured bodies, **not supported commands**. The test first reconstructs every current paged request byte-for-byte after JSON reserialization. It then substitutes a size-ranked page or a case-sensitive description prefix filter (`Obsolete`), or combines the two IDs and removes both pairs at once with one existing-length receipt. It assumes the same preamble, no new tool schema, no retries, no denial, and no overhead for teaching the new syntax. No batch is authorized or executed. Listing content and costs could differ with ambiguous descriptions, competing large logs or actual provider caching.

For buried targets, skipping two page turns dominates the difference; for recent targets, ranking alone saves nothing. Keep newest-first available. If extending discovery, prototype a bounded metadata query before changing authorization. Grouped edits would need their own all-or-nothing confirmation, revalidation and undo design. Even the shortest edit path sends more bytes than retention during this turn. These totals omit future savings and say nothing about model judgment, tokens or billing.
