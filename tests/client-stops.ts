// The cases of client-outcomes.ts about a Stop, and about a run that is being
// prepared: nothing that waits goes out before the user's next prompt.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { rm, writeFile } from "node:fs/promises";
import { hold, model, sent, summaries } from "./compact-model.ts";
import {
  slow,
  preparing,
  filler,
  count,
  until,
  open,
  say,
  rest,
  lines,
  filled,
  manual,
} from "./client-outcome.ts";
import { keys, terminal, waitFor } from "./client-workspace.ts";

// The context is still full, so Pi compacts before the run of the next prompt.
// A Stop there cancels that prompt and holds the others until one more.
async function stoppedAgain(held: ReadonlyArray<string>) {
  const { length } = summaries;
  const stops = count("Compaction cancelled");
  const release = hold("summary");
  keys("GO", "Enter");
  await until(() => summaries.length > length, "a summary before the run");
  await waitFor("Compacting…");
  keys("Escape");
  await until(() => count("Compaction cancelled") > stops, "another Stop");
  release();
  await rest();
  assert.deepEqual(
    held.map(sent),
    held.map(() => 0),
  );
  assert.match(terminal.screen(), /queued here\] · wait for your next prompt/u);
  keys("LAST", "Enter");
  await until(() => held.every((text) => sent(text) === 1), "what waited");
  await rest();
  assert.equal(sent("LAST"), 1);
  assert.deepEqual(
    held.map(sent),
    held.map(() => 1),
  );
  assert.equal(count("queued"), 0);
}
// OLD waits for the next prompt, which is sent during another compaction.
async function stoppedThen(next: string) {
  await open();
  let release = await manual();
  await waitFor("Compacting…");
  keys("OLD", "Enter");
  await waitFor("[1 queued here]");
  keys("Escape");
  await waitFor("Compaction cancelled");
  release();
  await waitFor("wait for your next prompt");
  await rest();
  release = hold("summary");
  keys("/compact", "Enter");
  await until(() => summaries.length === 2, "a second /compact");
  keys(next, "Enter");
  await Bun.sleep(250);
  return release;
}
async function oldStays() {
  await rest();
  assert.equal(sent("OLD"), 0);
  assert.match(
    terminal.screen(),
    /1 queued here\] · wait for your next prompt/u,
  );
}
async function oldFollows() {
  keys("LAST", "Enter");
  await until(() => sent("OLD") === 1, "what waited");
  await rest();
  assert.equal(sent("LAST"), 1);
  assert.equal(sent("OLD"), 1);
}

export const stopCases: Record<string, () => Promise<void>> = {
  async "a held prompt, and a Stop before the next run"() {
    await open();
    await say(filler("ALPHA"));
    let release = hold("summary");
    model.tokens = 95_000;
    keys(filler("BETA"), "Enter");
    await until(() => summaries.length === 1, "a summary request");
    model.tokens = 60_000;
    await waitFor("Compacting…");
    keys("Escape");
    await waitFor("Compaction cancelled");
    release();
    await rest();
    release = hold("summary");
    keys("/compact", "Enter");
    await until(() => summaries.length === 2, "the summary of /compact");
    keys("HELD", "Enter");
    await waitFor("[1 queued here]");
    keys("Escape");
    await until(() => count("Compaction cancelled") === 2, "the first Stop");
    release();
    await waitFor("wait for your next prompt");
    await rest();
    await stoppedAgain(["HELD"]);
  },
  async "follow-ups taken back, and a Stop before the next run"() {
    await open();
    const release = await filled();
    keys("C-a", "\u000b", "THEN", "M-Enter");
    await waitFor("[2 queued]");
    keys("Escape");
    await waitFor("Compaction cancelled");
    release();
    await waitFor("wait for your next prompt");
    await rest();
    keys("Up");
    await waitFor("⠿ #1");
    keys("Escape");
    await waitFor("[2 queued here] · wait for your next prompt");
    await stoppedAgain(["NEXT", "THEN"]);
  },
  async "after a Stop, a next prompt that an extension handles"() {
    const release = await stoppedThen("HANDLED");
    release();
    await waitFor("Context compacted");
    await oldStays();
    assert.match(terminal.screen(), /› HANDLED/u);
    keys("Enter");
    await waitFor("› HANDLED", true);
    await oldStays();
    assert.equal(sent("HANDLED"), 0);
    await oldFollows();
  },
  async "after a Stop, a next prompt that is deleted"() {
    const release = await stoppedThen("LEAD");
    await waitFor("Not queued · Pi is compacting");
    assert.match(terminal.screen(), /› LEAD/u);
    keys("C-a", "\u000b");
    release();
    await waitFor("Context compacted");
    await oldStays();
    await oldFollows();
    assert.equal(sent("LEAD"), 0);
  },
  async "a prompt that waits for the compaction before its run"() {
    await open();
    await say(filler("ALPHA"));
    model.tokens = 95_000;
    model.fails = true;
    keys(filler("BETA"), "Enter");
    await waitFor("Auto-compaction failed:");
    await rest();
    model.tokens = 60_000;
    model.fails = false;
    const release = hold("summary");
    keys("MY_NEXT", "Enter");
    await until(() => summaries.length === 2, "the compaction before it");
    await waitFor("Compacting…");
    assert.equal(count("Write the next prompt"), 0);
    assert.equal(count("enter queues a message"), 0);
    keys("EXTRA");
    await waitFor("› EXTRA");
    assert.equal(count("enter queues a message"), 0);
    keys("Enter");
    await waitFor("Pi is busy preparing the session");
    release();
    await until(() => sent("MY_NEXT") === 1, "the prompt");
    await rest();
    assert.equal(sent("EXTRA"), 0);
    assert.match(terminal.screen(), /› EXTRA/u);
  },
  async "an extension's run that is being prepared"() {
    await open();
    await say(filler("ALPHA"));
    await say(filler("BETA"));
    await writeFile(slow, "");
    keys("/go", "Enter");
    await until(() => existsSync(preparing), "the preparation");
    await rest();
    keys("/compact", "Enter");
    await waitFor("Before compacting: wait for run.");
    assert.match(terminal.screen(), /› \/compact/u);
    await rm(slow);
    await waitFor("REPLY-3");
    await until(() => count("Worked for") === 3, "the end of that run");
    assert.equal(sent("EXTENSION_RUN"), 1);
    assert.equal(summaries.length, 0);
    keys("Enter");
    await waitFor("Context compacted");
    await rest();
    lines({ done: 1 });
  },
};
