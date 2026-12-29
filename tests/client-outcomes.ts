// How each compaction ends, in the real client with real Pi: one true line,
// no work left on screen, and every waiting prompt sent once.
//   bun tests/client-outcomes.ts [CASE]
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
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
  slow,
  preparing,
  filler,
  count,
  work,
  until,
  settings,
  open,
  say,
  rest,
  lines,
  checkpoints,
  filled,
  manual,
} from "./client-outcome.ts";
import { stopCases } from "./client-stops.ts";
import {
  agent,
  cwd,
  home,
  keys,
  paste,
  terminal,
  waitFor,
} from "./client-workspace.ts";

const veto = join(home, "veto");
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
    const failure = "Context overflow recovery failed after one";
    lines({ done: 1, error: failure });
    const screen = terminal.screen();
    assert.ok(
      screen.indexOf("Context compacted") < screen.indexOf(failure),
      screen,
    );
    assert.equal(sent("NEXT"), 1);
    assert.equal(count("queued"), 0);
    assert.match(screen, /› DRAFT/u);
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
Object.assign(cases, stopCases);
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
  pi.on("input", ({ text }) =>
    text === "HANDLED" ? { action: "handled" } : undefined);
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
