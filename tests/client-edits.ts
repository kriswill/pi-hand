import { messageText } from "./fixture.ts";
import { required } from "./required.ts";
// Drive the actual standalone executable and Pi through an isolated tmux server.
import assert from "node:assert/strict";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { configure, fixture, requests } from "./fixture.ts";

import {
  present,
  home,
  cwd,
  agent,
  client,
  tmux,
  waitFor,
  restart,
  keys,
  launch,
} from "./client-workspace.ts";
fixture.bashCall = {
  command: "sleep 5",
  description: "Wait to be interrupted",
};
keys("abort this", "Enter");
assert.match(
  await waitFor("● Running…"),
  / ├─ Wait to be interrupted\n ┆\n ● Running…/,
);
// eslint-disable-next-line no-control-regex -- Match literal terminal SGR sequences, not plain text.
const sgr = /\u001b\[[0-9;]+m/g;
const colors = () =>
  tmux("capture-pane", "-pe")
    .split("\n")
    .find((line) => line.includes("●"))
    ?.match(sgr)
    ?.join("");
const initial = colors();
assert.ok(initial, "activity should have terminal colors");
await Bun.sleep(350);
assert.ok(colors() && colors() !== initial, "activity colors should advance");
keys("/status", "Enter");
await waitFor("model calls 1 · tool calls 1");
assert.equal(requests.length, 1);
keys("Escape");
assert.ok(!(await waitFor("Interrupted after")).includes("┆"));
assert.equal(colors(), undefined);
await Bun.sleep(250);
const settled = tmux("capture-pane", "-pe");
await Bun.sleep(300);
assert.equal(
  tmux("capture-pane", "-pe"),
  settled,
  "settled viewport should stay still",
);
keys("C-d");
await waitFor("EXIT=0");
const switched = tmux("capture-pane", "-pJ");
assert.ok(
  / --resume [a-f0-9]{8}\b/.test(switched) && !switched.includes("test.jsonl"),
);
restart(launch.replace("test.jsonl", "never-saved.jsonl"));
await waitFor("fixture · off");
await waitFor("Loading session", true);
keys("/exit", "Enter");
assert.doesNotMatch(
  await waitFor("EXIT=0"),
  /--session|--resume|Ask anything|for shortcuts/,
);
requests.length = 0;
restart(launch.replace("test.jsonl", "first.jsonl"));
await waitFor("fixture · off");
await waitFor("Starting Pi", true);
keys("interrupt first turn", "Enter");
await waitFor("Running…");
keys("C-d");
await waitFor("EXIT=0");
const interruptedHint = required(
  tmux("capture-pane", "-pJ").trim().split("\n")[0],
);
assert.equal(interruptedHint, `'${client}' --session '${home}/first.jsonl'`);
assert.equal(requests.length, 1);
restart(interruptedHint);
await waitFor("interrupt first turn");
await waitFor("Loading session", true);
keys("/exit", "Enter");
await waitFor("EXIT=0");
assert.equal(requests.length, 1, "interrupted session replayed");
await configure(agent, true, 100_000, true);
for (const follow of [false, true]) {
  requests.length = 0;
  fixture.reply = "All done";
  fixture.bashCall = {
    command: "sleep 1",
    description: "Testing queued messages",
  };
  restart(follow ? launch + " --hand-telemetry" : launch);
  await waitFor("fixture · off");
  await waitFor("Starting Pi", true);
  keys("start a task", "Enter");
  await waitFor("Running…");
  const queued = follow ? "my follow up" : "my steering";
  keys(queued, follow ? "M-Enter" : "Enter");
  await waitFor("1 queued");
  await waitFor("Worked for");
  assert.ok(JSON.stringify(requests.at(-1)?.messages).includes(queued));
  for (const request of requests) {
    assert.doesNotMatch(JSON.stringify(request.tools), /sessionTitle/);
  }
  assert.ok(
    requests.every((body) =>
      messageText(required(body.messages.at(-1))).startsWith("[pi-hand: turn "),
    ),
  );
  assert.ok(
    !(await readFile(join(home, "test.jsonl"), "utf8")).includes(
      "[pi-hand: turn ",
    ),
  );
  assert.ok(
    !JSON.stringify(requests.at(-1)?.messages).includes("[pi-hand: context"),
  );
  keys("C-d");
  await waitFor("EXIT=0");
}
requests.length = 0;
fixture.bashCall = undefined;
restart(launch + " --no-hand-telemetry");
await waitFor("fixture · off");
await waitFor("Starting Pi", true);
fixture.reply = "Counters disabled";
keys("check launch opt-out", "Enter");
await waitFor("Counters disabled");
await waitFor("Worked for");
assert.equal(requests.length, 1);
assert.ok(!JSON.stringify(requests).includes("[pi-hand: turn "));
keys("C-d");
await waitFor("EXIT=0");
requests.length = 0;
restart(launch + " --tools read");
await waitFor("fixture · off");
await waitFor("Starting Pi", true);
fixture.reply = "forced reply";
keys("force test", "Enter");
await waitFor("forced reply");
await waitFor("Worked for");
keys("/hand", "Enter");
await waitFor("telemetry unavailable");
assert.equal(requests.length, 1);
assert.equal(required(requests.at(-1)).messages[0]?.content, "FIXED");
assert.ok(!JSON.stringify(requests).includes("[pi-hand: turn "));
fixture.reply = "normal reply";
keys("normal test", "Enter");
await waitFor("normal reply");
keys("/hand", "Enter");
await waitFor("telemetry per call");
assert.equal(requests.length, 2);
assert.ok(
  messageText(required(required(requests.at(-1)).messages.at(-1))).startsWith(
    "[pi-hand: turn ",
  ),
);
keys("C-d");
await waitFor("EXIT=0");
requests.length = 0;
fixture.reply = "All done";
await configure(agent, true);
restart(launch + " --tools read");
await waitFor("fixture · off");
await waitFor("Starting Pi", true);
keys("no tools task", "Enter");
await waitFor("Worked for");
assert.equal(requests[0]?.tools?.length ?? 0, 0);
keys("C-d");
await waitFor("EXIT=0");
requests.length = 0;
fixture.intro = undefined;
fixture.bashCall = {
  command: "printf ORIGINAL_MARK",
  description: "Report marker",
};
restart(launch.replace('--session "$HOME/test.jsonl"', "--no-session"));
await waitFor("fixture · off");
await waitFor("Starting Pi", true);
keys("first task", "Enter");
await waitFor("Worked for");
assert.doesNotMatch(JSON.stringify(requests[0]?.tools), /sessionTitle/);
fixture.reply = "Second task finished";
keys("second task", "Enter");
await waitFor("Second task finished");
keys("/hand context", "Enter");
const inventory = await waitFor("1 eligible");
const pair = inventory.match(/(\w+) +assistant +Bash pair/)?.[1];
assert.ok(pair);
await waitFor("Loading session", true);
keys("/hand context exclude " + pair, "Enter");
await waitFor("Type yes to confirm");
keys("yes", "Enter");
await waitFor("Context saved: exclude");
await waitFor("Loading session", true);
assert.equal(requests.length, 3);
fixture.reply = "Third task finished";
keys("third task", "Enter");
await waitFor("Third task finished");
assert.ok(!JSON.stringify(requests.at(-1)?.messages).includes("ORIGINAL_MARK"));
keys("C-o");
await waitFor("ORIGINAL_MARK");
keys("C-d");
assert.doesNotMatch(
  await waitFor("EXIT=0"),
  /--session|--resume|Ask anything|for shortcuts/,
);
requests.length = 0;
fixture.bashCall = {
  command: "printf ORIGINAL_MARK; printf %012000d 0",
  description: "Report marker",
};
fixture.reply = "Ready for review";
restart(
  launch.replace(
    '--session "$HOME/test.jsonl"',
    "--no-session --hand-pictx --hand-proposals --hand-strategy instructed",
  ),
);
await waitFor("fixture · off");
await waitFor("Starting Pi", true);
keys("sample", "Enter");
await waitFor("Ready for review");
assert.match(JSON.stringify(requests[0]?.messages[0]), /At task boundaries/);
fixture.reply = "Target available";
keys("more", "Enter");
await waitFor("Target available");
keys("/hand context", "Enter");
const target = (await waitFor("1 eligible")).match(
  /(\w+) +assistant +Bash pair/,
)?.[1];
assert.ok(target);
await waitFor("Loading session", true);
const summary = "BEGIN_MARK " + "x".repeat(480) + " END_MARK";
assert.equal(summary.length, 500);
fixture.bashCall = {
  command: `pictx summarize ${target} ${summary}`,
  description: "Suggest shorter output",
};
const resize = (width: number, height: number) =>
  tmux("resize-window", "-x", String(width), "-y", String(height));
resize(60, 14);
fixture.reply = "Cancellation checked";
fixture.repeat = requests.length + 1;
keys("suggest", "Enter");
await waitFor("Resize");
const beforeApproval = requests.length;
keys("yes", "Enter");
await Bun.sleep(150);
const clippedPane = await waitFor("Resize");
assert.ok(!clippedPane.includes("Type yes to confirm"));
assert.equal(requests.length, beforeApproval);
keys("Escape");
const cancelled = await waitFor("Cancellation checked");
assert.match(cancelled, /Context edit declined/);
assert.doesNotMatch(
  cancelled,
  /editing its own context|edited its own context/,
);
assert.ok(
  required(requests.at(-1)).messages.some(
    (m) => m.role === "tool" && m.content.includes("ORIGINAL_MARK"),
  ),
);
fixture.reply = "Approval checked";
fixture.repeat = requests.length + 1;
keys("suggest again", "Enter");
await waitFor("Resize");
resize(80, 24);
const review = await waitFor("BEGIN_MARK");
assert.match(review, /Type yes\s+to confirm/);
assert.match(review, /summary \w+ \+ \w+\?/);
for (const text of [
  "Model proposal: summary",
  target,
  "Replace output with model summary",
  "BEGIN_MARK",
  "END_MARK",
]) {
  assert.ok(review.includes(text), `Missing ${text} in ${review}`);
}
resize(60, 14);
await waitFor("Resize");
keys("yes");
resize(80, 24);
await waitFor("BEGIN_MARK");
await waitFor("Esc to cancel");
keys("yes", "Enter");
await waitFor("Approval checked");
const moving = "The model is editing its own context";
const frame = await waitFor(moving);
assert.ok(frame.includes("context ━"));
resize(32, 20);
await waitFor("Editing context");
resize(106, 46);
const landed = await waitFor("The model edited its own context");
assert.match(landed, /message tokens/);
await Bun.sleep(3700);
const settledEdit = await waitFor("The model edited its own context");
assert.equal(settledEdit.split("The model edited its own context").length, 2);
assert.doesNotMatch(settledEdit, /editing its own context/);
assert.equal(settledEdit.match(/context [━─]+/g)?.length, 1, settledEdit);
await Bun.sleep(200);
assert.equal(tmux("capture-pane", "-p"), settledEdit);
fixture.bashCall = undefined;
assert.ok(
  required(requests.at(-1)).messages.some(
    (m) => m.content === "[Model summary of Bash output] " + summary,
  ),
);
resize(106, 46);
keys("C-d");
await waitFor("EXIT=0");
// A previous checkpoint must not disable the live automatic-edit meter.
const compacted = join(home, "compacted.jsonl");
const checkpointLaunch = launch.replace("test.jsonl", "compacted.jsonl");
restart(checkpointLaunch);
await waitFor("fixture · off");
await waitFor("Starting Pi", true);
fixture.reply = "Checkpoint seed complete";
keys("before checkpoint", "Enter");
await waitFor("Checkpoint seed complete");
keys("C-d");
await waitFor("EXIT=0");
SessionManager.open(compacted, home, cwd).appendCompaction(
  "CHECKPOINT_MARK",
  null,
  80_000,
);
requests.length = 0;
fixture.repeat = undefined;
restart(checkpointLaunch);
await waitFor("fixture · off");
await waitFor("Starting Pi", true);
fixture.bashCall = {
  command: "printf OLD_LOG; printf %012000d 0",
  description: "Read stale log",
};
fixture.reply = "Post-checkpoint log seeded";
keys("seed", "Enter");
await waitFor("Post-checkpoint log seeded");
fixture.reply = "Next task started";
keys("continue", "Enter");
await waitFor("Next task started");
keys("/hand context", "Enter");
const id = (await waitFor("1 eligible")).match(
  /(\w+) +assistant +Bash pair/,
)?.[1];
assert.ok(id);
assert.match(JSON.stringify(required(requests.at(-1)).messages), /OLD_LOG/);
fixture.bashCall = {
  command: `pictx exclude ${id}`,
  description: "Retire stale log",
};
fixture.repeat = requests.length + 1;
fixture.reply = "Automatic cleanup done";
keys("clean up", "Enter");
const automatic = await waitFor(moving);
assert.match(automatic, /context ━/);
await waitFor("Automatic cleanup done");
const wire = JSON.stringify(required(requests.at(-1)).messages);
assert.match(wire, /CHECKPOINT_MARK/);
assert.match(wire, /Applied: exclude .*automatic/);
assert.doesNotMatch(wire, /OLD_LOG|pi-hand:edit-v1|editing its own context/);
assert.match(
  await waitFor("The model edited its own context"),
  /message tokens/,
);
fixture.repeat = undefined;
fixture.bashCall = undefined;
keys("C-d");
await waitFor("EXIT=0");
// A batch is one fully visible input, never an approval via ordinary yes/digest text.
requests.length = 0;
const savedBatch = launch.replace("test.jsonl", "batch.jsonl");
restart(savedBatch + " --hand-pictx --hand-proposals --hand-batch");
await waitFor("fixture · off");
await waitFor("Starting Pi", true);
fixture.sequence = ["ALPHA", "BETA"].map((name) => ({
  command: `printf ${name}`,
  description: `Read ${name}`,
}));
fixture.repeat = 2;
fixture.reply = "Batch seeded";
keys("build", "Enter");
await waitFor("Batch seeded");
fixture.sequence = undefined;
fixture.reply = "Batch now eligible";
keys("next", "Enter");
await waitFor("Batch now eligible");
keys("/hand context", "Enter");
const list = await waitFor("2 eligible");
const ids = [...list.matchAll(/(\w+) +assistant +Bash pair/g)].map((m) =>
  required(m[1]),
);
assert.equal(ids.length, 2);
await waitFor("Loading session", true);
fixture.bashCall = {
  command: "pictx exclude " + ids.join(" "),
  description: "Review as a group",
};

for (const choice of ["Escape", "yes:forged", "yes"]) {
  fixture.reply = `Batch handled ${choice}!`;
  fixture.repeat = requests.length + 1;
  resize(36, 9);
  keys("group", "Enter");
  await waitFor("Resize");
  const before = requests.length;
  keys("yes", "Enter");
  await Bun.sleep(150);
  assert.equal(requests.length, before);
  if (choice === "Escape") {
    keys("Escape");
    resize(106, 46);
  } else {
    resize(106, 46);
    const preview = await waitFor("Omit ALL 2");
    for (const value of [
      ...ids,
      "Read ALPHA",
      "Read BETA",
      "original output bytes",
      "Type yes to confirm",
    ]) {
      assert.ok(preview.includes(value));
    }
    keys(choice, "Enter");
  }
  await waitFor(fixture.reply);
  assert.equal(present(), choice === "yes" ? 0 : 2);
}
keys("C-d");
await waitFor("EXIT=0");
restart(savedBatch + " --hand-read-only");
await waitFor("Batch handled yes!");
await waitFor("Loading session", true);
keys(`/hand context restore ${ids[0]}`, "Enter");
await waitFor("Restore ALL 2");
keys("yes", "Enter");
await waitFor("Context saved: batch restore");
await waitFor("Loading session", true);
fixture.reply = "Whole batch restored";
keys("verify", "Enter");
await waitFor("Whole batch restored");
assert.equal(present(), 2);
keys("C-d");
await waitFor("EXIT=0");
fixture.repeat = undefined;
fixture.bashCall = undefined;
export { moving, switched };

export { resize };
