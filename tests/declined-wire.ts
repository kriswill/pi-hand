// A declined edit in complete requests: every earlier message, not only the
// system prompt, must stay the same. Real Pi, saved sessions, loopback only.
import assert from "node:assert/strict";
import { readFileSync, rmSync } from "node:fs";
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

const refusal = "Not approved. No change. Do not retry automatically.";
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
        ...launch(profile),
      ],
    },
    (e) => events.push(e),
  );
  const running = rpc.run();
  try {
    await steps(
      async (text, turn = {}) =>
        (await converse(events, rpc, text, turn)).calls,
    );
  } finally {
    fixture.sequence = undefined;
    rpc.close();
    await running;
  }
}
const last = (calls: Array<RequestBody>) => required(calls.at(-1));
const refusals = (body: RequestBody) =>
  body.messages.filter((m) => m.role === "tool" && messageText(m) === refusal)
    .length;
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
    assert.equal(refusals(await step("Trim it.", edit)), 1);
    await step("Go on.");
    assert.equal(refusals(await step("And on.", { calls: ["echo six"] })), 1);
    assert.equal(refusals(await step("Trim it now.", edit)), 2);
    assert.equal(refusals(await step("Go on.")), 2);
  });
  return last(all);
}
async function approveAfter(path: string, profile: Profile) {
  await open(path, profile, async (send) => {
    const id = required(commands(path, "echo two")[0]).id;
    const calls = [`pictx exclude ${id}`];
    const applied = last(await send("Trim.", { calls, approve: [true] }));
    assert.match(messageText(required(applied.messages.at(-1))), /^Applied: /u);
    assert.equal(refusals(applied), 2);
    // An applied edit still returns to its saved text: a separate fault.
    const later = last(await send("Go on."));
    assert.deepEqual([refusals(later), queued(later)], [2, 1]);
  });
}
async function scenes(profile: Profile) {
  const path = join(home, `declined-${profile}.jsonl`);
  const before = await decline(path, profile);
  // The file holds what every older version saved: no trace of the answer.
  const saved = readFileSync(path, "utf8");
  assert.ok(saved.includes(pendingResult) && !saved.includes(refusal));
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
    assert.deepEqual([refusals(other), queued(other)], [0, 0]);
  });
  await approveAfter(path, profile);
  return late;
}
async function other(path: string, profile: Profile, expected: Array<number>) {
  await open(copy(path), profile, async (send) => {
    const body = last(await send("Again."));
    assert.deepEqual([refusals(body), queued(body)], expected, profile);
  });
}
async function compacted(path: string, profile: Profile) {
  const notes = await compact(path, 60, profile);
  assert.match(notes, /compacted threshold retry=false ok=true/u);
  await open(path, profile, async (send) => {
    const calls = [...(await send("Go on.")), ...(await send("And on."))];
    const body = required(calls[0]);
    assert.match(JSON.stringify(body.messages), /SUMMARY_FIXTURE/u);
    assert.deepEqual([refusals(body), queued(body)], [1, 0], profile);
    extended(calls, `${profile}: compacted`);
  });
}
async function reset() {
  await configure(agent);
  rmSync(join(agent, "settings.json"), { force: true });
  fixture.usage = undefined;
  fixture.nextInput = undefined;
}
export async function declinedEdits() {
  await reset();
  const paths: Array<[string, Profile]> = [];
  // The source checkout and the installed client, both with --hand-confirm-edits.
  for (const profile of ["source", "ordinary"] as const) {
    paths.push([await scenes(profile), profile]);
  }
  const [path] = required(paths[1]);
  await other(path, "installed", [2, 0]);
  await other(path, "installed-pictx", [0, 2]);
  await other(path, "readonly", [0, 2]);
  await other(path, "installed-custom", [0, 2]);
  for (const [file, profile] of paths) {
    await compacted(file, profile);
    await reset();
  }
}
