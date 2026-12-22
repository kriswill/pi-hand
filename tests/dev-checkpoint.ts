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
import { seed } from "./checkpoint-seed.ts";
import { png, promptFor } from "./context-rpc.ts";
import { fixture, configure, server, requests } from "./fixture.ts";
import { rpcTransport } from "../tui/rpc.ts";
import type { Event } from "../tui/rpc.ts";
import { required } from "./required.ts";
const home = await realpath(await mkdtemp(join(tmpdir(), "dev-checkpoint-")));
const root = join(home, "checkout"),
  agent = join(home, "agent");
function settings(keepRecentTokens: number) {
  return writeFile(
    join(agent, "settings.json"),
    JSON.stringify({
      compaction: { enabled: true, keepRecentTokens, reserveTokens: 768 },
    }),
  );
}
async function run(
  path: string,
  message: string,
  mode: "default" | "off" | "protected" | "feedback" | "virtual" = "default",
) {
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
        ...(mode === "off" ? { PI_HAND_DEV_CHECKPOINTS: "0" } : null),
      },
      args: [
        "-e",
        join(root, "scripts/dev-profile.ts"),
        ...(mode === "virtual"
          ? ["-e", join(root, "tests/checkpoint-virtual.ts")]
          : []),
        "--standalone-hand",
        "--standalone-hand-client",
        "--standalone-hand-review-v1",
        ...(mode === "protected" ? ["--standalone-hand-pictx"] : []),
        ...(mode === "feedback" ? ["--standalone-hand-feedback"] : []),
        "--no-extensions",
        "--no-mcp",
        "--provider",
        "localtest",
        "--model",
        mode === "virtual" ? "router" : "fixture",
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
  await mkdir(root);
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
  await settings(1550);
  const { path } = seed(root, home);
  const sm = SessionManager.open(path, home, root);
  const sibling = required(sm.createBranchedSession(required(sm.getLeafId())));
  // Protected rollover compares original user messages. Branch before the
  // image edits for its successful control and check its refusal separately.
  const protectedPath = required(
    sm.createBranchedSession(
      required(sm.getBranch().findLast((e) => e.type === "message")).id,
    ),
  );
  const imagePath = required(
    sm.createBranchedSession(
      required(sm.getBranch().findLast((e) => e.type === "message")).id,
    ),
  );
  fixture.usage = true;
  fixture.summaryReply = "SUMMARY_FIXTURE";
  fixture.reply = "NORMAL_REPLY";
  fixture.nextInput = 7800;
  assert.match(await run(path, "EXPERIMENT"), /threshold retry=false ok=true/);
  const summaries = requests.filter((req) => !req.tools?.length);
  assert.equal(summaries.length, 1);
  assert.match(JSON.stringify(summaries[0]), /Write a small factual handoff/);
  await run(path, "RESUME");
  assert.match(JSON.stringify(requests.at(-1)), /SUMMARY_FIXTURE/);
  assert.doesNotMatch(JSON.stringify(requests), /DROP_RAW|BRIEF_RAW/);
  requests.length = 0;
  fixture.bashCall = {
    command: "printf FEEDBACK_RESULT",
    description: "Check feedback",
  };
  const notes = await run(path, "FEEDBACK", "feedback");
  assert.doesNotMatch(notes, /Working projection blocked/);
  assert.equal(requests.length, 2);
  const wire = JSON.stringify(requests.at(-1));
  assert.match(wire, /FEEDBACK_RESULT.*pi-hand: context ~/);
  assert.doesNotMatch(wire, /DROP_RAW|BRIEF_RAW/);
  fixture.bashCall = undefined;
  requests.length = 0;
  // Let a completed turn grow past the old full-request guard. The next
  // user input fills the keep budget so Pi can retire the entire turn.
  fixture.reply = "LONG_REPLY " + "z".repeat(26_000);
  await run(path, "GROW");
  fixture.reply = "NORMAL_REPLY";
  requests.length = 0;
  await settings(64);
  fixture.failOnce = "overflow";
  const growth = await run(path, "RECOVER " + "x".repeat(512));
  assert.match(growth, /overflow retry=true ok=true/, growth);
  assert.equal(requests.filter((req) => req.tools?.length).length, 2);
  assert.ok(JSON.stringify(requests[0]).includes("z".repeat(25_000)));
  assert.doesNotMatch(
    JSON.stringify(requests.at(-1)),
    /LONG_REPLY|DROP_RAW|BRIEF_RAW/,
  );
  requests.length = 0;
  await settings(1550);
  fixture.nextInput = 7800;
  await run(sibling, "CONTROL", "off");
  assert.match(JSON.stringify(requests.at(-1)), /EARLY_DROP_RAW/);
  requests.length = 0;
  fixture.nextInput = 7800;
  assert.match(
    await run(protectedPath, "PROTECTED", "protected"),
    /threshold retry=false ok=true/,
  );
  assert.equal(requests.filter((req) => !req.tools?.length).length, 1);
  assert.doesNotMatch(
    JSON.stringify(requests),
    /Write a small factual handoff/,
  );
  requests.length = 0;
  assert.match(
    await run(seed(root, home).path, "GUARD", "protected"),
    /cannot verify protected user history/,
  );
  assert.equal(requests.length, 0);
  fixture.nextInput = 7800;
  assert.match(
    await run(imagePath, "COMPACT IMAGES"),
    /threshold retry=false ok=true/,
  );
  await run(imagePath, "RESUME IMAGES");
  const resumed = JSON.stringify(requests.at(-1));
  assert.ok(!resumed.includes(png));
  const refs = resumed.match(/img-[a-f0-9]{20}-\d+/g) ?? [];
  assert.equal(refs.length, 2);
  fixture.bashCall = {
    command: `pictx image ${required(refs[0])}`,
    description: "Recall carried image",
  };
  fixture.repeat = requests.length + 1;
  await run(imagePath, "RECHECK IMAGES");
  assert.equal(JSON.stringify(requests.at(-1)).split(png).length, 2);
  fixture.bashCall = undefined;
  fixture.repeat = undefined;
  requests.length = 0;
  const virtual = join(home, "virtual.jsonl");
  const routed = await run(virtual, "ROUTE", "virtual");
  assert.doesNotMatch(routed, /Working projection blocked/);
  assert.equal(requests.length, 1);
  assert.ok(requests[0]?.tools?.length);
  assert.match(JSON.stringify(requests[0]), /ROUTE/);
  console.log(
    "Dev default: working prompt, automatic checkpoint, fresh process resume, explicit opt-out and protected rollover passed.",
  );
} finally {
  await server.stop(true);
  await rm(home, { recursive: true, force: true });
}
