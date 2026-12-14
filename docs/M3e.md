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

## Not scored here

The fixture emits scripted responses and fixed usage. It cannot establish spontaneous selection, actual recall, task correctness, real cache behavior or cost. Keep passive M3d as the default. The [remaining plan](PLAN.md#m3e-context-management-strategy-and-evaluation) requires strategy delivery checks, matched repeated work, independent task grading and fresh authorization for live evaluation. No expanded edit authority is implied.
