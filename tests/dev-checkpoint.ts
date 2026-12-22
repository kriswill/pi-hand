import {
  mkdtemp,
  realpath,
  writeFile,
  mkdir,
  cp,
  symlink,
  rm,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { binding } from "../dev/checkpoint-opt-in.ts";
import { seed } from "./checkpoint-seed.ts";
import { promptFor } from "./context-rpc.ts";
import { fixture, configure, server, requests } from "./fixture.ts";
import { rpcTransport } from "../tui/rpc.ts";
import type { Event } from "../tui/rpc.ts";
import { required } from "./required.ts";
const home = await realpath(await mkdtemp(join(tmpdir(), "dev-checkpoint-")));
const root = join(home, "checkout"),
  agent = join(home, "agent");
async function run(path: string, message: string) {
  const events: Array<Event> = [];
  const rpc = rpcTransport(
    {
      cwd: root,
      bin: join(root, "scripts/bun-bin/pi"),
      env: {
        HOME: home,
        PATH: process.env.PATH,
        PI_CODING_AGENT_DIR: agent,
        PI_OFFLINE: "1",
      },
      args: [
        "-e",
        join(root, "scripts/dev-profile.ts"),
        "--standalone-hand",
        "--standalone-hand-client",
        "--standalone-hand-review-v1",
        "--no-extensions",
        "--no-mcp",
        "--provider",
        "localtest",
        "--model",
        "fixture",
        "--session",
        path,
      ],
    },
    (e) => events.push(e),
  );
  const running = rpc.run();
  try {
    return await promptFor(rpc, events)(message);
  } finally {
    rpc.close();
    await running;
  }
}
try {
  await mkdir(agent);
  await mkdir(join(root, ".scratch"), { recursive: true });
  for (const name of [
    "src",
    "dev",
    "scripts",
    "tui",
    "package.json",
    "tests",
  ]) {
    await cp(join(import.meta.dir, "..", name), join(root, name), {
      recursive: true,
    });
  }
  await symlink(
    join(import.meta.dir, "../node_modules"),
    join(root, "node_modules"),
  );
  await configure(agent, false, 8192);
  await writeFile(join(agent, "trust.json"), JSON.stringify({ [root]: true }));
  await writeFile(
    join(agent, "settings.json"),
    JSON.stringify({
      compaction: { enabled: true, keepRecentTokens: 1550, reserveTokens: 768 },
    }),
  );
  const { path } = seed(root, home);
  const sm = SessionManager.open(path, home, root);
  const sibling = required(sm.createBranchedSession(required(sm.getLeafId())));
  const opt = (model: string) =>
    writeFile(
      join(root, ".scratch/working-checkpoint.json"),
      JSON.stringify({
        session: binding(path),
        frontend: process.pid,
        provider: "localtest",
        model,
      }),
      { mode: 0o600 },
    );
  fixture.usage = true;
  fixture.summaryReply = "SUMMARY_FIXTURE";
  fixture.reply = "NORMAL_REPLY";
  await opt("other");
  assert.match(await run(path, "BLOCK"), /Working projection blocked/);
  assert.equal(requests.length, 0);
  await opt("fixture");
  fixture.nextInput = 7800;
  assert.match(await run(path, "EXPERIMENT"), /threshold retry=false ok=true/);
  await run(path, "RESUME");
  assert.match(JSON.stringify(requests.at(-1)), /SUMMARY_FIXTURE/);
  assert.doesNotMatch(JSON.stringify(requests), /DROP_RAW|BRIEF_RAW/);
  requests.length = 0;
  fixture.nextInput = 7800;
  await run(sibling, "CONTROL");
  assert.match(JSON.stringify(requests.at(-1)), /EARLY_DROP_RAW/);
  console.log(
    "Dev opt-in: model refusal, saved session, automatic checkpoint, restart and sibling isolation passed.",
  );
} finally {
  await server.stop(true);
  await rm(home, { recursive: true, force: true });
}
