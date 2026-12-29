// Declined and applied edits in complete requests: every earlier message, not
// only the system prompt, must stay the same. Real Pi, saved sessions, loopback only.
import assert from "node:assert/strict";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { pendingResult } from "../src/context/proposals.ts";
import { rpcTransport } from "../tui/rpc.ts";
import type { Event } from "../tui/rpc.ts";
import { agent, checkout, converse, env } from "./config-rpc.ts";
import {
  branch,
  compact,
  copy,
  home,
  launch,
} from "./dev-receipts-workspace.ts";
import type { Profile } from "./dev-receipts-workspace.ts";
import { configure, fixture, messageText } from "./fixture.ts";
import type { RequestBody } from "./fixture.ts";
import { required } from "./required.ts";

const notApplied = "Not applied. No change. Do not retry automatically.";
type Turn = Parameters<typeof converse>[3];
type Send = (
  text: string,
  turn?: Turn,
) => Promise<Awaited<ReturnType<typeof converse>>["calls"]>;

// One Pi process with several prompts. A second one on the same path resumes.
async function open(
  path: string,
  profile: Profile,
  steps: (send: Send) => Promise<void>,
  before: Array<string> = [],
  notes: Array<string> = [],
) {
  const events: Array<Event> = [];
  const rpc = rpcTransport(
    {
      cwd: checkout,
      env,
      bin: join(checkout, "scripts/bun-bin/pi"),
      args: [
        "--no-extensions",
        "--no-mcp",
        "--provider",
        "localtest",
        "--model",
        "fixture",
        "--session",
        path,
        ...before,
        ...launch(profile),
      ],
    },
    (e) => events.push(e),
  );
  const running = rpc.run();
  try {
    await steps(async (text, turn = {}) => {
      const run = await converse(events, rpc, text, turn);
      notes.push(...run.notes);
      return run.calls;
    });
  } finally {
    fixture.sequence = undefined;
    rpc.close();
    await running;
  }
}
const last = (calls: Array<RequestBody>) => required(calls.at(-1));
const unapplied = (body: RequestBody) =>
  body.messages.filter(
    (m) => m.role === "tool" && messageText(m) === notApplied,
  ).length;
const queued = (body: RequestBody) =>
  body.messages.filter(
    (m) => m.role === "tool" && messageText(m) === pendingResult,
  ).length;
// Each request repeats the one before it, system prompt and tools included.
function extended(calls: Array<RequestBody>, label: string) {
  for (const [i, next] of calls.slice(1).entries()) {
    const { messages, tools } = required(calls[i]);
    assert.deepEqual(next.messages.slice(0, messages.length), messages, label);
    assert.deepEqual(next.tools, tools, label);
  }
}
const commands = (path: string, prefix: string) =>
  branch(path).filter(
    (e) =>
      e.type === "message" &&
      e.message.role === "assistant" &&
      e.message.content.some(
        (c) =>
          c.type === "toolCall" &&
          String(c.arguments.command).startsWith(prefix),
      ),
  );
function fork(path: string, leaf: string) {
  const manager = SessionManager.open(path, home, checkout);
  return required(manager.createBranchedSession(leaf));
}

async function decline(path: string, profile: Profile) {
  const all: Array<RequestBody> = [];
  await open(path, profile, async (send) => {
    const step = async (text: string, turn?: Turn) => {
      const calls = await send(text, turn);
      all.push(...calls);
      extended(all, `${profile}: ${text}`);
      return last(calls);
    };
    await step("Look.", { calls: ["echo one", "echo two"] });
    const id = required(commands(path, "echo one")[0]).id;
    const edit = { calls: [`pictx exclude ${id}`], approve: [false] };
    assert.equal(unapplied(await step("Trim it.", edit)), 1);
    await step("Go on.");
    assert.equal(unapplied(await step("And on.", { calls: ["echo six"] })), 1);
    assert.equal(unapplied(await step("Trim it now.", edit)), 2);
    assert.equal(unapplied(await step("Go on.")), 2);
  });
  return last(all);
}
async function approveAfter(path: string, profile: Profile) {
  await open(path, profile, async (send) => {
    const id = required(commands(path, "echo two")[0]).id;
    const calls = [`pictx exclude ${id}`];
    const applied = last(await send("Trim.", { calls, approve: [true] }));
    assert.match(
      messageText(required(applied.messages.at(-1))),
      /^Applied at this step: /u,
    );
    assert.equal(unapplied(applied), 2);
    const later = [...(await send("Go on.")), ...(await send("And on."))];
    extended([applied, ...later], `${profile}: approved`);
    assert.deepEqual([unapplied(last(later)), queued(last(later))], [2, 0]);
  });
}
const outcomes = (body: RequestBody) =>
  body.messages.flatMap((m) =>
    m.role === "tool" && messageText(m).startsWith("Applied at this step: ")
      ? [messageText(m)]
      : [],
  );
const receipt = (action: string) =>
  `Applied at this step: ${action} (1 Bash pair, automatic). History preserved. Later changes do not show here.`;
const omitted = receipt("exclude"),
  summarized = receipt("summary");
// The installed client as people start it: no flags, so edits apply unasked.
async function automatic() {
  const profile = "installed",
    path = join(home, "applied.jsonl");
  const seen: Array<RequestBody> = [];
  let early = "";
  // Compares with the request before, except where an edit changes a pair.
  const step = async (send: Send, text: string, calls: Array<string> = []) => {
    const sent = await send(text, { calls });
    seen.push(...sent);
    extended(seen, `${profile}: ${text}`);
    return last(sent);
  };
  const edit = async (send: Send, command: string) => {
    const sent = await send("Trim it.", { calls: [command] });
    extended([...seen, required(sent[0])], command);
    seen.splice(0, seen.length, last(sent));
    return last(sent);
  };
  await open(path, profile, async (send) => {
    await step(send, "Look.", ["echo one", "echo two", "echo three"]);
    early = required(branch(path).at(-1)).id;
    const [one, two] = ["echo one", "echo two"].map(
      (c) => required(commands(path, c)[0]).id,
    );
    assert.deepEqual(outcomes(await edit(send, `pictx exclude ${one}`)), [
      omitted,
    ]);
    await step(send, "Go on.");
    await step(send, "And on.", ["echo six"]);
    // Two edits in a row: the second must not change the text of the first.
    const both = await edit(send, `pictx summarize ${two} Two was printed`);
    assert.deepEqual(outcomes(both), [omitted, summarized]);
    await step(send, "Go on.");
    await step(send, "And on.");
  });
  const saved = readFileSync(path, "utf8");
  assert.ok(saved.includes(pendingResult) && !saved.includes("Applied at"));
  const before = fork(path, early),
    after = fork(path, required(branch(path).at(-1)).id);
  for (const file of [copy(path), after]) {
    await open(file, profile, async (send) => {
      extended([...seen, ...(await send("Again."))], "applied: resumed");
    });
  }
  await open(before, profile, async (send) => {
    const other = last(await send("Again."));
    assert.deepEqual([outcomes(other), queued(other)], [[], 0]);
  });
  await reused(copy(path), required(seen.at(-1)));
  await undo(path, required(seen.at(-1)));
  await compactApplied(after);
}
// A provider can use the ID of an earlier call again. The outcomes stay.
async function reused(path: string, before: RequestBody) {
  for (const command of ["pictx exclude", "pictx summarize"]) {
    await open(path, "installed", async (send) => {
      fixture.callId = wireId(path, command);
      const calls = await send("Look.", { calls: ["echo seven"] });
      fixture.callId = undefined;
      calls.push(...(await send("Go on.")));
      extended([before, ...calls], `applied: ID of ${command} used again`);
      before = last(calls);
      assert.deepEqual(outcomes(before), [omitted, summarized]);
    });
  }
}
// JSON can spell an ID in more than one way.
async function escaped() {
  await open(join(home, "escaped.jsonl"), "installed", async (send) => {
    const path = join(home, "escaped.jsonl");
    await send("Look.", { calls: ["echo one", "echo two"] });
    const [one, two] = ["echo one", "echo two"].map(
      (c) => required(commands(path, c)[0]).id,
    );
    const code = required(one?.codePointAt(0)).toString(16).padStart(4, "0");
    const calls = [`pictx tidy ["\\u${code}${one?.slice(1)}","${two}"]`];
    const edited = last(await send("Trim them.", { calls }));
    const later = [...(await send("Go on.")), ...(await send("And on."))];
    extended([edited, ...later], "applied: escaped ID");
    assert.match(outcomes(last(later)).join("|"), /: tidy \(2 Bash pairs, /u);
  });
}
// Only an old outcome, and another extension changes the requests: say nothing.
async function rewritten(path: string) {
  const notes: Array<string> = [];
  const rewrite = ["-e", join(checkout, "tests/context-rewrite.ts")];
  await open(
    copy(path),
    "ordinary",
    async (send) => {
      const body = last(await send("Again."));
      assert.match(JSON.stringify(body.messages), /REWRITTEN/u);
      assert.deepEqual([unapplied(body), queued(body)], [0, 2]);
    },
    rewrite,
    notes,
  );
  assert.deepEqual(
    notes.filter((n) => n.startsWith("Working context unchanged")),
    [],
  );
}
// A request without the given Bash pairs: all that an edit or its undo changes.
function without(body: RequestBody, ids: Array<string>) {
  const messages = body.messages.filter(
    (m) =>
      !ids.includes(m.tool_call_id ?? "") &&
      !m.tool_calls?.some((c) => ids.includes(c.id)),
  );
  return { ...body, messages };
}
function wireId(path: string, command: string) {
  const [entry] = commands(path, command);
  const part =
    entry?.type === "message" && entry.message.role === "assistant"
      ? entry.message.content.find((c) => c.type === "toolCall")
      : undefined;
  return required(part).id;
}
async function undo(path: string, before: RequestBody) {
  const edited = [wireId(path, "echo one"), wireId(path, "echo two")];
  const all = [without(before, edited)];
  for (const [action, shown] of [
    ["undo", 1],
    ["reset", 2],
  ] as const) {
    await open(path, "installed", async (send) => {
      await send(`/standalone-hand context ${action}`, { approve: [true] });
      const calls = [...(await send("Go on.")), ...(await send("And on."))];
      extended(calls, `applied: ${action}`);
      // The edited output is back; what happened then is not rewritten.
      const text = JSON.stringify(required(calls[0]).messages);
      const back = [String.raw`two\n\n`, String.raw`one\n\n`].filter((t) =>
        text.includes(`"${t}`),
      );
      assert.equal(back.length, shown, action);
      assert.deepEqual(outcomes(last(calls)), [omitted, summarized]);
      all.push(...calls.map((body) => without(body, edited)));
      extended(all, `applied: ${action}, unedited part`);
      before = last(calls);
    });
  }
  await open(path, "installed", async (send) => {
    extended([before, ...(await send("Again."))], "applied: reset, resumed");
  });
}
async function compactApplied(path: string) {
  const notes = await compact(path, 60, "installed");
  assert.match(notes, /compacted threshold retry=false ok=true/u);
  await open(path, "installed", async (send) => {
    const calls = [...(await send("Go on.")), ...(await send("And on."))];
    const body = required(calls[0]);
    assert.match(JSON.stringify(body.messages), /SUMMARY_FIXTURE/u);
    assert.deepEqual([outcomes(body), queued(body)], [[summarized], 0]);
    extended(calls, "applied: compacted");
  });
  await reset();
}
async function scenes(profile: Profile) {
  const path = join(home, `declined-${profile}.jsonl`);
  const before = await decline(path, profile);
  // The file holds what every older version saved: no trace of the answer.
  const saved = readFileSync(path, "utf8");
  assert.ok(saved.includes(pendingResult) && !saved.includes(notApplied));
  const [first] = commands(path, "pictx exclude");
  const at = branch(path).findIndex((e) => e.id === first?.id);
  const early = fork(path, required(branch(path)[at - 2]).id);
  const late = fork(path, required(branch(path).at(-1)).id);
  for (const file of [path, late]) {
    await open(file, profile, async (send) => {
      extended([before, ...(await send("Again."))], `${profile}: resumed`);
    });
  }
  await open(early, profile, async (send) => {
    const other = last(await send("Again."));
    assert.deepEqual([unapplied(other), queued(other)], [0, 0]);
  });
  await approveAfter(path, profile);
  return late;
}
// One file, two branches from the same pending result. What A decides after the
// fork must not reach B, neither in its process nor after a resume.
async function siblings(approve: boolean) {
  const profile = "ordinary",
    a = join(home, `sibling-${approve}.jsonl`);
  await open(a, profile, async (send) => {
    await send("Look.", { calls: ["echo one"] });
    const id = required(commands(a, "echo one")[0]).id;
    const calls = [`pictx exclude ${id}`];
    await send("Trim it.", { calls, approve: [approve] });
    await send("Go on.");
  });
  // Pi only appends: this is the file as it was at the pending result.
  const lines = readFileSync(a, "utf8").trimEnd().split("\n");
  const cut = lines.findIndex((line) => line.includes(pendingResult)) + 1;
  const shared = lines.slice(0, cut);
  const b = join(home, `sibling-${approve}-b.jsonl`);
  writeFileSync(b, shared.join("\n") + "\n");
  const sent: Array<RequestBody> = [];
  await open(b, profile, async (send) => {
    sent.push(...(await send("Go B.")), ...(await send("And B.")));
  });
  assert.deepEqual([unapplied(last(sent)), outcomes(last(sent))], [1, []]);
  // Now both branches in one file, with B's entries last and so current.
  const both = join(home, `sibling-${approve}-both.jsonl`);
  const own = readFileSync(b, "utf8").trimEnd().split("\n").slice(cut);
  writeFileSync(both, [...lines, ...own].join("\n") + "\n");
  assert.equal(readFileSync(both, "utf8").includes("pi-hand:context"), approve);
  for (const text of ["Again.", "Once more."]) {
    const bodies: Array<Array<RequestBody>> = [];
    for (const file of [b, both]) {
      await open(file, profile, async (send) => {
        bodies.push(await send(text));
      });
    }
    assert.deepEqual(bodies[1], bodies[0], `sibling: ${text}`);
    sent.push(...required(bodies[1]));
    extended(sent, `sibling: ${text}`);
  }
}
async function other(path: string, profile: Profile, expected: Array<number>) {
  await open(copy(path), profile, async (send) => {
    const body = last(await send("Again."));
    assert.deepEqual([unapplied(body), queued(body)], expected, profile);
  });
}
async function compacted(path: string, profile: Profile) {
  const notes = await compact(path, 60, profile);
  assert.match(notes, /compacted threshold retry=false ok=true/u);
  await open(path, profile, async (send) => {
    const calls = [...(await send("Go on.")), ...(await send("And on."))];
    const body = required(calls[0]);
    assert.match(JSON.stringify(body.messages), /SUMMARY_FIXTURE/u);
    assert.deepEqual([unapplied(body), queued(body)], [1, 0], profile);
    extended(calls, `${profile}: compacted`);
  });
}
async function reset() {
  await configure(agent);
  rmSync(join(agent, "settings.json"), { force: true });
  fixture.usage = undefined;
  fixture.nextInput = undefined;
}
export async function settledOutcomes() {
  await reset();
  await automatic();
  await escaped();
  await siblings(true);
  await siblings(false);
  const paths: Array<[string, Profile]> = [];
  // The source checkout and the installed client, both with --hand-confirm-edits.
  for (const profile of ["source", "ordinary"] as const) {
    paths.push([await scenes(profile), profile]);
  }
  const [path] = required(paths[1]);
  await rewritten(path);
  await other(path, "installed", [2, 0]);
  await other(path, "installed-pictx", [0, 2]);
  await other(path, "readonly", [0, 2]);
  await other(path, "installed-custom", [0, 2]);
  for (const [file, profile] of paths) {
    await compacted(file, profile);
    await reset();
  }
}
