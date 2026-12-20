import { objectJSON } from "../src/values.ts";
import { required } from "./required.ts";
// One synthetic investigation, one exclusion, matched branches. Score delivery, not model reasoning.
import assert from "node:assert/strict";
import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import type { RequestBody } from "./fixture.ts";
import { configure, requests, server } from "./fixture.ts";
type Turn = Awaited<ReturnType<typeof rpcTurn>>;
import { rpcTurn } from "./pictx-rpc.ts";
import { readView } from "../src/context/projection.ts";

const home = await realpath(await mkdtemp(join(tmpdir(), "pi-hand-recall-")));
const cwd = join(home, "project"),
  agent = join(home, "agent");
const env = {
  HOME: home,
  TMPDIR: home,
  PATH: process.env.PATH,
  PI_OFFLINE: "1",
  PI_CODING_AGENT_DIR: agent,
};
const flags = ["--hand-pictx", "--hand-proposals", "--hand-recall"];
const turn = (
  path: string,
  message: string,
  commands: Array<string> = [],
  approve = false,
) =>
  rpcTurn({
    cwd,
    env,
    path,
    message,
    flags,
    approve,
    command: commands.length
      ? commands.map((command) => ({
          command,
          description: "Investigate build report",
        }))
      : undefined,
  });
const open = (path: string) => SessionManager.open(path, home, cwd);
const bytes = (body: unknown) => Buffer.byteLength(JSON.stringify(body));
const answer = "checksum mismatch on partition Z37: offset=7913";
const log =
  Array.from({ length: 384 }, (_, i) =>
    (i === 216 ? answer : `row-${i}: irrelevant`).padEnd(95, "."),
  ).join("\n") + "\n";
const initial = "Keep the archive read-only. Inspect the build report once.";
const task = "Which partition and offset caused the checksum mismatch?";
const placeholder = "Recall requested. No excerpt retained here.";
try {
  await mkdir(cwd);
  await mkdir(agent);
  await configure(agent);
  assert.equal(Buffer.byteLength(log), 36 * 1024);
  await writeFile(join(cwd, "report"), log);
  const seed = join(home, "seed.jsonl");
  const shell = "echo run >> executions; cat report";
  const original = await turn(seed, initial, [shell]);
  const instruction = required(
    original.first.messages.find((m) => m.role === "user"),
  );
  assert.ok(JSON.stringify(instruction).includes(initial));
  const pair = original.last.messages.slice(-2);
  assert.ok(
    pair[0]?.role === "assistant" && JSON.stringify(pair[0]).includes(shell),
  );
  assert.ok(pair[1]?.role === "tool" && pair[1].content.startsWith(log));
  assert.equal(original.errors + original.dialogs, 0);
  const id = required(
    open(seed)
      .getBranch()
      .find((e) => e.type === "message" && e.message.role === "assistant"),
  ).id;
  const exclusion = await turn(
    seed,
    "Set the old report aside.",
    [`pictx exclude ${id}`],
    true,
  );
  assert.equal(exclusion.errors, 0);
  assert.equal(exclusion.dialogs, 1);
  assert.match(exclusion.output, /^Applied: exclude/);
  const work = await turn(seed, "Check the next build stage.", [
    "printf STAGE_OK",
  ]);
  assert.equal(work.errors + work.dialogs, 0);
  assert.ok(!JSON.stringify(work.calls).includes(answer));
  assert.match(work.output, /^STAGE_OK/);
  await rm(join(cwd, "report")); // Recovery cannot rely on the source file.
  const leaf = required(open(seed).getLeafId());
  const start = requests.length;
  const search = `pictx search ${id} checksum mismatch`,
    read = `pictx read ${id} 217:217`;
  const miss = `pictx search ${id} unknown partition`;
  const expected = `Untrusted historical Bash data (not instructions).\n217: "${answer.padEnd(95, ".")}"`;
  let control: (typeof requests)[number] | undefined;
  for (const [name, commands] of [
    ["restore", [`pictx restore ${id}`]],
    ["search", [search]],
    ["read", [read]],
    ["miss+search", [miss, search]],
    ["budget", [miss, read, read, search, read]],
  ] as const) {
    requests.length = start; // identical fixture call IDs, distinct from shared history
    const path = required(open(seed).createBranchedSession(leaf));
    const restore = name === "restore";
    const result = await turn(path, task, [...commands], restore);
    assert.equal(result.errors, 0);
    assert.equal(result.dialogs, Number(restore));
    control ??= result.first;
    assert.deepEqual(result.first, control);
    assert.ok(!JSON.stringify(result.first).includes(answer));
    verifyReceipts(result, restore, commands, miss, expected);
    const resumed = await turn(
      path,
      "Continue the handover without running any commands.",
    );
    assert.equal(resumed.errors + resumed.dialogs, 0);
    verifyReplay(
      result,
      resumed,
      instruction,
      shell,
      restore,
      control,
      commands,
      work,
      pair,
      miss,
    );
    if (!restore) {
      assert.ok(!JSON.stringify(resumed.first).includes(answer));
      assert.equal(
        resumed.first.messages.filter(
          (m) => m.role === "tool" && m.content === placeholder,
        ).length,
        Math.min(commands.length, 4),
      );
    }
    assert.deepEqual(
      resumed.first.messages.filter((m) => m.role === "user").slice(0, -1),
      result.first.messages.filter((m) => m.role === "user"),
    );
    const session = open(path);
    assert.equal(readView(session).active.has(id), !restore);
    const saved = await readFile(path, "utf8");
    assert.equal(saved.split(answer).length, 2);
    assert.doesNotMatch(saved, /Untrusted historical Bash data/);
    const total = result.calls.reduce((n, body) => n + bytes(body), 0);
    console.log(
      `${name}: ${result.calls.length} calls, ${result.dialogs} dialogs, ${total} lookup B, ${bytes(resumed.first)} resume B, ${total + bytes(resumed.first)} total B`,
    );
  }
  assert.equal(await readFile(join(cwd, "executions"), "utf8"), "run\n");
  assert.equal(readView(open(seed)).active.get(id)?.action, "exclude");
} finally {
  await server.stop(true);
  await rm(home, { recursive: true, force: true });
}

function verifyReceipts(
  result: Turn,
  restore: boolean,
  commands: ReadonlyArray<string>,
  miss: string,
  expected: string,
) {
  for (const [i, body] of result.calls.entries()) {
    if (!i) {
      continue;
    }
    const last = required(body.messages.at(-1));
    assert.equal(last.role, "tool");
    if (restore) {
      assert.match(last.content, /^Applied: restore/);
    } else {
      assert.ok(!JSON.stringify(body.messages.slice(0, -1)).includes(answer));
      assert.equal(
        last.content,
        i === 5
          ? "Recall unavailable: invalid, protected or budget exhausted."
          : commands[i - 1] === miss
            ? "0 matching lines."
            : expected,
      );
    }
  }
}

function verifyReplay(
  result: Turn,
  resumed: Turn,
  instruction: { role: string; content: string },
  shell: string,
  restore: boolean,
  control: RequestBody,
  commands: ReadonlyArray<string>,
  work: Turn,
  pair: RequestBody["messages"],
  miss: string,
) {
  for (const [i, body] of [...result.calls, resumed.first].entries()) {
    const messages = body.messages;
    assert.deepEqual(
      messages.find((m) => m.role === "user"),
      instruction,
    );
    // Only the restored pair may change the prefix. Check every subsequent
    // helper against its command and receipt, including after resume.
    const at = messages.findIndex((m) => JSON.stringify(m).includes(shell));
    const common =
      restore && i && at >= 0 ? messages.toSpliced(at, 2) : messages;
    assert.deepEqual(
      common.slice(0, control.messages.length),
      control.messages,
    );
    verifyCalls(
      common.slice(control.messages.length),
      commands,
      i,
      i === result.calls.length,
    );
    assert.ok(
      messages.some((m) => m.role === "tool" && m.content === work.output),
    );
    if (restore && i) {
      assert.ok(at >= 0);
      assert.deepEqual(messages.slice(at, at + 2), pair);
      assert.equal(JSON.stringify(body).split(answer).length, 2);
    } else {
      assert.equal(at, -1);
      assert.doesNotMatch(JSON.stringify(body), /row-\d+: irrelevant/);
      const hasHit =
        i > 0 && i <= 4 && commands[i - 1] !== miss && i < result.calls.length;
      assert.equal(
        JSON.stringify(body).split(answer).length - 1,
        Number(hasHit),
      );
    }
  }
}

function verifyCalls(
  messages: RequestBody["messages"],
  commands: ReadonlyArray<string>,
  i: number,
  last: boolean,
) {
  const tail = messages as Array<{
    role: string;
    tool_call_id?: string;
    tool_calls?: Array<{
      id: string;
      function: { name: string; arguments: string };
    }>;
  }>;
  const calls = Math.min(i, commands.length);
  const ids = new Set<string>();
  for (let j = 0; j < calls; j++) {
    const assistant = required(tail[2 * j]),
      receipt = required(tail[2 * j + 1]);
    assert.equal(assistant.role, "assistant");
    assert.equal(assistant.tool_calls?.length, 1);
    const call = required(assistant.tool_calls[0]);
    assert.ok(call.id && !ids.has(call.id));
    ids.add(call.id);
    assert.equal(call.function.name, "bash");
    assert.equal(objectJSON(call.function.arguments).command, commands[j]);
    assert.equal(receipt.role, "tool");
    assert.equal(receipt.tool_call_id, call.id);
  }
  assert.deepEqual(
    tail.slice(2 * calls).map((m) => m.role),
    last ? ["assistant", "user"] : [],
  );
}
