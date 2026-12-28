import assert from "node:assert/strict";
import { mkdtemp, readdir, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { configure, fixture, requests, server } from "./fixture.ts";
import { terminalDriver } from "./terminal-driver.ts";
import { required } from "./required.ts";
const root = resolve(import.meta.dir, "..");
const home = await mkdtemp(join(tmpdir(), "drive-test-"));
const agent = join(home, "agent");
const t = terminalDriver(
  root,
  {
    HOME: home,
    TMPDIR: home,
    PATH: process.env.PATH,
    PI_OFFLINE: "1",
    PI_CODING_AGENT_DIR: agent,
    SHELL: "bash",
    LANG: "C.UTF-8",
  },
  15_000,
);
try {
  await mkdir(agent);
  await configure(agent);
  await writeFile(join(agent, "trust.json"), JSON.stringify({ [root]: true }));
  t.start([
    process.execPath,
    "start",
    "--no-extensions",
    "--no-mcp",
    "--session",
    join(home, "test.jsonl"),
    "--provider",
    "localtest",
    "--model",
    "fixture",
  ]);
  await t.ready();
  const outside = join(home, "synthetic");
  await mkdir(outside);
  await writeFile(join(outside, "SYNTHETIC_PRIVATE_FILENAME_42"), "");
  const steps = [
    { present: true },
    { submit: "Synthetic prompt" },
    { wait: "Offline fixture reply." },
    { type: "/" },
    { key: "Escape" },
    { key: "Backspace" },
    { submit: "/context" },
    { wait: "[All]" },
    { click: "b Hive" },
    { wait: "Working heat" },
    {
      note: {
        text: "Each cell represents one entry.",
        target: "Working heat",
      },
    },
    { ask: { text: "Which layout?", choices: ["Stacked", "Side by side"] } },
    { ask: { text: "What should change?" } },
    { ask: { text: "Any other suggestions?" } },
    { resize: [80, 25] },
    { key: "Escape" },
    { key: "Escape" },
    { submit: "!echo never" },
    { wait: "Command unavailable" },
    ...(Bun.which("magick")
      ? [
          { screenshot: true },
          { screenshot: "presentation" },
          { screenshot: "question" },
        ]
      : []),
    { type: `look ${outside}/` },
    { key: "Tab" },
    { observe: true },
    { key: "Clear" },
    { submit: "/quit" },
    { observe: true },
  ];
  fixture.sequence = steps.map((step) => ({
    command: `pi-hand:drive ${JSON.stringify(step)}`,
    description: "Exercise isolated terminal",
  }));
  fixture.repeat = steps.length;
  fixture.reply = "DONE TESTING DRIVER";
  t.keys("test driver", "Enter", "PRESERVED_DRAFT");
  await t.waitFor("LIVE · Offline");
  t.keys("?");
  await t.waitFor("Esc hides the demo");
  t.keys("?");
  await t.waitFor("Click b Hive");
  await t.waitFor("◉");
  await t.waitFor("Working heat");
  const annotated = await t.waitFor("Each cell represents one entry.");
  assert.match(
    annotated,
    /Working heat[\s\S]*LIVE · Offline[\s\S]*▌ Each cell[\s\S]*fixture · off[\s\S]*context/,
  );
  const border = required(
    annotated.split("\n").find((row) => row.includes("╭──")),
  );
  assert.equal(border.indexOf("╭"), 0);
  assert.equal(border.indexOf("╮"), 105);
  assert.doesNotMatch(
    annotated,
    /PRESERVED_DRAFT|test driver|Exercise isolated terminal|Write to the model|dev reload/,
  );
  await t.waitFor("Which layout?");
  t.resize(78, 34);
  const stacked = await t.waitFor("╭" + "─".repeat(76) + "╮");
  assert.match(stacked, /Which layout\?[\s\S]*Side by side/);
  t.resize(108, 125);
  await t.waitFor("╭" + "─".repeat(106) + "╮");
  await t.click("Side by side");
  await t.waitFor("› 2. Side by side");
  t.keys("Enter");
  await t.waitFor("What should change?");
  t.keys("Wider preview", "Enter");
  await t.waitFor("Any other suggestions?");
  t.keys("discard this", "Escape");
  assert.doesNotMatch(
    await t.waitFor("Resize to 80×25"),
    /Each cell represents/,
  );
  await t.waitFor(fixture.reply);
  await t.waitFor("PRESERVED_DRAFT");
  assert.match(
    JSON.stringify(required(requests[0]).messages[0]),
    /pi-hand:drive/,
  );
  assert.match(
    JSON.stringify(required(requests[3]).messages.at(-1)),
    /Offline fixture reply/,
  );
  assert.match(
    JSON.stringify(required(requests[8]).messages.at(-1)),
    /Synthetic prompt/,
  );
  assert.match(
    JSON.stringify(required(requests[10]).messages.at(-1)),
    /Working heat/,
  );
  assert.match(
    JSON.stringify(required(requests[19]).messages.at(-1)),
    /Command unavailable/,
  );
  for (const [i, expected] of [
    "User feedback: Side by side",
    "User feedback: Wider preview",
    "Feedback skipped.",
  ].entries()) {
    assert.ok(
      JSON.stringify(required(requests[12 + i]).messages.at(-1)).includes(
        expected,
      ),
      expected,
    );
  }
  assert.doesNotMatch(
    JSON.stringify(requests),
    /SYNTHETIC_PRIVATE_FILENAME_42/,
  );
  assert.match(
    JSON.stringify(required(requests.at(-2)).messages.at(-1)),
    /Guest exited\./,
  );
  assert.match(
    JSON.stringify(required(requests.at(-1)).messages.at(-1)),
    /Start with pi-hand:drive/,
  );
  assert.doesNotMatch(JSON.stringify(requests), /discard this|PRESERVED_DRAFT/);
  if (Bun.which("magick")) {
    for (const index of [21, 22]) {
      const response = JSON.stringify(
        required(requests.at(index)).messages.slice(-2),
      );
      assert.match(response, /Presentation · 108×125/);
      assert.match(response, /data:image\/(?:png|jpeg);base64,/);
    }
    assert.ok(
      JSON.stringify(required(requests.at(-1))).includes(
        "data:image/png;base64,",
      ),
      "missing screenshot on wire",
    );
  }
  await assertClean();
  requests.length = 0;
  fixture.sequence = [{ start: true }, { stop: true }].map((step) => ({
    command: `pi-hand:drive ${JSON.stringify(step)}`,
    description: "Restart guest",
  }));
  fixture.repeat = 2;
  fixture.reply = "Restart verified";
  t.keys("C-c", "restart driver", "Enter");
  await t.waitFor(fixture.reply);
  assert.match(
    JSON.stringify(required(requests[1]).messages.at(-1)),
    /fixture · off/,
  );
  assert.match(
    JSON.stringify(required(requests[2]).messages.at(-1)),
    /Driver stopped/,
  );
  await assertClean();
  await resumeAndInterrupt();
  console.log(
    "Development driver: resize, footer, feedback, draft isolation, clicks, restricted commands and teardown passed.",
  );
} finally {
  t.close();
  await server.stop(true);
  await rm(home, { recursive: true, force: true });
}

async function assertClean() {
  for (let i = 0; i < 40; i++) {
    if (!(await readdir(home)).some((name) => name.startsWith("hand-drive-"))) {
      return;
    }
    await Bun.sleep(50);
  }
  assert.fail("Guest directory not removed");
}

function sequence(actions: Array<object>) {
  requests.length = 0;
  fixture.sequence = actions.map((step) => ({
    command: `pi-hand:drive ${JSON.stringify(step)}`,
    description: "Exercise live feedback",
  }));
  fixture.repeat = actions.length;
}
async function resumeAndInterrupt() {
  t.resize(106, 46);
  sequence([
    { present: true },
    { submit: "Cross turn" },
    { wait: "Offline fixture reply." },
    { submit: "/context" },
    { wait: "[All]" },
  ]);
  fixture.reply = "First turn settled";
  t.keys("start presentation", "Enter");
  await t.waitFor(fixture.reply);
  await t.waitFor("LIVE ·", true);
  t.resize(78, 34);
  sequence([
    { observe: true },
    { note: { text: "Check revived view" } },
    { ask: { text: "Interrupt this question?" } },
  ]);
  fixture.reply = "Unexpected follow-up";
  t.keys("resume presentation", "Enter", "RESTORED_PARENT_DRAFT");
  await t.waitFor("Check revived view");
  // The List names its order and largest entry on the 78-column top border.
  const label =
    "╭─ Newest · Working tokens ── Largest match · Pi ~6 · Protected ";
  await t.waitFor(label.padEnd(77, "─") + "╮");
  await t.waitFor("Interrupt this question?");
  // One frame must hold the revived session's own entries and the question.
  await t.waitFor(
    /^╭─ Newest · Working tokens .*╮\n│ ◈ Context {3}1\/2 .*Pi estimate .* · 0 edits · \d+% │\n[\s\S]*^│▌ Pi {3}Offline fixture reply\. +Protected ~6 │\n│ {2}You {2}Cross turn +Protected ~3 │\n[\s\S]*Interrupt this question\?/mu,
  );
  t.keys("NOT_SUBMITTED");
  await t.waitFor("NOT_SUBMITTED");
  t.keys("C-c");
  await t.waitFor("RESTORED_PARENT_DRAFT");
  await assertClean();
  await Bun.sleep(250);
  assert.equal(
    requests.length,
    3,
    "Ctrl+C must not request another completion",
  );
  assert.doesNotMatch(
    JSON.stringify(requests),
    /NOT_SUBMITTED|RESTORED_PARENT_DRAFT/,
  );
}
