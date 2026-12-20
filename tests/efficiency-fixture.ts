import { branch as forkSession } from "./branches.ts";
import { required } from "./required.ts";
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
import { configure, fixture, server } from "./fixture.ts";
import { rpcTurn } from "./pictx-rpc.ts";
const home = await realpath(
  await mkdtemp(join(tmpdir(), "pi-hand-efficiency-")),
);
const agent = join(home, "agent"),
  cwd = join(home, "project");
const env = {
  HOME: home,
  TMPDIR: home,
  PATH: process.env.PATH,
  PI_CODING_AGENT_DIR: agent,
  PI_OFFLINE: "1",
};
const flags = ["--hand-pictx", "--hand-proposals", "--hand-feedback"];
const open = (path: string) => SessionManager.open(path, home, cwd);
export async function runMeasures(measure: (old: boolean) => Promise<void>) {
  try {
    await mkdir(agent);
    await mkdir(cwd);
    await configure(agent);
    fixture.usage = true;
    for (const [name, size] of [
      ["a", 16_384],
      ["b", 8192],
      ["decision", 24_576],
    ] as const) {
      await writeFile(join(cwd, name), `${name}:`.padEnd(size, "x"));
    }
    await measure(true);
    await measure(false);
    assert.equal(await readFile(join(cwd, "runs"), "utf8"), "a\nb\na\nb\n");
  } finally {
    await server.stop(true);
    await rm(home, { recursive: true, force: true });
  }
}
export async function seed(old: boolean) {
  const path = join(home, old ? "old.jsonl" : "recent.jsonl");
  const logs = ["a", "b"].map((name) => ({
    command: `echo ${name} >> runs; cat ${name}`,
    description: `Obsolete build ${name}`,
  }));
  const other = Array.from({ length: 11 }, (_, i) => ({
    command: `printf warning${i}`,
    description: `Keep warning ${i}`,
  }));
  const keep = {
    command: "cat decision",
    description: "Signed current decision",
  };
  const command = [...(old ? [...logs, ...other] : [...other, ...logs]), keep];
  const seeded = await rpcTurn({
    cwd,
    env,
    path,
    flags,
    command,
    message: "Keep the API stable. Check 14 artifacts.",
  });
  assert.equal(seeded.errors + seeded.dialogs, 0);
  const base = open(path);
  const ids = base
    .getBranch()
    .flatMap((e) =>
      e.type === "message" &&
      e.message.role === "assistant" &&
      e.message.stopReason === "toolUse"
        ? [e.id]
        : [],
    );
  assert.equal(ids.length, command.length);
  const targets = logs.map((log) => required(ids[command.indexOf(log)]));
  const pages = old ? 3 : 1;
  const plan = ["pictx list", "pictx list 2", "pictx list 3"]
    .slice(0, pages)
    .concat(targets.map((id) => `pictx exclude ${id}`));
  const fork = () => forkSession(open(path), base.getLeafId());
  return { fork, plan, pages, logs, ids, targets, keep };
}

export { cwd, env, flags, open };
