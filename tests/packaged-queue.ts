// Cancel a queued prompt in the published package: the real client in a
// terminal, real Pi and captured request bodies. Node and Bun side by side.
//   bun run pack:npm && bun tests/packaged-queue.ts [node|bun]
import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  agent,
  at,
  closeTrap,
  env,
  home,
  launcher,
  project,
  strays,
  write,
} from "./packaged-workspace.ts";
import type { Runtime } from "./packaged-workspace.ts";
import { configure, fixture, requests, server } from "./fixture.ts";
import type { RequestBody } from "./fixture.ts";
import { required } from "./required.ts";
import { terminalDriver } from "./terminal-driver.ts";

type Terminal = ReturnType<typeof terminalDriver>;
const model = ["--provider", "localtest", "--model", "fixture", "--no-mcp"];
const quiet = 700;
// While this file exists, Pi waits between taking a prompt and announcing it.
const gap = at("gap");
write(
  join(agent, "extensions/gap.ts"),
  `import { existsSync } from "node:fs";
export default function (pi) {
  pi.on("turn_start", async () => {
    while (existsSync(${JSON.stringify(gap)})) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  });
}
`,
);

// Each reply waits here, after its first token. A silent one holds back even its
// headers, because Pi announces the reply as soon as those arrive.
let release: Array<() => void> = [];
let silent = false;
let held = true;
async function respond(body: RequestBody) {
  requests.push(body);
  const n = requests.length;
  const chunk = (delta: object, finish_reason: string | null = null) =>
    `data: ${JSON.stringify({
      id: `r${n}`,
      object: "chat.completion.chunk",
      model: "fixture",
      created: 1,
      choices: [{ index: 0, delta, finish_reason }],
    })}\n\n`;
  const encoder = new TextEncoder();
  const wait = held
    ? new Promise<void>((resolve) => {
        release.push(resolve);
      })
    : Promise.resolve();
  if (silent) {
    await wait;
  }
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (text: string) => controller.enqueue(encoder.encode(text));
      send(chunk({ role: "assistant", content: `REPLY-${n} ` }));
      await wait;
      send(chunk({ content: `END-${n}` }));
      send(chunk({}, "stop"));
      send("data: [DONE]\n\n");
      controller.close();
    },
  });
  return new Response(stream, {
    headers: { "Content-Type": "text/event-stream" },
  });
}
fixture.demo = respond;
const finish = () => {
  for (const resolve of release.splice(0)) {
    resolve();
  }
};

// User prompts of one request, in order.
function prompts(body: RequestBody) {
  return body.messages.flatMap((message) => {
    if (message.role !== "user") {
      return [];
    }
    return typeof message.content === "string"
      ? message.content
      : message.content.map((part) =>
          "text" in part && typeof part.text === "string" ? part.text : "",
        );
  });
}
const history = () => prompts(required(requests.at(-1)));
const times = (text: string) =>
  history().filter((prompt) => prompt === text).length;

type Scene = {
  name: string;
  key: "Enter" | "M-Enter";
  // Open the list before the model has said anything.
  silent?: boolean;
  // Pi has already taken the first prompt, but not announced it.
  gap?: boolean;
};
const scenes: Array<Scene> = [
  { name: "follow-ups", key: "M-Enter" },
  { name: "steering", key: "Enter" },
  { name: "before the first token", key: "M-Enter", silent: true },
  { name: "taken in the gap", key: "M-Enter", gap: true },
];

async function until(done: () => boolean, label: string) {
  const end = Date.now() + 15_000;
  while (!done()) {
    assert.ok(Date.now() < end, `Timed out: ${label}`);
    await Bun.sleep(20);
  }
}
async function queue(terminal: Terminal, scene: Scene, texts: Array<string>) {
  for (const [i, text] of texts.entries()) {
    terminal.keys(text, scene.key);
    await terminal.waitFor(`[${i + 1} queued] ↑ review`);
  }
}
// Pi takes GAP as the reply ends. Up must wait, then leave GAP out.
async function openInGap(terminal: Terminal) {
  writeFileSync(gap, "");
  const count = requests.length;
  finish();
  await terminal.waitFor(`END-${count}`);
  await Bun.sleep(quiet);
  terminal.keys("Up");
  await terminal.waitFor("Waiting for Pi to finish this step");
  await Bun.sleep(quiet);
  assert.equal(requests.length, count, "Pi is still in the gap");
  assert.doesNotMatch(terminal.screen(), /Queue paused/u);
  rmSync(gap);
  await terminal.waitFor("Queue paused");
  assert.doesNotMatch(terminal.screen(), /⠿ #\d \w+ {2}GAP/u);
  await until(() => requests.length === count + 1, "the taken prompt");
}
// The reply ends with the list open: nothing may reach the model until it closes.
async function finishAndClose(terminal: Terminal) {
  const count = requests.length;
  finish();
  await terminal.waitFor(`END-${count}`);
  await terminal.waitFor("agent finished");
  await Bun.sleep(quiet);
  assert.equal(requests.length, count, "a request left with the list open");
  held = false;
  terminal.keys("Escape");
  await until(() => times("C") === 1, "C in a request");
  await terminal.waitFor(/queued\]/u, true);
  await Bun.sleep(quiet);
  return count;
}
async function journey(runtime: Runtime, scene: Scene) {
  const { dir } = project();
  const terminal = terminalDriver(dir, env, 15_000);
  requests.length = 0;
  release = [];
  silent = !!scene.silent;
  held = true;
  terminal.start([...launcher(runtime), ...model], 120, 40);
  try {
    await terminal.ready();
    terminal.keys("START", "Enter");
    await until(() => release.length === 1, "the first request");
    if (!silent) {
      await terminal.waitFor("REPLY-1");
    }
    await queue(terminal, scene, [
      ...(scene.gap ? ["GAP"] : []),
      "A",
      "B",
      "C",
    ]);
    if (scene.gap) {
      await openInGap(terminal);
    } else {
      terminal.keys("Up");
      await terminal.waitFor("Queue paused");
      assert.equal(requests.length, 1);
    }
    terminal.keys("Down");
    await terminal.waitFor(/› ⠿ #\d \w+ {2}B/u);
    terminal.keys("\u001b[3~");
    await terminal.waitFor(/⠿ #\d \w+ {2}B/u, true);
    const count = await finishAndClose(terminal);
    const all = ["START", ...(scene.gap ? ["GAP"] : []), "A", "C"];
    assert.deepEqual(history(), all, scene.name);
    for (const body of requests) {
      assert.ok(!prompts(body).includes("B"), "B was cancelled");
    }
    // Follow-ups get a request each; steering may share one.
    if (scene.key === "M-Enter") {
      assert.equal(requests.length, count + 2);
      assert.deepEqual(prompts(required(requests.at(-2))), all.slice(0, -1));
    }
    terminal.keys("/quit", "Enter");
    await terminal.exited;
    console.log(runtime, "QUEUE", scene.name, requests.length, "requests");
  } catch (error) {
    console.error(runtime, scene.name, requests.map(prompts));
    throw error;
  } finally {
    rmSync(gap, { force: true });
    finish();
    terminal.close();
  }
}
const [mode] = process.argv.slice(2);
try {
  if (mode === "node" || mode === "bun") {
    await configure(agent);
    for (const scene of scenes) {
      await journey(mode, scene);
    }
    console.log(mode, "COMPLETE_QUEUE", scenes.length, "journeys");
  } else {
    const parts = ["node", "bun"].map((runtime) =>
      Bun.spawn([process.execPath, import.meta.path, runtime], {
        stdio: ["ignore", "inherit", "inherit"],
      }),
    );
    const codes = await Promise.all(parts.map((part) => part.exited));
    assert.deepEqual(codes, [0, 0]);
    console.log("COMPLETE_QUEUE");
  }
  assert.deepEqual(strays, [], "only the loopback fixture may be contacted");
} finally {
  closeTrap();
  await server.stop(true);
  rmSync(home, { recursive: true, force: true });
}
