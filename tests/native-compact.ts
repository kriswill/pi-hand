// `/compact` in the native client on real Pi, like client-compact.ts for the TypeScript
// one: guidance, one summary, what waits meanwhile, failure, cancelling and Pi's own
// compactions. Run by scripts/blood-build.ts.
import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isolatedEnv } from "../tui/platform.ts";
import { nativeTerminal, removeFolder } from "./native-terminal.ts";
import type { NativeTerminal } from "./native-terminal.ts";
import { program } from "../dev/client-program.ts";
import { required } from "./required.ts";

const [client] = process.argv.slice(2);
if (!client) {
  throw Error("usage: native-compact.ts NATIVE_CLIENT");
}
process.env.PI_HAND_TEST_BIN = process.execPath;
const { configure, server } = await import("./fixture.ts");
const { hold, model, prompts, reset, summaries } =
  await import("./compact-model.ts");
const home = realpathSync(mkdtempSync(join(tmpdir(), "hand-compact-")));
const cwd = join(home, "project");
const agent = join(home, "agent");
const done = /Context compacted · [\d,]+ tokens before · about [\d,]+ after/u;
const count = (text: string, part: string) => text.split(part).length - 1;

const settings = (enabled: boolean) =>
  writeFileSync(
    join(agent, "settings.json"),
    JSON.stringify({ compaction: { enabled, keepRecentTokens: 50 } }),
  );
async function until(done: () => boolean, label: string) {
  for (let i = 0; i < 1000 && !done(); i++) {
    await Bun.sleep(20);
  }
  assert.ok(done(), label);
}
async function during(
  file: string,
  scene: (terminal: NativeTerminal) => Promise<void>,
) {
  reset();
  const terminal = await nativeTerminal(
    [...program(client ?? ""), "--no-mcp", "--no-extensions"].concat(
      ["--provider", "localtest", "--model", "fixture"],
      ["--session", join(home, file)],
    ),
    cwd,
    {
      ...isolatedEnv(home, agent),
      LANG: "C.UTF-8",
      PI_HAND_PI: process.execPath,
      PI_HAND_PI_ENTRY: join(
        import.meta.dir,
        "../node_modules/@earendil-works/pi-coding-agent/dist/bun/cli.js",
      ),
      PI_HAND_EXTENSION: join(import.meta.dir, "../src/standalone.ts"),
    },
    { cols: 110, rows: 40 },
  );
  try {
    await terminal.waitFor("? for shortcuts");
    await scene(terminal);
    terminal.leave();
    assert.equal(await terminal.exit(8000), 0);
  } catch (error) {
    throw Error(`${String(error)}\n${terminal.screen()}`, { cause: error });
  } finally {
    await terminal.close();
  }
}
async function enter({ keys, waitFor }: NativeTerminal, text: string) {
  keys(text);
  await waitFor(text);
  keys("Enter");
}
async function say(terminal: NativeTerminal, mark: string) {
  const next = prompts.length + 1;
  terminal.keys(`${mark} ${"word ".repeat(100)}`);
  await terminal.waitFor(mark);
  terminal.keys("Enter");
  await terminal.waitFor(`REPLY-${next}`);
  await terminal.waitFor("? for shortcuts");
}
const compactions = (file: string) =>
  count(readFileSync(join(home, file), "utf8"), '"type":"compaction"');

async function succeeds(terminal: NativeTerminal) {
  const { waitFor, screen } = terminal;
  await enter(terminal, "/compact");
  await waitFor("Nothing to compact (session too small)");
  assert.equal(count(screen(), "Nothing to compact"), 1);
  await say(terminal, "ALPHA");
  await say(terminal, "BETA");
  const release = hold("summary");
  await enter(terminal, "/compact KEEP_THE_VALVES");
  await waitFor("Compacting…");
  await until(() => summaries.length === 1, "a summary request");
  await enter(terminal, "HELD");
  await waitFor("[1 queued here] · held · Pi is compacting");
  await Bun.sleep(300);
  assert.equal(prompts.length, 2, "the prompt waits");
  release();
  await waitFor(done);
  await waitFor("REPLY-3");
  await waitFor("? for shortcuts");
  assert.equal(count(screen(), "Context compacted"), 1);
  assert.equal(summaries.length, 1, "one summary");
  assert.ok(required(summaries[0]).includes("KEEP_THE_VALVES"));
  const next = required(prompts[2]).wire;
  assert.ok(next.includes("SUMMARY_MARK") && next.includes("HELD"));
  assert.ok(!next.includes("ALPHA") && !next.includes("KEEP_THE_VALVES"));
  assert.equal(compactions("success.jsonl"), 1);
}
async function recovers(terminal: NativeTerminal) {
  const { keys, waitFor, screen } = terminal;
  await say(terminal, "ALPHA");
  await say(terminal, "BETA");
  model.fails = true;
  await enter(terminal, "/compact");
  await waitFor("Synthetic summary failure");
  await waitFor("? for shortcuts");
  assert.equal(count(screen(), "Synthetic summary failure"), 1);
  model.fails = false;
  const release = hold("summary");
  await enter(terminal, "/compact");
  await until(() => summaries.length === 2, "a second summary");
  await enter(terminal, "LATER");
  await waitFor("[1 queued here] · held · Pi is compacting");
  keys("Escape");
  await waitFor("Compaction cancelled");
  await waitFor("[1 queued here] · wait for your next prompt");
  release();
  assert.equal(compactions("recover.jsonl"), 0);
  assert.equal(prompts.length, 2, "the prompt still waits");
  await enter(terminal, "NOW");
  await waitFor("REPLY-4");
  await waitFor("? for shortcuts");
  const last = required(prompts.at(-1)).wire;
  assert.ok(last.indexOf("NOW") < last.indexOf("LATER"));
}
async function automatic(terminal: NativeTerminal) {
  await say(terminal, "ALPHA");
  model.tokens = 95_000;
  terminal.keys(`BETA ${"word ".repeat(100)}`);
  await terminal.waitFor("BETA");
  terminal.keys("Enter");
  await terminal.waitFor(done);
  await terminal.waitFor("? for shortcuts");
  assert.equal(count(terminal.screen(), "Context compacted"), 1);
  assert.equal(compactions("automatic.jsonl"), 1);
}

try {
  mkdirSync(cwd);
  mkdirSync(agent, { recursive: true });
  await configure(agent);
  settings(false);
  await during("success.jsonl", succeeds);
  await during("recover.jsonl", recovers);
  settings(true);
  await during("automatic.jsonl", automatic);
  console.log(
    "Native compaction: guidance, held prompts, failure, cancelling and Pi's own passed.",
  );
} finally {
  await server.stop(true);
  await removeFolder(home);
}
