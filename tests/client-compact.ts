// /compact in the real client with real Pi. The model is the loopback fixture.
import assert from "node:assert/strict";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  hold,
  model,
  prompts,
  reset,
  sent,
  summaries,
} from "./compact-model.ts";
import { configure, server } from "./fixture.ts";
import { required } from "./required.ts";
import {
  agent,
  cwd,
  home,
  keys,
  launch,
  png,
  restart,
  terminal,
  waitFor,
} from "./client-workspace.ts";

const count = (text: string, part: string) => text.split(part).length - 1;
async function until(done: () => boolean, label: string) {
  for (let i = 0; i < 400 && !done(); i++) {
    await Bun.sleep(20);
  }
  assert.ok(done(), `${label}\n${terminal.screen()}`);
}
const settings = (enabled: boolean) =>
  writeFile(
    join(agent, "settings.json"),
    JSON.stringify({ compaction: { enabled, keepRecentTokens: 50 } }),
  );
async function open(file: string) {
  reset();
  restart(`${launch.replace("test.jsonl", file)} --no-extensions`);
  await terminal.ready();
}
async function quit() {
  keys("/quit", "Enter");
  await waitFor("EXIT=0");
}
const filler = (mark: string) => `${mark} ${"word ".repeat(100)}`;
async function say(mark: string) {
  const next = prompts.length + 1;
  keys(filler(mark), "Enter");
  await waitFor(`REPLY-${next}`);
  await waitFor("? for shortcuts");
}
async function compactions(file: string) {
  const saved = await readFile(join(home, file), "utf8");
  return count(saved, '"type":"compaction"');
}
const done = /Context compacted · [\d,]+ tokens before · about [\d,]+ after/u;

async function succeeds() {
  await open("success.jsonl");
  keys("/compact", "Enter");
  await waitFor("Nothing to compact (session too small)");
  assert.equal(count(terminal.screen(), "Nothing to compact"), 1);
  assert.equal(summaries.length, 0);
  await say("ALPHA");
  await say("BETA");
  await waitFor(" 60%");
  // compact.test.ts holds a summary for ten minutes.
  const release = hold("summary");
  keys("/image pixel.png", "Enter");
  await waitFor("pixel.png");
  keys("/compact KEEP_THE_VALVES", "Enter");
  await waitFor("Compacting…");
  await until(() => summaries.length === 1, "a summary request");
  keys("/compact AGAIN", "Enter");
  await waitFor("Before compacting: wait for compaction.");
  assert.match(terminal.screen(), /\/compact AGAIN/u);
  keys("C-a", "\u000b", "HELD", "Enter");
  await waitFor("[1 queued here] · held · Pi is compacting");
  keys("DRAFT");
  await Bun.sleep(1000);
  assert.match(terminal.screen(), /Compacting…/u);
  assert.equal(prompts.length, 2, "the prompt waits");
  release();
  await waitFor(done);
  await waitFor("REPLY-3");
  await waitFor("? for shortcuts");
  assert.equal(count(terminal.screen(), "Context compacted"), 1);
  assert.match(terminal.screen(), /DRAFT/u);
  assert.equal(summaries.length, 1, "one summary round");
  assert.ok(required(summaries[0]).includes("KEEP_THE_VALVES"));
  assert.equal(prompts.length, 3);
  const next = required(prompts[2]).wire;
  assert.ok(next.includes("SUMMARY_MARK") && next.includes("HELD"));
  assert.ok(next.includes("data:image/png"), "the picture went with it");
  assert.ok(!next.includes("ALPHA") && !next.includes("KEEP_THE_VALVES"));
  assert.equal(await compactions("success.jsonl"), 1);
  keys("C-a", "\u000b");
  await say("GAMMA");
  await waitFor(" 60%");
  keys("/compact", "Enter");
  await until(() => summaries.length === 2, "a second summary");
  await waitFor("context ?");
  assert.ok(!required(summaries[1]).includes("KEEP_THE_VALVES"));
  keys("/compact", "Enter");
  await waitFor("Already compacted");
  assert.equal(await compactions("success.jsonl"), 2);
  await quit();
}

async function recovers() {
  await open("full.jsonl");
  await say("ALPHA");
  await say("BETA");
  // From here on this conversation is too long for the model.
  model.overflow = "ALPHA";
  for (const text of ["FIRST", "SECOND"]) {
    keys(text, "Enter");
    await until(() => sent(text) > 0, text);
    await waitFor("? for shortcuts");
  }
  await waitFor("maximum context length");
  model.fails = true;
  keys("/compact", "Enter");
  await waitFor("Synthetic summary failure");
  await waitFor("? for shortcuts");
  assert.equal(count(terminal.screen(), "Synthetic summary failure"), 1);
  assert.equal(summaries.length, 1, "no second try");
  assert.equal(await compactions("full.jsonl"), 0);
  model.fails = false;
  // Cancelled during the summary, with a prompt that then waits.
  const release = hold("summary");
  keys("/compact", "Enter");
  await until(() => summaries.length === 2, "a second summary");
  keys("Escape");
  await waitFor("Compaction cancelled");
  await waitFor("? for shortcuts");
  keys("/compact", "Enter");
  await until(() => summaries.length === 3, "a third summary");
  keys("C-c");
  await until(
    () => count(terminal.screen(), "Compaction cancelled") === 2,
    "Ctrl+C cancels",
  );
  release();
  assert.equal(await compactions("full.jsonl"), 0);
  keys("/compact", "Enter");
  await waitFor(done);
  await waitFor("? for shortcuts");
  assert.equal(await compactions("full.jsonl"), 1);
  const next = prompts.length + 1;
  keys("AFTER", "Enter");
  await waitFor(`REPLY-${next}`);
  await quit();
}

async function automatic() {
  await settings(true);
  await open("automatic.jsonl");
  await say("ALPHA");
  model.tokens = 95_000;
  keys(filler("BETA"), "Enter");
  await waitFor(done);
  await waitFor("? for shortcuts");
  assert.equal(count(terminal.screen(), "Context compacted"), 1);
  assert.equal(await compactions("automatic.jsonl"), 1);
  await quit();
}

try {
  await mkdir(cwd);
  await mkdir(agent, { recursive: true });
  await configure(agent);
  await writeFile(join(agent, "trust.json"), JSON.stringify({ [cwd]: true }));
  await writeFile(join(cwd, "pixel.png"), Buffer.from(png, "base64"));
  await settings(false);
  await succeeds();
  await recovers();
  await automatic();
  console.log(
    "Manual compaction: guidance, one round, limits, failure, cancel and held input passed.",
  );
} finally {
  terminal.close();
  await server.stop(true);
  await rm(home, { recursive: true, force: true });
}
