// How each compaction ends, in the real client with real Pi: one true line,
// no work left on screen, and every waiting prompt sent once.
//   bun tests/client-outcomes.ts [CASE]
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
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
  paste,
  restart,
  terminal,
  waitFor,
} from "./client-workspace.ts";

const veto = join(home, "veto");
// While this exists, no run gets past its preparation.
const slow = join(home, "slow");
const preparing = join(home, "preparing");
const filler = (mark: string) => `${mark} ${"word ".repeat(100)}`;
const count = (text: string) => terminal.screen().split(text).length - 1;
const work = /(?:Compacting|Thinking|Writing|Running|Retrying[^\n]*)…/u;
const compacted =
  /Context compacted · [\d,]+ tokens before · about [\d,]+ after \(Pi’s estimate\)/gu;
async function until(done: () => boolean, label: string) {
  for (let i = 0; i < 400 && !done(); i++) {
    await Bun.sleep(20);
  }
  assert.ok(done(), `${label}\n${terminal.screen()}`);
}
const settings = (more: object = {}) =>
  writeFile(
    join(agent, "settings.json"),
    JSON.stringify({
      compaction: { enabled: true, keepRecentTokens: 50, ...more },
    }),
  );
let files = 0;
let file = "";
async function open(flags = "") {
  file = join(home, `outcome-${++files}.jsonl`);
  restart(
    `"$CLIENT" --provider localtest --model fixture --no-mcp ${flags} --session "${file}"`,
  );
  await terminal.ready();
}
async function say(text: string) {
  const next = prompts.length + 1;
  keys(text, "Enter");
  await waitFor(`REPLY-${next}`);
  await rest();
}
// Pi is idle and so is the screen, and it stays that way.
async function rest() {
  await waitFor("? for shortcuts");
  await waitFor(work, true);
  const { length } = prompts;
  await Bun.sleep(250);
  assert.doesNotMatch(terminal.screen(), work);
  assert.equal(prompts.length, length, "nothing more goes out");
}
// Exactly these lines about compactions, each once.
function lines(expected: {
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
async function checkpoints(expected: number) {
  const saved = await readFile(file, "utf8");
  assert.equal(saved.split('"type":"compaction"').length - 1, expected);
}
// A reply that fills the context. Its compaction waits, with a follow-up and a
// draft typed meanwhile.
async function filled() {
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
// The model refuses a short prompt, and Pi asks for a summary. The refusals go
// on for as long as the text is in the conversation.
async function overflowing(text: string) {
  await say(filler("ALPHA"));
  await say(filler("GAMMA"));
  model.overflow = text;
  const release = hold("summary");
  keys("BETA", "Enter");
  await until(() => summaries.length > 0, "a summary request");
  await waitFor("Compacting…");
  return release;
}
async function manual() {
  await say(filler("ALPHA"));
  await say(filler("BETA"));
  const release = hold("summary");
  keys("/compact", "Enter");
  return release;
}
async function meanwhile() {
  await waitFor("Compacting…");
  keys("NEXT", "M-Enter");
  await waitFor("[1 queued here] · held · Pi is compacting");
  keys("DRAFT");
}
// The follow-up went out once, and the draft did not.
async function delivered() {
  await until(() => sent("NEXT") === 1, "the follow-up");
  await rest();
  assert.equal(sent("NEXT"), 1);
  assert.equal(required(prompts.at(-1)).wire.split("NEXT").length, 2);
  assert.equal(count("queued"), 0);
  assert.match(terminal.screen(), /› DRAFT/u);
  assert.equal(sent("DRAFT"), 0);
}
// Pi goes on with the follow-up, so the screen must not look idle.
async function continues(release: () => void) {
  const answer = hold("reply");
  release();
  await until(() => sent("NEXT") === 1, "the follow-up");
  assert.match(terminal.screen(), work);
  answer();
}
// Nothing went out by itself. The next prompt takes the waiting one along.
async function waits() {
  await waitFor("wait for your next prompt");
  await rest();
  lines({ cancelled: 1 });
  await checkpoints(0);
  assert.equal(sent("NEXT"), 0);
  assert.match(terminal.screen(), /› DRAFT/u);
  keys("Enter");
  await until(() => sent("NEXT") === 1, "the follow-up");
  await rest();
  assert.equal(required(prompts.at(-1)).wire.split("NEXT").length, 2);
  assert.equal(required(prompts.at(-1)).wire.split("DRAFT").length, 2);
}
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

const cases: Record<string, () => Promise<void>> = {
  async "automatic success"() {
    await open();
    await continues(await filled());
    await delivered();
    lines({ done: 1 });
    await checkpoints(1);
  },
  async "automatic success, then the refused prompt again"() {
    await open();
    const release = await overflowing("ALPHA");
    const answer = hold("reply");
    release();
    await until(() => sent("BETA") === 2, "Pi's own retry");
    assert.match(terminal.screen(), work);
    answer();
    await waitFor("REPLY-4");
    await rest();
    lines({ done: 1 });
    assert.equal(sent("BETA"), 2);
  },
  async "automatic failure"() {
    await open();
    const release = await filled();
    model.fails = true;
    await continues(release);
    await delivered();
    lines({ error: "Auto-compaction failed:" });
    await checkpoints(0);
  },
  async "automatic, cancelled"() {
    await open();
    const release = await filled();
    keys("Escape");
    await waitFor("Compaction cancelled");
    release();
    await waits();
  },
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
  async "automatic, vetoed"() {
    await writeFile(veto, "");
    await open();
    await say(filler("ALPHA"));
    const answer = hold("reply");
    model.tokens = 95_000;
    keys(filler("BETA"), "Enter");
    await until(() => prompts.length === 2, "the prompt");
    model.tokens = 60_000;
    keys("NEXT", "M-Enter");
    await waitFor("[1 queued]");
    keys("DRAFT");
    answer();
    await delivered();
    lines({ cancelled: 1 });
    assert.equal(summaries.length, 0);
  },
  async "a second overflow"() {
    await open();
    // Still too long after the summary, which leaves this prompt as it is.
    const release = await overflowing("BETA");
    keys("DRAFT");
    release();
    await waitFor("Context overflow recovery failed after one");
    await rest();
    lines({ done: 1, error: "Context overflow recovery failed after one" });
    assert.equal(sent("BETA"), 2, "one retry");
    assert.match(terminal.screen(), /› DRAFT/u);
    keys("C-a", "\u000b", "/compact", "Enter");
    await waitFor(
      /Compaction failed: |Already compacted|(?:compacted ·[^]*){2}/u,
    );
    await rest();
    model.overflow = "";
    await say("USABLE");
  },
  async "a second overflow with a follow-up"() {
    await open();
    const release = await overflowing("BETA");
    keys("NEXT", "M-Enter");
    await waitFor("[1 queued]");
    keys("DRAFT");
    release();
    await until(() => sent("NEXT") === 1, "the follow-up");
    await rest();
    assert.equal(sent("NEXT"), 1);
    assert.equal(count("queued"), 0);
    assert.match(terminal.screen(), /› DRAFT/u);
  },
  async "manual success"() {
    await open();
    const release = await manual();
    await meanwhile();
    await continues(release);
    await delivered();
    lines({ done: 1 });
    await checkpoints(1);
  },
  async "manual failure"() {
    await open();
    const release = await manual();
    await meanwhile();
    model.fails = true;
    await continues(release);
    await delivered();
    lines({ error: "Compaction failed:" });
    await checkpoints(0);
  },
  async "manual, cancelled"() {
    await open();
    const release = await manual();
    await meanwhile();
    keys("Escape");
    await waitFor("Compaction cancelled");
    release();
    await waits();
  },
  async "manual, vetoed"() {
    await writeFile(veto, "");
    await open();
    await manual();
    await waitFor("Compaction cancelled");
    await rest();
    lines({ cancelled: 1 });
    assert.equal(summaries.length, 0);
    await rm(veto);
    keys("/compact", "Enter");
    await until(() => summaries.length === 1, "a second /compact");
  },
};
// The editable context keeps every prompt, and refuses to compact or to go on
// when they alone do not fit.
const small = 8192;
async function crowded(flags: string) {
  await configure(agent, false, small);
  await settings({ reserveTokens: 1000 });
  model.tokens = 100;
  await open(flags);
  await say("ALPHA");
  paste(`BIG ${"word ".repeat(6200)}`);
  keys("Enter");
}
Object.assign(cases, {
  async "pictx, vetoed by its guard"() {
    await crowded("--hand-pictx");
    await waitFor("Context stopped: protected input exceeds");
    await rest();
    const { length } = prompts;
    keys("AGAIN", "Enter");
    await waitFor("Compaction cancelled");
    await rest();
    lines({ cancelled: 1 });
    assert.equal(prompts.length, length, "the guard stopped the run");
    await checkpoints(0);
  },
  async "the same without pictx"() {
    await crowded("");
    await waitFor("REPLY-2");
    await rest();
    assert.equal(count("Context stopped"), 0);
    assert.equal(count("Compaction cancelled"), 0);
  },
} satisfies typeof cases);

const seconds = 25;
async function play(name: string) {
  reset();
  for (const mark of [veto, slow, preparing]) {
    await rm(mark, { force: true });
  }
  await configure(agent);
  await settings();
  const { promise, reject } = Promise.withResolvers<never>();
  const timer = setTimeout(
    () => reject(Error(`Over ${seconds} seconds`)),
    seconds * 1000,
  );
  try {
    await Promise.race([required(cases[name])(), promise]);
    console.log(`OUTCOME ok    ${name}`);
    return true;
  } catch (error) {
    console.error(`OUTCOME FAIL  ${name}\n${String(error)}`);
    return false;
  } finally {
    clearTimeout(timer);
    terminal.close();
  }
}
const [only] = process.argv.slice(2);
try {
  await mkdir(cwd);
  await mkdir(join(agent, "extensions"), { recursive: true });
  await writeFile(join(agent, "trust.json"), JSON.stringify({ [cwd]: true }));
  await writeFile(
    join(agent, "extensions/veto.ts"),
    `import { existsSync, writeFileSync } from "node:fs";
export default (pi) => {
  pi.on("session_before_compact", () =>
    existsSync(${JSON.stringify(veto)}) ? { cancel: true } : undefined);
  pi.on("before_agent_start", async () => {
    while (existsSync(${JSON.stringify(slow)})) {
      writeFileSync(${JSON.stringify(preparing)}, "");
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  });
  pi.registerCommand("go", {
    description: "Start a run",
    handler: async () => pi.sendUserMessage("EXTENSION_RUN"),
  });
};`,
  );
  assert.ok(!existsSync(veto));
  let failed = 0;
  for (const name of only ? [only] : Object.keys(cases)) {
    failed += (await play(name)) ? 0 : 1;
  }
  assert.equal(failed, 0, `${failed} outcomes failed`);
} finally {
  terminal.close();
  await server.stop(true);
  await rm(home, { recursive: true, force: true });
}
