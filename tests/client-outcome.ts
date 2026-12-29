// What the cases of client-outcomes.ts and client-stops.ts share.
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { hold, model, prompts, summaries } from "./compact-model.ts";
import {
  agent,
  home,
  keys,
  restart,
  terminal,
  waitFor,
} from "./client-workspace.ts";

// While this exists, no run gets past its preparation.
export const slow = join(home, "slow");
export const preparing = join(home, "preparing");
export const filler = (mark: string) => `${mark} ${"word ".repeat(100)}`;
export const count = (text: string) => terminal.screen().split(text).length - 1;
export const work = /(?:Compacting|Thinking|Writing|Running|Retrying[^\n]*)…/u;
export const compacted =
  /Context compacted · [\d,]+ tokens before · about [\d,]+ after \(Pi’s estimate\)/gu;
export async function until(done: () => boolean, label: string) {
  for (let i = 0; i < 400 && !done(); i++) {
    await Bun.sleep(20);
  }
  assert.ok(done(), `${label}\n${terminal.screen()}`);
}
export const settings = (more: object = {}) =>
  writeFile(
    join(agent, "settings.json"),
    JSON.stringify({
      compaction: { enabled: true, keepRecentTokens: 50, ...more },
    }),
  );
let files = 0;
let file = "";
export async function open(flags = "") {
  file = join(home, `outcome-${++files}.jsonl`);
  restart(
    `"$CLIENT" --provider localtest --model fixture --no-mcp ${flags} --session "${file}"`,
  );
  await terminal.ready();
}
export async function say(text: string) {
  const next = prompts.length + 1;
  keys(text, "Enter");
  await waitFor(`REPLY-${next}`);
  await rest();
}
// Pi is idle and so is the screen, and it stays that way.
export async function rest() {
  await waitFor("? for shortcuts");
  await waitFor(work, true);
  const { length } = prompts;
  await Bun.sleep(250);
  assert.doesNotMatch(terminal.screen(), work);
  assert.equal(prompts.length, length, "nothing more goes out");
}
// Exactly these lines about compactions, each once.
export function lines(expected: {
  done?: number;
  cancelled?: number;
  error?: string;
}) {
  const screen = terminal.screen();
  assert.equal(
    Array.from(screen.matchAll(compacted)).length,
    expected.done ?? 0,
    screen,
  );
  assert.equal(count("Compaction cancelled"), expected.cancelled ?? 0, screen);
  const failures = screen.match(/ompaction failed:|recovery failed/gu) ?? [];
  assert.equal(failures.length, expected.error ? 1 : 0, screen);
  assert.equal(count("×2"), 0, screen);
  if (expected.error) {
    assert.equal(count(expected.error), 1, screen);
  }
}
export async function checkpoints(expected: number) {
  const saved = await readFile(file, "utf8");
  assert.equal(saved.split('"type":"compaction"').length - 1, expected);
}
// A reply that fills the context. Its compaction waits, with a follow-up and a
// draft typed meanwhile.
export async function filled() {
  await say(filler("ALPHA"));
  const release = hold("summary");
  model.tokens = 95_000;
  keys(filler("BETA"), "Enter");
  await until(() => summaries.length === 1, "a summary request");
  model.tokens = 60_000;
  await waitFor("Compacting…");
  keys("NEXT", "M-Enter");
  await waitFor("[1 queued]");
  keys("DRAFT");
  return release;
}
export async function manual() {
  await say(filler("ALPHA"));
  await say(filler("BETA"));
  const release = hold("summary");
  keys("/compact", "Enter");
  return release;
}
