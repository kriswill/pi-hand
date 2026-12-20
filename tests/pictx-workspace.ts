// Isolated real RPC sessions; inspect the literal payload, not just the tool callback.
import { mkdtemp, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { turns } from "./pictx-rpc.ts";

const bytes = (v: unknown) => Buffer.byteLength(JSON.stringify(v));

const home = await realpath(await mkdtemp(join(tmpdir(), "pi-hand-pictx-")));
const agent = join(home, "agent"),
  cwd = join(home, "project");
const env = {
  HOME: home,
  TMPDIR: home,
  PATH: process.env.PATH,
  PI_CODING_AGENT_DIR: agent,
  PI_OFFLINE: "1",
};
const session = join(home, "test.jsonl");
const flags = ["--hand-pictx"];
const run = turns(cwd, env, flags);

export { run, home, agent, cwd, env, session, flags, bytes };
