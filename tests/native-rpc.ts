import { messageText } from "./fixture.ts";
import { required } from "./required.ts";
import { setTimeout as sleep } from "node:timers/promises";
// Installed native CLI acceptance probe. No account, real project or tmux needed.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { configure, fixture, requests, server } from "./fixture.ts";
import { connect } from "../tui/rpc.ts";
import type { Event } from "../tui/rpc.ts";
import { fixtureShell, isolatedEnv, backend } from "../tui/platform.ts";

const root = await mkdtemp(join(tmpdir(), "pi hand native "));
const cwd = join(root, "project's Δ"),
  agent = join(root, "agent"),
  session = join(root, "operator's work.jsonl");
const runtime = backend();
const env = isolatedEnv(root, agent);
async function probe(kind: "start" | "resume" | "disabled") {
  const events: Array<Event> = [];
  const api = connect(
    {
      ...runtime,
      cwd,
      env,
      args: [
        "--no-extensions",
        "--no-mcp",
        "--provider",
        "localtest",
        "--model",
        "fixture",
        ...(kind === "disabled"
          ? ["--no-tools", "--no-session"]
          : ["--session", session]),
      ],
    },
    (e) => events.push(e),
  );
  const running = api.run();
  let done = false;
  void running.then(
    () => {
      done = true;
    },
    () => {
      done = true;
    },
  );
  try {
    api.send(
      kind === "resume"
        ? { type: "get_messages" }
        : { type: "prompt", message: "Synthetic Windows integration check" },
    );
    const deadline = Date.now() + 30_000;
    for (;;) {
      if (Date.now() > deadline || done) {
        throw Error(
          `Pi RPC stopped or timed out during ${kind}. Check Node and Git Bash.`,
        );
      }
      const e = events.shift();
      if (!e) {
        await sleep(10);
        continue;
      }
      if (checkReply(e, kind)) {
        break;
      }
    }
  } finally {
    api.close();
    await running;
  }
}
try {
  await mkdir(cwd);
  await mkdir(agent);
  await configure(agent);
  fixtureShell(agent);
  await writeFile(join(cwd, "native input.txt"), "Café Δ — file verified\n");
  fixture.bashCall = {
    description: "Check Git Bash and Unicode file paths",
    command: `test -n "$BASH_VERSION" && cat 'native input.txt'`,
  };
  await probe("start");
  assert.equal(requests.length, 2);
  const [initial, last] = requests;
  assert.deepEqual(
    required(initial).tools?.map((t) => t.function.name),
    ["bash"],
  );
  assert.ok(
    required(
      required(initial).tools?.[0],
    ).function.parameters.required.includes("description"),
  );
  assert.equal(required(last).messages.at(-1)?.role, "tool");
  assert.match(
    messageText(required(required(last).messages.at(-1))),
    /Café Δ — file verified[\s\S]*Exit code: 0/,
  );
  await probe("resume");
  assert.equal(requests.length, 2);
  fixture.bashCall = undefined;
  await probe("disabled");
  assert.equal(requests.length, 3);
  assert.equal(required(requests[2]).tools?.length ?? 0, 0);
  console.log(
    `Native Pi RPC (${process.platform}): Bash, Unicode, session resume without replay, no-tools passed.`,
  );
} finally {
  await server.stop(true);
  await rm(root, { recursive: true, force: true, maxRetries: 4 });
}

function checkReply(e: Event, kind: string) {
  if (e.type === "extension_error" || (e.type === "response" && !e.success)) {
    throw Error(e.error);
  }
  if (
    kind === "resume" &&
    e.type === "response" &&
    e.command === "get_messages" &&
    e.success
  ) {
    assert.deepEqual(
      e.data.messages.filter((m) => m.role !== "system").map((m) => m.role),
      ["user", "assistant", "toolResult", "assistant"],
    );
    return true;
  }
  if (e.type === "agent_end" && kind !== "resume") {
    return true;
  }
  return false;
}
