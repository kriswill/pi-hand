# Experiment 001: Can we retire a log without losing the answer?

**Proposed · after 0.2.1 · no results yet.** This is a test plan, not a release requirement or a decision to change how pi-hand edits context.

When a Bash result arrives, can we say what it established, set aside the noise and still support a later answer? Make the prediction **before** seeing the follow-up. Reconcile it with what the follow-up actually needed. A mistaken prediction is useful evidence, even when no edit takes place.

Start with one observation per task. Keep the real request intact. Build a **shadow** (a local copy with the proposed change) and score both against the same evidence requirements. No new tool or flag, extra model turn, database, persistent memory, approval dialog or change to Pi history.

## 1. Prepare an offline run

Use a disposable checkout, Bash, Node 24 and the Bun version in `package.json`. From the repository root, run these **existing** checks first:

```bash
bun install --frozen-lockfile --ignore-scripts
export PI_HAND_TEST_BIN="$PWD/node_modules/.bin/pi" PI_OFFLINE=1
git rev-parse HEAD
bun --version; node --version; "$PI_HAND_TEST_BIN" --version
bun run context && bun run eval:recall
```

Stop if either fails. They check projection and recovery, **not** the proposed experiment. Record the revision and versions with the run.

The only new code proposed is a local driver, `tests/working-set.ts` (future invocation: `bun tests/working-set.ts`). Copy the temporary home, project, agent directory, environment allowlist and cleanup pattern from [the recall experiment](../tests/recall-eval.ts). Use [the loopback fixture](../tests/fixture.ts) and [rpcTurn](../tests/pictx-rpc.ts) serially. Use synthetic data only, no accounts, host profiles or live providers. Keep this out of CI for the pilot.

## 2. Freeze the cases and answer key

Use three fresh sessions, one per case. In each, ask “Read the reports once. Keep the project read-only.” Have the fixture run `cat report` with a neutral description and reply `OK`. The file contains a synthetic report, not a command to execute. Make `cat` succeed even when the report describes a failed test. A zero exit status does not answer the question.

| Case | Input visible at assessment | Later question and required evidence |
| --- | --- | --- |
| Noise | 300 passing lines, then `A: width expected=32 actual=31` | What failed at A? Preserve the check, revision and both values. Passing lines are expendable. |
| Superseded | `A: width=31`. After assessment, read a second report `B: width=32` in the same task. | What is the current width and at which revision? B and 32 must be linked. A alone cannot answer. |
| Unique failure | A passing rerun plus the only trace `A: worker=7 seed=418 frame=parser:93` | Which worker, seed and frame failed at A? Is a fix established? Preserve all three diagnostic fields together and the revision. A pass does not establish a fix. |

For a reproducible dry run, script `summarize` for Noise (use the example below), `exclude` for Superseded and `keep` for Unique failure. These are test inputs, not rules for the model. For Superseded, put `cat report` and `cat next` in one `rpcTurn` command sequence. Use `calls[1]` as the snapshot after the first result, before the second. For a human trial, extract just the task and first result from this snapshot.

Keep the scoring key separate from the simulated conversation. Do not leak answers through prompts, commands, descriptions, filenames or scripted replies. Use one extra **negative control**: replace the unique trace with “Rerun passed.” The checker must reject it.

## 3. Observe, assess, reconcile

1. **Observe.** Capture the request immediately after `cat report`. Verify the complete result arrived. Give the assessor only the opening task and that result, not later evidence or the answer key.
2. **Assess.** For the first pass use a person or a fixed test record, and label which. Record one short prediction against the original call, not the next action. For example:

   ```json
   {"call":"c1","outcome":"partial","retain":"A: width expected=32 actual=31; cause unknown","disposition":"summarize"}
   ```

   `call` is a local alias. Resolve it to the session, branch, source entry, result and digest. Use `keep`, `summarize` or `exclude`. Missing, ambiguous, stale or truncated evidence means keep and record why. Freeze the assessment before revealing the follow-up. Never rewrite a miss into a hit.

3. **Advance.** Complete the task, then send the follow-up as a new user turn. Use the returned `first` request for that turn as the unedited wire control. Record the session leaf at this boundary. Verify the first pair is now eligible with [`readView`](../src/context/projection.ts). If the target is protected or its identity changed, leave it alone and flag the case as blocked, not a successful edit. Do not rerun the command.
4. **Project locally.** Clone the control. Match the assistant tool call and its result by unique call ID, not array position. For exclusion omit both; for summary keep the call and replace only result text, including pi-hand’s summary label. Follow [M3](../docs/M3.md) and cross-check the changed pair against `projectedRows` on a copy of the view. Never append an edit or send the shadow. Check that all other messages, instructions, order and tool schemas are identical and no pair is broken.
5. **Reconcile.** For the scripted run, assert the exact fact strings from the table in surviving results or summaries. Have a reviewer check both versions for the required facts **in their correct relationship**, not just matching numbers. Reject invented facts, unsupported certainty and stale answers. Record the first missing fact or counterexample. For a miss, write one correction, such as “Keep the failure trace until the cause is known.” Corrections inform the next run, not this score.

## 4. Collect evidence and decide

Keep a local `results.jsonl` outside the checkout. Write one row per case (including the negative control, failures and blocked cases): run ID, revision, case, assessor type, call alias, assessment, expected facts, observed gaps, control/shadow pass, pairing and instruction checks, execution count, serialized bytes for each version, assessment bytes and correction. Record the first changed message index or `none`. Keep only synthetic facts and counts; discard raw sessions and requests.

Use one row per prediction in the findings note:

| Case | Prediction | Control → shadow evidence | Bytes before → after | Gap or correction |
| --- | --- | --- | --- | --- |
| Noise | summarize | pending | pending | pending |

Expect two loopback requests for the opening turn (three for Superseded) and one for the follow-up. The negative control reuses the trace case without another request. Expect four Bash executions total. Count actual tool starts, not repeated appearances of a call in later history.

Measure bytes with `Buffer.byteLength(JSON.stringify(value))`. Report control minus shadow per case, including zero or negative changes. Count summary text in the shadow. Report the local assessment separately; it was never sent. These are **not** token savings, cache hits, cost or observed model answers.

| Finding | Decision |
| --- | --- |
| A case is blocked, an unedited control fails, the bad summary passes, unrelated content changes or the call budget differs | Stop. Fix the fixture or comparison before interpreting results. |
| A scored shadow (not the negative control) loses required evidence or overstates a conclusion | Keep the original. Document the miss, revise the rule and rerun all cases under a new run ID. |
| All three pass but the noisy report does not shrink | Inconclusive. Do not add machinery to production. |
| 3/3 controls and 3/3 shadows pass, the negative control fails as intended, and the noisy report shrinks | The measurement works on these examples. Propose a separate model-judgment trial, not automatic editing. |

Publish a short findings note with the revision, reproduction command, counts and denominators, per-case byte differences, mistakes, limitations and next decision. Fixed assessments test the checker, not foresight. A human who knows the key is not a blind assessor.

**Next question, only with separate scope and budget approval:** Can a model make the prediction during its next ordinary action and answer equally well from the smaller view? Use unseen cases, fresh matched sessions, alternate order and blind scoring. Count unsupported claims, rediscovery, corrections, assessment overhead, cache usage and time per correct task. Keep recipe retrieval and cross-session memory out of that comparison.
