// The scenes of tests/selective.ts: a home of their own, one turn of real Pi, and what it sent.
import { SessionManager } from "@earendil-works/pi-coding-agent";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { configure, fixture, messageText, server } from "./fixture.ts";
import type { RequestBody } from "./fixture.ts";
import { rpcTurn } from "./pictx-rpc.ts";
import { required } from "./required.ts";

export const home = await realpath(
  await mkdtemp(join(tmpdir(), "pi-hand-select-")),
);
const agent = join(home, "agent");
export const cwd = join(home, "project");
export const env = {
  HOME: home,
  TMPDIR: home,
  PATH: process.env.PATH,
  PI_CODING_AGENT_DIR: agent,
  PI_OFFLINE: "1",
};
export const selective = ["--hand-strategy", "selective"];
export const open = (path: string) => SessionManager.open(path, home, cwd);
let count = 0;
export const fresh = () => join(home, `session-${++count}.jsonl`);

type Call = { command: string; description?: string };
export const call = (command: string): Call => ({
  command,
  description: "Look",
});
/** Large, and told apart by its mark. */
export const large = (mark: string) =>
  `printf '${mark} '; seq 1 1500 | tr '\\n' ' '`;
export async function turn(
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
export const operator = (path: string, line: string) =>
  rpcTurn({
    cwd,
    env,
    path,
    flags: selective,
    message: `/hand context ${line}`,
    approve: true,
  });
export const results = (body: RequestBody) =>
  body.messages.filter((m) => m.role === "tool").map(messageText);
export const result = (body: RequestBody, at: number) =>
  required(results(body).at(at));
export const note =
  /\n\n\[pi-hand: this output ~(\d+) tokens; context ~(\d+)\/100000 tokens\]$/u;
/** Nothing that was sent once is different in a later request. */
export function stays(calls: Array<RequestBody>) {
  for (const [i, body] of calls.entries()) {
    const next = calls[i + 1]?.messages.slice(0, body.messages.length);
    if (next) {
      assert.deepEqual(next, body.messages, `request ${i + 2}`);
    }
  }
}
export function entries(path: string) {
  return open(path)
    .getBranch()
    .flatMap((e) => (e.type === "message" ? [{ id: e.id, m: e.message }] : []));
}
export const callIds = (path: string) =>
  entries(path).flatMap(({ id, m }) =>
    m.role === "assistant" && m.content.some((c) => c.type === "toolCall")
      ? [id]
      : [],
  );

/** Runs them, or the one that is named. */
export async function play(
  scenes: Record<string, () => Promise<void>>,
  only: string | undefined,
) {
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
}
