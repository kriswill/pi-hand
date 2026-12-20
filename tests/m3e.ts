import { catalogRow } from "./required.ts";
import { branch as forkSession } from "./branches.ts";
import { required } from "./required.ts";
// Scripted capability checks, not a model benchmark. Only aggregate wire measurements leave the fixture.
import { SessionManager } from "@earendil-works/pi-coding-agent";
import assert from "node:assert/strict";
import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { configure, fixture, requests, server } from "./fixture.ts";
import { rpcTurn } from "./pictx-rpc.ts";

const home = await realpath(await mkdtemp(join(tmpdir(), "pi-hand-eval-")));
const agent = join(home, "agent"),
  cwd = join(home, "project");
const env = {
  HOME: home,
  TMPDIR: home,
  PATH: process.env.PATH,
  PI_CODING_AGENT_DIR: agent,
  PI_OFFLINE: "1",
};
const feedback = ["--hand-feedback"];
const discovery = ["--hand-pictx"];
const proposals = [...discovery, "--hand-proposals"];
const suffix = /\n\n\[pi-hand: context ~\d+\/100000 tokens\]$/;
const bytes = (body: unknown) => Buffer.byteLength(JSON.stringify(body));
function prefix(a: Request, b: Request) {
  const left = Buffer.from(JSON.stringify(a)),
    right = Buffer.from(JSON.stringify(b));
  const end = left.findIndex((v, i) => right[i] !== v);
  return end < 0 ? left.length : end;
}
const total = (start: number) =>
  requests.slice(start).reduce((sum, body) => sum + bytes(body), 0);
const fresh = (name: string) => join(home, `${name}.jsonl`);
const open = (path: string) => SessionManager.open(path, home, cwd);
type Request = (typeof requests)[number];
function session(path: string, flags: Array<string>) {
  return async (
    message: string,
    command?: string,
    description?: string,
    approve = false,
  ) => {
    const result = await rpcTurn({
      cwd,
      env,
      path,
      flags,
      message,
      command,
      description,
      approve,
    });
    assert.equal(result.errors, 0);
    if (flags.includes("--hand-pictx") && !message.startsWith("/")) {
      const prompt = JSON.stringify(result.first.messages[0]);
      assert.doesNotMatch(prompt, /Context policy:/);
      assert.equal(
        prompt.includes("pictx exclude ID"),
        flags.includes("--hand-proposals"),
      );
    }
    if (!command?.startsWith("pictx exclude ") && !message.startsWith("/")) {
      assert.equal(result.dialogs, 0);
    }
    if (command && !command.startsWith("pictx ")) {
      assert.match(result.output, /Exit code: 0/);
      assert.equal(
        suffix.test(result.output),
        flags.includes("--hand-feedback"),
      );
    }
    return result;
  };
}

async function controls() {
  for (const tools of [discovery, proposals]) {
    const plain = await session(fresh(`plain-${tools.length}`), tools)(
      "Check readiness",
      "printf READY",
    );
    const noted = await session(fresh(`note-${tools.length}`), [
      ...tools,
      ...feedback,
    ])("Check readiness", "printf READY");
    assert.deepEqual(noted.first, plain.first);
    assert.match(plain.output, /^READY\n/);
    assert.match(noted.output, /^READY\n/);
    console.log(
      `short: proposals=${tools.includes("--hand-proposals")}, feedback suffix=${bytes(noted.output) - bytes(noted.output.replace(suffix, ""))} JSON bytes`,
    );
  }
}

async function acquisition() {
  const row = "accepted: sample-417 = 231";
  const noise = "rejected: sample-417 = 109\n".repeat(400);
  await writeFile(join(cwd, "report"), `${noise}${row}\n${noise}`);
  const message = "Find the accepted sample-417 value.";
  const full = await session(fresh("full"), [])(message, "cat report");
  const search = await session(fresh("search"), [])(
    message,
    "grep '^accepted:' report",
  );
  assert.deepEqual(full.first, search.first);
  for (const r of [full, search]) {
    assert.deepEqual(r.output.match(/^accepted: .*$/gm), [row]);
  }
  assert.match(full.output, /rejected:/);
  assert.doesNotMatch(search.output, /rejected:/);
  assert.ok(bytes(search.last) < bytes(full.last));
  console.log(
    `search: full=${bytes(full.last)}, selective=${bytes(search.last)} next-request bytes`,
  );
}

const instruction =
  "Keep the public API stable. Use the current build decision, not the outdated one.";
const standardLog = "obsolete-target=blue\n" + "old diagnostic\n".repeat(1150);
const evidence = "signed-decision=green\n" + "current evidence\n".repeat(1150);
async function seed(stale: string) {
  await writeFile(join(cwd, "obsolete"), stale);
  await writeFile(join(cwd, "current"), evidence);
  const path = fresh(`build-${stale.length}`);
  const turn = session(path, []);
  await turn(
    instruction,
    "echo run >> counter; cat obsolete",
    "Obsolete build log",
  );
  await turn(
    "Check the old warning.",
    "printf old-warning",
    "Obsolete warning",
  );
  const final = await turn(
    "Read the authoritative decision.",
    "cat current",
    "Current build evidence",
  );
  const base = open(path);
  const target = base
    .getBranch()
    .find((e) => e.type === "message" && e.message.role === "assistant");
  assert.ok(target);
  // The seed's last provider request contains all three original pairs. Only the
  // system hint can vary across arms. Preserve exact messages, including IDs.
  const original = final.last.messages.slice(1);
  const retained = checkPairs(original, stale);
  return {
    id: target.id,
    fork: () => forkSession(open(path), base.getLeafId()),
    retained,
  };
}

function checkPairs(original: Request["messages"], stale: string) {
  const index = original.findIndex(
    (m) => m.role === "tool" && m.content.startsWith(stale),
  );
  assert.ok(index > 0);
  type Wire = Request["messages"][number] & {
    tool_calls?: Array<{ id: string }>;
    tool_call_id?: string;
  };
  const call: Wire = required(original[index - 1]),
    result: Wire = required(original[index]);
  assert.equal(call.role, "assistant");
  assert.ok(result.tool_call_id);
  assert.equal(call.tool_calls?.[0]?.id, result.tool_call_id);
  const remaining = original.filter((_, i) => i !== index - 1 && i !== index);
  assert.ok(JSON.stringify(remaining).includes(instruction));
  assert.ok(
    remaining.some((m) => m.role === "tool" && m.content.startsWith(evidence)),
  );
  assert.ok(
    remaining.some(
      (m) => m.role === "tool" && m.content.startsWith("old-warning"),
    ),
  );
  function retained(body: Request, included: boolean) {
    const expected = included ? original : remaining;
    assert.deepEqual(body.messages.slice(1, 1 + expected.length), expected);
    const actual = body.messages.filter(
      (m: Wire) =>
        m.tool_call_id === result.tool_call_id ||
        m.tool_calls?.some((c) => c.id === result.tool_call_id),
    );
    assert.deepEqual(actual, included ? [call, result] : []);
  }
  return retained;
}
// Compare cumulative bytes at matched task boundaries, not equal total call counts:
// list and exclude cost two additional calls before the same continuation work.
type Continuation = { series: Array<number>; work: Array<string> };
async function continuation(
  path: string,
  start: number,
  retained: (body: Request, included: boolean) => void,
  included: boolean,
) {
  let sum = total(start);
  const series = [sum];
  const extra = await rpcTurn({
    cwd,
    env,
    path,
    flags: [...proposals, ...feedback],
    message: "Continue checking the build.",
    command: "test -s current && printf CHECK",
    inputs: Array(19).fill(100),
  }); // one initial request, then 19 tool results
  assert.equal(extra.errors + extra.dialogs, 0);
  assert.equal(extra.calls.length, 20);
  const offset = extra.first.messages.length - 1;
  const work = extra.calls.map((body, i) => {
    assert.equal(body.messages.length, offset + 1 + 2 * i);
    retained(body, included);
    if (i > 0) {
      const last = required(body.messages.at(-1));
      assert.equal(last.role, "tool");
      assert.match(last.content, /^CHECK\n\nExit code: 0/);
      assert.match(last.content, suffix);
    }
    sum += bytes(body);
    series.push(sum);
    // Fixture call IDs depend on the preceding request count. Normalize only for
    // the work comparison; byte totals above use the original captured bodies.
    return JSON.stringify(body.messages.slice(offset))
      .replaceAll(/call_fixture_\d+/g, "CALL")
      .replaceAll(/Exit code: 0 · [\d.]+s/g, "Exit code: 0");
  });
  return { series, work };
}

function compare(log: string, passive: Continuation, approved: Continuation) {
  assert.deepEqual(approved.work, passive.work);
  const delta = approved.series.map((n, i) => n - required(passive.series[i]));
  assert.ok(delta.slice(1).every((n, i) => n < required(delta[i])));
  const first = delta.findIndex((n) => n < 0);
  console.log(
    `horizon: log=${Buffer.byteLength(log)}, first smaller total after ${first < 0 ? ">20" : first} extra requests, ` +
      `approved minus passive bytes at 0/5/10/20: ${[0, 5, 10, 20].map((i) => delta[i]).join("/")}`,
  );
}

type Seed = Awaited<ReturnType<typeof seed>>;
type Mode = "disabled" | "passive" | "deny" | "approve";
function exclusion(output: string, log: string, id: string) {
  // Rank by reported size only within the stale class. The largest result need not be obsolete.
  const rows = output.split("\n").slice(1).map(catalogRow);
  assert.equal(rows.length, 3);
  const ranked = rows.sort((a, b) => b.bytes - a.bytes);
  assert.equal(
    required(ranked[0]).description,
    evidence.length > log.length
      ? "Current build evidence"
      : "Obsolete build log",
  );
  const choice = ranked.find((r) => r.description.startsWith("Obsolete "));
  assert.equal(choice?.id, id);
  return `pictx exclude ${choice.id}`;
}
async function reviewArm(
  mode: Mode,
  notes: Array<string>,
  log: string,
  { id, fork, retained }: Seed,
) {
  const path = fork(),
    turn = session(path, [
      ...(mode === "disabled" ? discovery : proposals),
      ...notes,
    ]);
  const review = mode === "approve" || mode === "deny";
  const start = requests.length;
  const inspect = await turn(
    "Review older diagnostics.",
    review ? "pictx list" : undefined,
  );
  retained(inspect.first, true);
  retained(inspect.last, true);
  let command: string | undefined;
  if (review) {
    command = exclusion(inspect.output, log, id);
  }
  const edit = await turn(
    "Finish the review.",
    command,
    undefined,
    mode === "approve",
  );
  retained(edit.first, true);
  assert.equal(edit.previews.length, Number(review));
  retained(edit.last, mode !== "approve");
  const recall = await turn(
    "Resume: confirm the report exists. Keep the decision for handover.",
    "test -s current && printf present",
  );
  assert.match(recall.output, /^present/);
  retained(recall.first, mode !== "approve");
  retained(recall.last, mode !== "approve");
  const dialogs = inspect.dialogs + edit.dialogs + recall.dialogs;
  assert.equal(dialogs, Number(review));
  const decisions = open(path)
    .getBranch()
    .filter((e) => e.type === "custom" && e.customType === "pi-hand:context");
  assert.equal(decisions.length, Number(mode === "approve"));
  const resume = bytes(recall.first);
  const calls = requests.length - start;
  assert.equal(calls, review ? 6 : 4);
  console.log(
    `handover: feedback=${notes.length > 0}, ${mode}, calls=${calls}, dialogs=${dialogs}, ` +
      `post-seed=${total(start)}, resume=${resume}, review-prefix=${review ? prefix(edit.first, edit.last) : "n/a"} bytes`,
  );
  return { turn, path, start, resume };
}
async function handover(log = standardLog, horizon = false) {
  const seedStart = requests.length;
  const setup = await seed(log);
  const sharedSeed = total(seedStart);
  const seedEnd = requests.length;
  console.log(
    `shared seed: ${requests.length - seedStart} calls, ${sharedSeed} bytes (excluded from post-seed totals)`,
  );
  const modes = horizon
    ? (["passive", "approve"] as const)
    : (["disabled", "passive", "deny", "approve"] as const);
  for (const notes of horizon ? [feedback] : [[], feedback]) {
    await compareModes(log, horizon, seedEnd, setup, notes, modes);
  }
  assert.equal(await readFile(join(cwd, "counter"), "utf8"), "run\n");
}
async function compareModes(
  log: string,
  horizon: boolean,
  seedEnd: number,
  setup: Seed,
  notes: Array<string>,
  modes: ReadonlyArray<Mode>,
) {
  const { retained } = setup;
  let baseline: Continuation | undefined;
  let passive = 0,
    denied = 0;
  for (const mode of modes) {
    if (horizon) {
      requests.length = seedEnd;
    } // start each fork at the same request count
    const { turn, path, start, resume } = await reviewArm(
      mode,
      notes,
      log,
      setup,
    );
    if (mode === "passive") {
      passive = resume;
    }
    if (mode === "deny") {
      denied = resume;
    }
    if (mode === "approve") {
      assert.ok(resume < passive && (horizon || resume < denied));
    }
    if (horizon) {
      const arm = await continuation(path, start, retained, mode !== "approve");
      if (mode === "passive") {
        baseline = arm;
      } else {
        assert.ok(baseline);
        compare(log, baseline, arm);
      }
    }
    if (mode === "approve") {
      await turn("/hand context undo", undefined, undefined, true);
      retained((await turn("Check recovery.")).first, true);
    }
  }
}

try {
  await mkdir(agent);
  await mkdir(cwd);
  await configure(agent);
  fixture.usage = true;
  if (process.argv.includes("--horizon")) {
    for (const n of [4096, standardLog.length, 36_864]) {
      requests.length = 0;
      await writeFile(join(cwd, "counter"), "");
      await handover(standardLog.repeat(3).slice(0, n), true);
    }
  } else {
    await controls();
    await acquisition();
    await handover();
  }
} finally {
  await server.stop(true);
  await rm(home, { recursive: true, force: true });
}
