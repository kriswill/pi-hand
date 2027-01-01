// The strategy `selective` against the loopback provider: the size of a large output, and
// what the model can do with it in the same turn. All checks look at the requests that were
// really sent. Real Pi RPC, each turn in a process of its own, so every turn is a resume.
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { estimateTokens } from "@earendil-works/pi-coding-agent";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { omittedOutput } from "../src/context/projection.ts";
import { branch } from "./branches.ts";
import {
  assistant,
  result as toolResult,
  stop,
  user,
} from "./context-fixture.ts";
import { png } from "./context-rpc.ts";
import {
  configure,
  fixture,
  messageText,
  requests,
  server,
} from "./fixture.ts";
import type { RequestBody } from "./fixture.ts";
import { rpcTurn } from "./pictx-rpc.ts";
import { required } from "./required.ts";

const home = await realpath(await mkdtemp(join(tmpdir(), "pi-hand-select-")));
const agent = join(home, "agent"),
  cwd = join(home, "project");
const env = {
  HOME: home,
  TMPDIR: home,
  PATH: process.env.PATH,
  PI_CODING_AGENT_DIR: agent,
  PI_OFFLINE: "1",
};
const selective = ["--hand-strategy", "selective"];
const open = (path: string) => SessionManager.open(path, home, cwd);
let count = 0;
const fresh = () => join(home, `session-${++count}.jsonl`);

type Call = { command: string; description?: string };
const call = (command: string): Call => ({ command, description: "Look" });
/** Large, and told apart by its mark. */
const large = (mark: string) => `printf '${mark} '; seq 1 1500 | tr '\\n' ' '`;
async function turn(
  path: string,
  commands: Array<string>,
  flags = selective,
  message = "Go on.",
) {
  const ran = await rpcTurn({
    cwd,
    env,
    path,
    flags,
    message,
    command: commands.map(call),
  });
  assert.equal(ran.errors, 0);
  assert.ok(!ran.notes.some((note) => /unchanged|unavailable/u.test(note)));
  return ran;
}
const operator = (path: string, line: string) =>
  rpcTurn({
    cwd,
    env,
    path,
    flags: selective,
    message: `/hand context ${line}`,
    approve: true,
  });
const results = (body: RequestBody) =>
  body.messages.filter((m) => m.role === "tool").map(messageText);
const result = (body: RequestBody, at: number) =>
  required(results(body).at(at));
const note =
  /\n\n\[pi-hand: this output ~(\d+) tokens; context ~(\d+)\/100000 tokens\]$/u;
/** Nothing that was sent once is different in a later request. */
function stays(calls: Array<RequestBody>) {
  for (const [i, body] of calls.entries()) {
    const next = calls[i + 1]?.messages.slice(0, body.messages.length);
    if (next) {
      assert.deepEqual(next, body.messages, `request ${i + 2}`);
    }
  }
}
function entries(path: string) {
  return open(path)
    .getBranch()
    .flatMap((e) => (e.type === "message" ? [{ id: e.id, m: e.message }] : []));
}
const callIds = (path: string) =>
  entries(path).flatMap(({ id, m }) =>
    m.role === "assistant" && m.content.some((c) => c.type === "toolCall")
      ? [id]
      : [],
  );

/** The one line that says why there is no edit, below the usual result. */
const no = (why: RegExp) =>
  new RegExp(
    `\\n\\n\\[pi-hand: pictx (?:drop|keep) not applied: [^\\n]*${why.source}[^\\n]*\\]$`,
    "u",
  );
/** As Pi counts: a token for four characters. */
const size = (body: RequestBody) =>
  Math.ceil(JSON.stringify(body.messages).length / 4);

const scenes: Record<string, () => Promise<void>> = {
  async passive() {
    const commands = [large("ONE"), "printf SMALL", "pictx drop\nprintf NO"];
    const plain = await turn(fresh(), commands, []);
    const named = await turn(fresh(), commands, ["--hand-strategy", "passive"]);
    const bodies = [plain, named].map(({ calls }) =>
      JSON.stringify(calls)
        .replaceAll(/· [\d.]+s/gu, "")
        .replaceAll(/call_fixture_\d+/gu, "ID"),
    );
    assert.equal(bodies[0], bodies[1]);
    assert.doesNotMatch(
      required(bodies[0]),
      /pi-hand: this output|pictx drop, |narrower/u,
    );
    assert.equal(result(plain.last, 2), "Invalid pictx input");
    assert.match(result(plain.last, 0), /^ONE /u);
  },

  async note() {
    const path = fresh();
    const first = await turn(path, [
      large("ONE"),
      "printf SMALL",
      `${large("FAILS")}; exit 3`,
      large("TWO"),
    ]);
    stays(first.calls);
    const [one = "", small = "", fails = "", two = ""] = results(first.last);
    for (const text of [one, two]) {
      const [line, size, context] = required(note.exec(text));
      const own = text.slice(0, -line.length);
      const counted = estimateTokens({
        role: "toolResult",
        toolCallId: "x",
        toolName: "bash",
        isError: false,
        timestamp: 0,
        content: [{ type: "text", text: own }],
      });
      assert.equal(Number(size), counted);
      assert.ok(Number(context) > counted);
      assert.equal(line.trim().split("\n").length, 1);
    }
    assert.doesNotMatch(small + fails, /pi-hand:/u);
    // The saved original has no trace of it where a person looks.
    for (const { m } of entries(path)) {
      if (m.role === "toolResult") {
        assert.doesNotMatch(JSON.stringify(m.content), /pi-hand:/u);
      }
    }
    // A new process, a fork, and a launch with the other strategy.
    const fork = branch(open(path));
    for (const [file, flags] of [
      [path, selective],
      [fork, selective],
      [fork, []],
    ] as const) {
      const later = await turn(file, ["printf MORE"], [...flags]);
      const sent = [required(first.calls.at(-1)), ...later.calls].map(
        (body) => ({
          messages: body.messages.filter((m) => m.role !== "system"),
        }),
      );
      stays(sent);
    }
  },

  async drops() {
    const path = fresh();
    const { calls, last } = await turn(path, [
      large("ONE"),
      "pictx drop\nprintf 'NARROW\\n'; printf PART",
      large("TWO"),
      "pictx keep The port is 8080\nprintf SECOND",
      large("THREE"),
      "pictx drop",
      large("FOUR"),
      "pictx keep Nothing else matters",
      "printf LAST",
    ]);
    // The request that is on its way keeps what it has.
    assert.match(result(required(calls[1]), 0), /^ONE /u);
    assert.equal(result(required(calls[2]), 0), omittedOutput);
    assert.match(
      result(required(calls[2]), 1),
      /^NARROW\nPART\n\n"Look" · Exit code: 0 · [\d.]+s$/u,
    );
    const sent = results(last);
    assert.equal(sent[0], omittedOutput);
    assert.equal(sent[2], "[Model summary of Bash output] The port is 8080");
    assert.match(required(sent[3]), /^SECOND\n\n"Look"/u);
    assert.equal(sent[4], omittedOutput);
    assert.match(required(sent[5]), /^Dropped .* pictx restore [\w-]+/u);
    assert.equal(
      sent[6],
      "[Model summary of Bash output] Nothing else matters",
    );
    // Every call is still there.
    assert.equal(last.messages.flatMap((m) => m.tool_calls ?? []).length, 9);
    // And after the turn, in a new process and in a fork, it is the same.
    const before = last.messages.filter((m) => m.role !== "system");
    for (const file of [path, branch(open(path))]) {
      const { first } = await turn(file, ["printf NEXT"]);
      const now = first.messages.filter((m) => m.role !== "system");
      assert.deepEqual(now.slice(0, before.length), before);
    }
  },

  async earlier() {
    const path = fresh();
    await turn(path, [large("ONE")]);
    const { calls } = await turn(path, ["pictx drop\nprintf NEXT"]);
    assert.match(result(required(calls[0]), 0), /^ONE /u);
    assert.equal(result(required(calls[1]), 0), omittedOutput);
  },

  async refusals() {
    const check = async (
      commands: Array<string>,
      why: RegExp,
      kept: RegExp,
    ) => {
      const { last } = await turn(fresh(), commands);
      const text = result(last, -1);
      assert.match(text, /^RAN\n\n"Look" · Exit code: 0/u);
      assert.match(text, no(why));
      assert.match(result(last, -2), kept);
    };
    const drop = "pictx drop\nprintf RAN";
    await check([`${large("ONE")}; exit 3`, drop], /failed/u, /^ONE /u);
    const nothing = await turn(fresh(), [drop]);
    assert.match(result(nothing.last, 0), no(/no earlier output/u));
    await check(
      [large("ONE"), `pictx keep ${"x".repeat(501)}\nprintf RAN`],
      /500 characters/u,
      /^ONE /u,
    );
    await check([large("ONE"), "pictx keep\nprintf RAN"], /500/u, /^ONE /u);
    // A second edit of the same output, after one that ran alone.
    const { last } = await turn(fresh(), [
      large("ONE"),
      "pictx keep FACT",
      drop,
    ]);
    assert.match(result(last, -1), no(/edited already/u));
    assert.equal(result(last, 0), "[Model summary of Bash output] FACT");
    // One reply with several calls.
    fixture.parallelCall = call(large("OTHER"));
    requests.length = 0;
    const two = await turn(fresh(), [large("ONE"), drop]);
    fixture.parallelCall = undefined;
    assert.match(result(two.last, -1), no(/several calls/u));
    assert.match(result(two.last, 0), /^ONE /u);
    assert.match(result(two.last, 1), /^OTHER /u);
    // What cannot be taken apart does not run.
    const joined = await turn(fresh(), [
      large("ONE"),
      "pictx drop && printf RAN",
      "pictx drop\npictx list",
    ]);
    assert.match(result(joined.calls[2] ?? joined.last, -1), /first line/u);
    assert.match(result(joined.calls[2] ?? joined.last, 0), /^ONE /u);
    assert.match(result(joined.last, -1), /call of their own/u);
  },

  /** Results that only a person's action leaves, in a session that goes on. */
  async kept() {
    const drop = "pictx drop\nprintf RAN";
    const text = { type: "text" as const, text: "KEPT" };
    const image = { type: "image" as const, mimeType: "image/png", data: png };
    for (const [change, why] of [
      [
        { details: { piHandQuestion: 1 }, content: [text] },
        /an answer to a question/u,
      ],
      [
        { details: { piHandShow: 1 }, content: [text] },
        /an image shown to you/u,
      ],
      [{ content: [text, image] }, /not plain text/u],
    ] satisfies Array<[object, RegExp]>) {
      const path = fresh();
      await turn(path, ["printf FIRST"]);
      const session = open(path);
      session.appendMessage(user);
      session.appendMessage(assistant);
      session.appendMessage({ ...toolResult, ...change });
      session.appendMessage(stop);
      const { last } = await turn(path, [drop]);
      assert.match(result(last, -1), /^RAN\n/u);
      assert.match(result(last, -1), no(why));
      // An older image goes along as a note, as always.
      assert.match(result(last, 1), /^KEPT(?:\n\[Image evicted: [^\n]+\])?$/u);
    }
    // The person took the edit of the model back.
    const path = fresh();
    await turn(path, [large("ONE"), "pictx drop"]);
    await operator(path, "undo");
    const { last } = await turn(path, [drop]);
    assert.match(result(last, -1), /^RAN\n/u);
    assert.match(result(last, -1), no(/the person has changed that output/u));
    assert.match(result(last, 0), /^ONE /u);
  },

  async undone() {
    const path = fresh();
    const { last } = await turn(path, [large("ONE"), "pictx drop\nprintf A"]);
    assert.equal(result(last, 0), omittedOutput);
    const [id] = callIds(path);
    const undo = await operator(path, "undo");
    assert.ok(undo.notes.some((n) => n.includes("Context saved: restore")));
    const back = await turn(path, ["printf B"]);
    assert.match(result(back.last, 0), /^ONE /u);
    // With the same note as before.
    assert.match(result(back.last, 0), note);
    // Again, and the call stays although the turn is over.
    await operator(path, "undo");
    const again = await turn(path, ["printf C"]);
    assert.equal(result(again.last, 0), omittedOutput);
    await operator(path, `restore ${id}`);
    assert.match(result((await turn(path, ["printf D"])).last, 0), /^ONE /u);
    // The model itself, within the turn.
    const own = fresh();
    await turn(own, [large("ONE"), "pictx drop"]);
    const [target] = callIds(own);
    const restored = await turn(own, [`pictx restore ${target}`, "printf E"]);
    assert.match(result(restored.last, 0), /^ONE /u);
  },

  async limited() {
    for (const [flags, trusted] of [
      [["--hand-confirm-edits"], true],
      [["--hand-read-only"], true],
      [["--no-approve"], false],
    ] as const) {
      const { last, dialogs } = await turn(
        fresh(),
        [large("ONE"), "pictx drop\nprintf RAN"],
        [...selective, ...flags],
      );
      assert.equal(dialogs, 0);
      const system = JSON.stringify(last.messages[0]);
      assert.match(system, /narrower command/u);
      assert.doesNotMatch(system, /pictx drop|pictx keep|break-even/u);
      assert.match(result(last, 0), note);
      assert.match(result(last, 0), /^ONE /u);
      assert.match(result(last, 1), /^RAN\n/u);
      assert.match(result(last, 1), /not applied: /u);
      assert.ok(trusted || !system.includes("Run pictx"));
    }
  },

  async told() {
    const path = fresh();
    const { first } = await turn(path, [large("ONE")]);
    const system = JSON.stringify(first.messages[0]);
    for (const part of [/pictx drop/u, /pictx keep TEXT/u, /narrower/u]) {
      assert.match(system, part);
    }
    assert.doesNotMatch(system, /break-even|one group/u);
    const page = await turn(path, ["pictx"]);
    assert.match(result(page.last, -1), /frees ~\d+ tokens/u);
    assert.doesNotMatch(result(page.last, -1), /break|sent again/u);
  },

  async feedback() {
    const path = fresh();
    const flags = ["--hand-feedback"];
    const { calls, last } = await turn(
      path,
      [large("ONE"), "printf SMALL", "exit 3"],
      flags,
    );
    stays(calls);
    for (const text of results(last)) {
      assert.match(text, /\n\n\[pi-hand: context ~\d+\/100000 tokens\]$/u);
    }
    const later = await turn(path, ["printf MORE"], flags);
    stays([last, ...later.calls]);
  },

  /** What the report shows: one turn with three large searches. */
  async tokens() {
    const searches = ["ONE", "TWO", "THREE"].map(large);
    const end = ["printf A", "printf B"];
    const before = await turn(fresh(), [...searches, ...end], []);
    const [one = "", two = "", three = ""] = searches;
    const after = await turn(fresh(), [
      one,
      `pictx drop\n${two}`,
      `pictx keep It is in src/a.ts\n${three}`,
      `pictx drop\n${end[0]}`,
      required(end[1]),
    ]);
    const rows = [before, after].map(({ calls }) => calls.map(size));
    console.log(`passive:   ${rows[0]?.join(" ")}`);
    console.log(`selective: ${rows[1]?.join(" ")}`);
    assert.ok(required(rows[1]?.at(-1)) < required(rows[0]?.at(-1)) / 2);
  },
};

const only = process.argv[2];
try {
  await mkdir(agent);
  await mkdir(cwd);
  await configure(agent);
  await writeFile(join(agent, "trust.json"), JSON.stringify({ [cwd]: true }));
  fixture.usage = true;
  for (const [name, scene] of Object.entries(scenes)) {
    if (!only || only === name) {
      await scene();
      console.log(`selective: ${name} passed`);
    }
  }
} finally {
  await server.stop(true);
  await rm(home, { recursive: true, force: true });
}
