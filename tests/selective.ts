// The strategy `selective` against the loopback provider: the size of a large output, and
// what the model can do with it in the same turn. All checks look at the requests that were
// really sent. Real Pi RPC, each turn in a process of its own, so every turn is a resume.
import { estimateTokens } from "@earendil-works/pi-coding-agent";
import assert from "node:assert/strict";
import { mkdir, rm, writeFile } from "node:fs/promises";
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
import { fixture, pi, requests } from "./fixture.ts";
import type { RequestBody } from "./fixture.ts";
import { rpcTurn } from "./pictx-rpc.ts";
import { factsScene } from "./selective-facts.ts";
import { required } from "./required.ts";
import {
  call,
  callIds,
  cwd,
  entries,
  env,
  fresh,
  home,
  large,
  note,
  open,
  operator,
  play,
  result,
  results,
  selective,
  stays,
  turn,
} from "./selective-lab.ts";

/** The one line that says why there is no edit, below the usual result. */
const no = (why: RegExp) =>
  new RegExp(
    `\\n\\n\\[pi-hand: pictx (?:drop|keep) not applied: [^\\n]*${why.source}[^\\n]*\\]$`,
    "u",
  );
/** As Pi counts: a token for four characters. */
const size = (body: RequestBody) =>
  Math.ceil(JSON.stringify(body.messages).length / 4);

const tools = (bodies: Array<RequestBody>) =>
  JSON.stringify(required(bodies[0]).tools);
/** The system prompt of a session with these flags. */
const said = async (flags: Array<string>) =>
  JSON.stringify((await turn(fresh(), ["printf A"], flags)).first.messages[0]);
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
      "pictx keep The port is 8080\npictx run\nprintf SECOND",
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
      [large("ONE"), `pictx keep ${"x".repeat(501)}\npictx run\nprintf RAN`],
      /501 characters, at most 500 fit/u,
      /^ONE /u,
    );
    await check(
      [large("ONE"), "pictx keep\npictx run\nprintf RAN"],
      /need some text/u,
      /^ONE /u,
    );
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
    assert.match(
      result(joined.calls[2] ?? joined.last, -1),
      /line of its own/u,
    );
    assert.match(result(joined.calls[2] ?? joined.last, 0), /^ONE /u);
    assert.match(result(joined.last, -1), /call of their own/u);
  },

  facts: factsScene,

  /** The page says what the two act on, and whether they can now: as the edit itself. */
  async page() {
    const drop = "pictx drop\nprintf RAN";
    const look = async (commands: Array<string>, now: RegExp, sent: RegExp) => {
      const { calls, last } = await turn(fresh(), [...commands, "pictx", drop]);
      const text = result(required(calls.at(-2)), -1);
      assert.match(text, now);
      assert.equal(text.split(/\bdrop\b/u).length, 2, text);
      assert.match(
        text,
        /last Bash output, if it is eligible, whatever its size/u,
      );
      assert.match(result(last, commands.length - 1), sent);
      assert.match(result(last, -1), /^RAN\n/u);
      return result(last, -1);
    };
    await look(
      [large("ONE")],
      /Now: yes, 6\.\d KiB/u,
      /^\[Bash output omitted\]$/u,
    );
    // The small one came last.
    await look(
      [large("ONE"), "printf SMALL"],
      /Now: yes, \d\d B/u,
      /^\[Bash output omitted\]$/u,
    );
    const failed = await look(
      [`${large("ONE")}; exit 3`],
      /Now: no, the command failed/u,
      /^ONE /u,
    );
    assert.match(failed, no(/the command failed/u));
    const edited = await look(
      [large("ONE"), "pictx keep FACT"],
      /Now: no, that output was edited already/u,
      /^Kept /u,
    );
    assert.match(edited, no(/edited already/u));
    const first = await turn(fresh(), ["pictx"]);
    assert.match(
      result(first.last, -1),
      /Now: no, there is no earlier output/u,
    );
    for (const commands of [[large("ONE"), "pictx"], ["pictx"]]) {
      fixture.parallelCall = call(large("OTHER"));
      requests.length = 0;
      const { last } = await turn(fresh(), commands);
      fixture.parallelCall = undefined;
      const text = required(results(last).find((s) => s.includes("Now: ")));
      assert.match(text, /Now: no, several calls in one reply/u);
    }
  },

  /** The tool names the two actions only where they apply. */
  async offered() {
    const names = /pictx (?:drop|keep)/u;
    const acts = await turn(fresh(), ["printf A", "printf B"]);
    assert.match(tools(acts.calls), names);
    for (const body of acts.calls) {
      assert.deepEqual(body.tools, acts.first.tools);
    }
    const custom = ["--system-prompt", "EXPLICIT"];
    for (const more of [custom, ["--hand-confirm-edits"], ["--no-approve"]]) {
      const { calls } = await turn(
        fresh(),
        ["printf A"],
        [...selective, ...more],
      );
      assert.doesNotMatch(tools(calls), names, more[0]);
    }
    const own = ["-e", join(import.meta.dir, ".."), "--hand", ...selective];
    const model = ["--provider", "localtest", "--model", "fixture"];
    for (const mode of [["-p"], ["--mode", "json"]]) {
      requests.length = 0;
      const one = Bun.spawn(
        [
          required(pi),
          ...mode,
          "--no-extensions",
          "--no-mcp",
          "--no-session",
          ...model,
          ...own,
          "Go on.",
        ],
        { cwd, env, stdin: "ignore", stdout: "ignore", stderr: "inherit" },
      );
      assert.equal(await one.exited, 0);
      assert.match(tools(requests), /Run edits and recall alone/u);
      assert.doesNotMatch(JSON.stringify(requests), names, mode.join(" "));
    }
    const raw = await rpcTurn({
      cwd,
      env,
      path: fresh(),
      flags: own,
      message: "Go on.",
      stock: true,
    });
    assert.match(tools(raw.calls), /Run edits and recall alone/u);
    assert.doesNotMatch(JSON.stringify(raw.calls), names);
  },

  /** With each setting of `guide`. */
  async guides() {
    const folder = join(home, ".config/pi-hand");
    await mkdir(folder, { recursive: true });
    const file = join(folder, "config.toml");
    for (const guide of ["off", "first-call", "inline"]) {
      await writeFile(file, `[pictx]\nguide = "${guide}"\n`);
      const acts = await said(selective);
      assert.match(acts, /large successful output/u, guide);
      assert.match(acts, /pictx drop/u, guide);
      const less = await said([...selective, "--hand-read-only"]);
      assert.match(less, /large successful output/u, guide);
      assert.doesNotMatch(less, /pictx drop|pictx keep/u, guide);
      assert.doesNotMatch(await said([]), /large successful|pictx drop/u);
    }
    await rm(file);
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
    for (const part of [
      /pictx drop/u,
      /pictx keep TEXT/u,
      /narrower/u,
      /large successful output/u,
      // Older output, too.
      /When a piece of work is done, run pictx/u,
      /that the work ahead does not need/u,
      /exactly `pictx run`/u,
      /last Bash output, if it is eligible, whatever its size/u,
      /Commands with an ID: [^"]*earlier completed turns/u,
    ]) {
      assert.match(system, part);
    }
    assert.doesNotMatch(system, /break-even|one group|Eligible: /u);
    const empty = await turn(fresh(), ["pictx"]);
    assert.match(
      result(empty.last, -1),
      /^No results for commands with an ID/mu,
    );
    assert.doesNotMatch(result(empty.last, -1), /^No eligible results/mu);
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
      `pictx keep It is in src/a.ts\npictx run\n${three}`,
      `pictx drop\n${end[0]}`,
      required(end[1]),
    ]);
    const rows = [before, after].map(({ calls }) => calls.map(size));
    console.log(`passive:   ${rows[0]?.join(" ")}`);
    console.log(`selective: ${rows[1]?.join(" ")}`);
    assert.ok(required(rows[1]?.at(-1)) < required(rows[0]?.at(-1)) / 2);
  },
};

await play(scenes, process.argv[2]);
