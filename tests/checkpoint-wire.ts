import { archiveCase } from "./checkpoint-archive.ts";
import { guards, checkTail } from "./checkpoint-guards.ts";
import { field } from "../src/values.ts";
import { checkpointView } from "../dev/checkpoint-replay.ts";
// Real Pi 1.10 RPC. Every run forks the same typed synthetic session.
import assert from "node:assert/strict";
import {
  mkdtemp,
  mkdir,
  readFile,
  writeFile,
  rm,
  realpath,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  estimateTokens,
  SessionManager,
} from "@earendil-works/pi-coding-agent";
import { checkpointClient, modes } from "./checkpoint-client.ts";
import type { Mode } from "./checkpoint-client.ts";
import { kind } from "../src/context/projection.ts";
import { seed, taggedFixture } from "./checkpoint-seed.ts";
import { fixture, configure, requests, server } from "./fixture.ts";
import { png } from "./context-rpc.ts";
import { required } from "./required.ts";

import { realUsers } from "./context-probe.ts";
const home = await realpath(await mkdtemp(join(tmpdir(), "working-wire-"))),
  cwd = join(home, "project"),
  agent = join(home, "agent");
let splitBudget: number;
const client = checkpointClient(home, cwd, agent);
const open = (path: string) => SessionManager.open(path, home, cwd);
async function settings(keepRecentTokens: number) {
  await writeFile(
    join(agent, "settings.json"),
    JSON.stringify({
      compaction: { enabled: true, keepRecentTokens, reserveTokens: 768 },
    }),
  );
}
const primary = () => requests.filter((r) => r.tools?.length);
const encode = (x: unknown) => JSON.stringify(x);
const bytes = (x: unknown) => Buffer.byteLength(encode(x));
async function compare(
  base: ReturnType<typeof seed>,
  mode: Mode,
  reason: "threshold" | "overflow",
  keep: number,
) {
  const sm = open(base.path);
  const path = required(sm.createBranchedSession(required(sm.getLeafId())));
  const before = await readFile(path, "utf8");
  await settings(keep);
  requests.length = 0;
  const overflow = reason === "overflow";
  if (overflow) {
    fixture.failOnce = "overflow";
  } else {
    fixture.nextInput = 7800;
  }
  const latest =
    "LATEST " + (keep === 64 ? "word ".repeat(120) : "short") + " END";
  await client(mode, path, async (prompt) => {
    const notes = await prompt(latest);
    assert.match(
      notes,
      new RegExp(`compacted ${reason} retry=${overflow} ok=true`),
      notes,
    );
    assert.equal(primary().length, overflow ? 2 : 1);
    await prompt("AFTER");
  });
  await checkWire(path, before, mode, reason, keep, base);
}
const markers = [
  "EARLY_DROP_RAW",
  "EARLY_BRIEF_RAW",
  "EARLY_FACT",
  "TAIL_DROP_RAW",
  "TAIL_FACT",
  png,
  "LATEST",
];
async function checkWire(
  path: string,
  before: string,
  mode: Mode,
  reason: string,
  keep: number,
  base: ReturnType<typeof seed>,
) {
  const summaries = requests.filter((r) => !r.tools?.length);
  const first = required(primary()[0]),
    next = required(primary()[1]);
  const cp = required(
    open(path)
      .getBranch()
      .find((e) => e.type === "compaction"),
  );
  const summary = encode(summaries),
    after = encode(next);
  console.log(
    [
      mode,
      reason,
      keep,
      summaries.length,
      summaries.reduce((sum, r) => sum + bytes(r.messages), 0),
      bytes(next.messages),
      ...markers.map((k) => `${+summary.includes(k)}/${+after.includes(k)}`),
    ].join(" "),
  );
  assert.ok((await readFile(path, "utf8")).startsWith(before));
  assert.doesNotMatch(summary, /PRIVATE_|HIDDEN_THOUGHT|PROJECT_MARK/);
  assert.match(after, /PROJECT_MARK/);
  assert.match(after, /SUMMARY_FIXTURE/);
  assert.equal(encode(first).includes("EARLY_DROP_RAW"), mode === "stock");
  if (mode !== "working") {
    assert.ok(!cp.fromHook);
    if (keep === 64 && reason === "overflow") {
      assert.equal(summaries.length, 2);
      assert.match(summary, /LATEST/);
      assert.doesNotMatch(after, /LATEST/);
    }
    if (keep === splitBudget && mode === "hand") {
      assert.equal(summaries.length, 2);
      assert.equal(cp.firstKeptEntryId, base.tail.summary);
      assert.match(after, /TAIL_BRIEF_RAW/);
    }
    if (keep === 1550) {
      assert.ok(after.includes(png));
      assert.match(after, /TAIL_DROP_RAW/);
    }
    assert.match(summary, /EARLY_DROP_RAW/);
    assert.match(summary, /EARLY_BRIEF_RAW/);
    return;
  }
  await checkWorking(path, base, keep);
}
async function checkWorking(
  path: string,
  base: ReturnType<typeof seed>,
  keep: number,
) {
  const summaries = requests.filter((r) => !r.tools?.length),
    summary = encode(summaries),
    first = required(primary()[0]),
    next = required(primary()[1]),
    after = encode(next);
  const cp = required(
    open(path)
      .getBranch()
      .find((e) => e.type === "compaction"),
  );
  assert.equal(cp.fromHook, true);
  assert.ok(cp.usage);
  assert.equal(summaries.length, 1);
  assert.match(summary, /EARLY_FACT/);
  assert.match(summary, /EARLY_PROOF_RAW/);
  assert.match(summary, new RegExp(base.early.evidence));
  assert.doesNotMatch(
    encode(requests),
    /DROP_COMMAND|DROP_RAW|BRIEF_RAW|PRIVATE_|HIDDEN_THOUGHT/,
  );
  assert.ok(!encode(requests).includes(png));
  assert.doesNotMatch(summary, /LATEST/);
  assert.deepEqual(next.tools, first.tools);
  assert.deepEqual(next.messages[0], first.messages[0]);
  assert.match(summary, /Image omitted by user/);
  assert.doesNotMatch(encode(cp.details), /RAW|FACT|KEEP_TEXT|LATEST/);
  const users = realUsers(first);
  assert.deepEqual(realUsers(next).slice(0, users.length), users);
  if (keep === splitBudget) {
    assert.equal(field(cp.details, "split"), true);
    assert.equal(cp.firstKeptEntryId, base.tail.image);
  }
  if (keep > 64) {
    checkTail(next);
    assert.match(after, /TAIL_FACT/);
    assert.match(after, /TAIL_PROOF_RAW/);
    assert.doesNotMatch(summary, /TAIL_FACT/);
    assert.equal(checkpointView(open(path).getBranch()).groups.size, 2);
  }
  await client("working", path, async (prompt) => {
    await prompt("RESUME");
  });
  const resume = required(primary().at(-1));
  if (keep > 64) {
    checkTail(resume);
  }
  assert.deepEqual(realUsers(resume).slice(0, users.length), users);
  assert.doesNotMatch(encode(resume), /DROP_COMMAND|DROP_RAW|BRIEF_RAW/);
}
try {
  await mkdir(cwd);
  await mkdir(agent);
  await configure(agent, false, 8192);
  await writeFile(join(cwd, "AGENTS.md"), "PROJECT_MARK");
  await writeFile(join(agent, "trust.json"), JSON.stringify({ [cwd]: true }));
  fixture.usage = true;
  fixture.summaryReply = "SUMMARY_FIXTURE";
  fixture.reply = "NORMAL_REPLY";
  const base = seed(cwd, home);
  const probe = taggedFixture(base, home, cwd);
  await client("hand", probe, async (prompt) => {
    await prompt("DEFAULT");
  });
  assert.equal(requests.length, 1);
  const raw = encode(requests[0]);
  assert.ok(raw.includes(png));
  assert.match(raw, /TAIL_DROP_RAW/);
  assert.doesNotMatch(raw, /TAIL_FACT|Image omitted/);
  console.log(
    "Default tag-only isolation: ordinary image and raw Bash pair retained",
  );
  console.log(
    "mode trigger keep calls summaryBytes nextBytes earlyDrop earlyBrief earlyFact tailDrop tailFact image latest (summary/next)",
  );
  // Pi counts the system message (including paths) when choosing the cut.
  const system = required(
    open(probe)
      .buildSessionProjection()
      .messages.find((m) => m.role === "system"),
  );
  splitBudget = estimateTokens(system) + 150;
  await matrix(base);
  await settings(1200);
  await archiveCase(client, home, cwd);
  await repeats(base);
  await followUp(base);
  await action(base);
  await failures(base);
  await limits(base);
  await settings(64);
  for (const mode of modes) {
    await singleTurn(mode);
  }
  // Last: the cancelled server response must not consume another fixture’s input.
  await guards(client, base, home, cwd, settings);
} finally {
  await server.stop(true);
  await rm(home, { recursive: true, force: true });
}
async function matrix(base: ReturnType<typeof seed>) {
  for (const keep of [64, splitBudget, 1550]) {
    for (const reason of ["threshold", "overflow"] as const) {
      for (const mode of modes) {
        await compare(base, mode, reason, keep);
      }
    }
  }
}
function fork(path: string) {
  const sm = open(path);
  return required(sm.createBranchedSession(required(sm.getLeafId())));
}
async function repeats(base: ReturnType<typeof seed>) {
  const path = fork(base.path);
  await settings(1550);
  requests.length = 0;
  await client("working", path, async (prompt) => {
    fixture.nextInput = 7800;
    assert.match(await prompt("FIRST"), /threshold retry=false ok=true/);
    await prompt("PRESERVED");
  });
  await settings(64);
  await client("working", path, async (prompt) => {
    fixture.failOnce = "overflow";
    fixture.summaryDelay = 240;
    const notes = await prompt({
      text: "SECOND " + "word ".repeat(150),
      queue: "steer",
      during: true,
    });
    fixture.summaryDelay = undefined;
    assert.match(notes, /overflow retry=true ok=true/, notes);
    const second = required(requests.filter((r) => !r.tools?.length).at(-1));
    assert.match(encode(second), /SUMMARY_FIXTURE/);
    assert.match(encode(second), /TAIL_FACT/);
    assert.doesNotMatch(
      encode(second),
      /EARLY_PROOF_RAW|EARLY_FACT|EARLY_USER|QUEUED_steer/,
    );
    const retry = required(primary().at(-1));
    assert.equal(encode(retry).split("QUEUED_steer").length, 2);
    assert.deepEqual(
      realUsers(retry).slice(0, -1),
      realUsers(required(primary().at(-2))),
    );
  });
  await discover(path, base);
}
async function discover(path: string, base: ReturnType<typeof seed>) {
  await client("working", path, async (prompt) => {
    fixture.sequence = [
      { command: "pictx evidence", description: "List sources" },
      {
        command: `pictx read ${base.early.evidence} 1:2`,
        description: "Check unavailable recall",
      },
    ];
    fixture.repeat = requests.length + 2;
    await prompt("DISCOVER");
    const tools = required(primary().at(-1))
      .messages.filter((m) => m.role === "tool")
      .slice(-2);
    const index = encode(required(tools[0]));
    assert.match(index, /Archived Bash metadata/);
    assert.ok(
      index.includes(base.early.evidence) && index.includes(base.tail.evidence),
    );
    assert.ok(
      !index.includes(base.early.omit) && !index.includes(base.tail.omit),
    );
    assert.doesNotMatch(encode(tools), /PROOF_RAW|BRIEF_RAW|DROP_RAW|_COMMAND/);
    assert.match(
      encode(tools[1]),
      /Run pictx for eligible evidence and controls/,
    );
  });
  assert.equal(
    open(path)
      .getBranch()
      .filter((e) => e.type === "compaction").length,
    2,
  );
  assert.doesNotMatch(encode(requests), /DROP_RAW|BRIEF_RAW|PRIVATE_/);
  assert.ok(!encode(requests).includes(png));
  console.log(
    "Repeated checkpoint, queued steering, resume, evidence and read-only gating passed.",
  );
}
async function failures(base: ReturnType<typeof seed>) {
  const path = fork(base.path);
  requests.length = 0;
  await client("working", path, async (prompt) => {
    fixture.failOnce = "overflow";
    fixture.truncate = true;
    const notes = await prompt("FAILURE");
    fixture.truncate = false;
    assert.match(notes, /Working checkpoint stopped/);
    assert.equal(requests.length, 2);
    assert.equal(primary().length, 1);
  });
  assert.ok(
    !open(path)
      .getBranch()
      .some((e) => e.type === "compaction"),
  );
  const stale = fork(base.path);
  open(stale).appendCustomEntry(kind, { v: 99 });
  requests.length = 0;
  await client("working", stale, async (prompt) => {
    assert.match(await prompt("STALE"), /Working projection blocked/);
  });
  assert.equal(requests.length, 0);
  console.log(
    "Truncated checkpoint: no commit, retry or stock fallback. Invalid replay: no dispatch.",
  );
}
async function action(base: ReturnType<typeof seed>) {
  await settings(64);
  const path = fork(base.path);
  requests.length = 0;
  fixture.sequence = [
    {
      description: "Count a side effect",
      command: "echo once >> counter; printf ACTION_OK",
    },
  ];
  fixture.repeat = 1;
  fixture.inputSequence = [100, 7800];
  await client("working", path, async (prompt) => {
    const notes = await prompt({
      text: "TURN " + "request ".repeat(120),
      image: true,
    });
    assert.match(notes, /threshold retry=false ok=true/, notes);
    assert.equal(primary().length, 2);
    await prompt("NEXT");
  });
  const next = required(primary()[2]);
  assert.equal(await readFile(join(cwd, "counter"), "utf8"), "once\n");
  assert.deepEqual(
    realUsers(next).slice(0, -1),
    realUsers(required(primary()[0])),
  );
  assert.ok(encode(next).includes(png));
  assert.match(encode(next), /ACTION_OK/);
  assert.doesNotMatch(
    encode(requests.filter((r) => !r.tools?.length)),
    /ACTION_OK|Count a side effect/,
  );
  console.log("Tool turn and attachment retained; synthetic counter ran once.");
}
async function limits(base: ReturnType<typeof seed>) {
  requests.length = 0;
  await client("working", fork(base.path), async (prompt) => {
    assert.match(
      await prompt("LARGE " + "z".repeat(35_000)),
      /Working projection blocked/,
    );
  });
  assert.equal(requests.length, 0);
  const path = fork(base.path);
  fixture.overflows = 2;
  await client("working", path, async (prompt) => {
    const notes = await prompt("OVERFLOW " + "q".repeat(512));
    assert.match(notes, /overflow retry=true ok=true/);
    assert.equal(primary().length, 2);
    assert.equal(requests.length, 3);
  });
  assert.equal(
    open(path)
      .getBranch()
      .filter((e) => e.type === "compaction").length,
    1,
  );
  console.log(
    "Large protected input: no request. Second overflow: one checkpoint and one retry only.",
  );
}
async function followUp(base: ReturnType<typeof seed>) {
  requests.length = 0;
  await settings(64);
  fixture.summaryDelay = 240;
  fixture.failOnce = "overflow";
  await client("working", fork(base.path), async (prompt) => {
    await prompt({
      text: "FOLLOW " + "word ".repeat(120),
      queue: "followUp",
      during: true,
    });
    const calls = primary();
    assert.equal(calls.length, 3);
    assert.deepEqual(
      realUsers(required(calls[0])),
      realUsers(required(calls[1])),
    );
    assert.equal(encode(requests).split("QUEUED_followUp").length, 2);
    assert.match(encode(calls[2]), /QUEUED_followUp/);
  });
  fixture.summaryDelay = undefined;
  console.log("Follow-up delivered once after the overflow retry.");
}
// A split inside the only turn cannot be moved back to a useful boundary.
async function singleTurn(mode: Mode) {
  const path = join(home, `single-${mode}.jsonl`);
  requests.length = 0;
  fixture.sequence = Array.from({ length: 5 }, (_, i) => ({
    command: `printf 'TOOL_${i} %0256d' 1`,
    description: `Synthetic step ${i}`,
  }));
  fixture.repeat = 5;
  fixture.inputSequence = [100, 100, 100, 100, 100, 7800];
  await client(mode, path, async (prompt) => {
    const notes = await prompt("ONE TURN");
    assert.equal(primary().length, 6);
    const cancelled = mode === "working";
    assert.ok(
      notes.includes(`compacted threshold retry=false ok=${!cancelled}`),
      notes,
    );
    if (cancelled) {
      assert.match(notes, /Working checkpoint stopped/);
      assert.equal(requests.length, 6);
    } else {
      assert.ok(requests.length > 6);
    }
  });
  const saved = open(path).getBranch();
  assert.equal(
    saved.filter((e) => e.type === "message" && e.message.role === "toolResult")
      .length,
    5,
  );
  assert.equal(
    saved.filter((e) => e.type === "compaction").length,
    mode === "working" ? 0 : 1,
  );
  console.log(
    `${mode}: first turn, five tool calls, keep 64: ${requests.length - 6} summary requests, ${mode === "working" ? "cancelled" : "compacted"}`,
  );
}
