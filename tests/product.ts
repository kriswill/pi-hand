import { messageText } from "./fixture.ts";
import { objectJSON, field } from "../src/values.ts";
import { sessionId } from "./required.ts";
import { required } from "./required.ts";
// Operator controls, including a real on-disk switch and a no-replay check.
import assert from "node:assert/strict";
import {
  readdir,
  rename,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { configure, fixture, pi, requests, server } from "./fixture.ts";

function propose(sessionTitle: string) {
  fixture.repeat = requests.length + 1;
  fixture.bashCall = {
    command: "true",
    description: "Check fixture",
    sessionTitle,
  };
}
const home = await realpath(await mkdtemp(join(tmpdir(), "hand-product-"))),
  cwd = join(home, "project"),
  agent = join(home, "agent");
const socket = join(home, "sock");
const env = {
  HOME: home,
  TMPDIR: home,
  LANG: "C.UTF-8",
  PI_OFFLINE: "1",
  PI_CODING_AGENT_DIR: agent,
  CLIENT: process.env.TEST_LAUNCHER ?? join(import.meta.dir, "../pi-hand"),
  SHELL: required(Bun.which("bash")),
  PATH: `${dirname(required(pi))}:${process.env.PATH}`,
};
function tm(...args: Array<string>) {
  const p = Bun.spawnSync(["tmux", "-S", socket, "-f", "/dev/null", ...args], {
    cwd,
    env,
  });
  if (p.exitCode) {
    throw Error(p.stderr.toString());
  }
  return p.stdout.toString();
}
const key = (k: string) => tm("send-keys", k);
async function wait(text: string, absent = false) {
  let screen = "";
  for (let n = 0; n < 150; n++) {
    screen = tm("capture-pane", "-p");
    if (screen.includes(text) !== absent) {
      return screen;
    }
    await Bun.sleep(60);
  }
  throw Error(`Waiting for ${text}: ${screen.trim().slice(-950)}`);
}
async function enter(text: string, match: string) {
  tm("send-keys", "-l", text);
  key("Enter");
  return wait(match);
}
try {
  await mkdir(cwd);
  await mkdir(agent);
  await configure(agent);
  await writeFile(join(agent, "trust.json"), JSON.stringify({ [cwd]: true }));
  await writeFile(
    join(agent, "settings.json"),
    JSON.stringify({ defaultProvider: "localtest", defaultModel: "fixture" }),
  );
  const file = join(cwd, "dirty.txt");
  await writeFile(file, "before\n");
  tm(
    "new-session",
    "-d",
    "-x",
    "107",
    "-y",
    "36",
    '"$CLIENT" --no-mcp --no-extensions --tools bash,read --workspace --provider localtest --model fixture; echo EXIT=$?; exec bash --norc',
  );
  assert.match(await wait("fixture · off"), /pi-hand v\d+\.\d+\.\d+/);
  await wait("Starting Pi", true);
  if (process.env.TEST_FRONTEND) {
    const panel = await enter("/status", "Frontend");
    assert.ok(
      panel.includes(
        `${process.env.TEST_FRONTEND} · ${process.platform}-${process.arch}`,
      ),
      panel,
    );
  }
  await enter("/checkpoint dirty.txt", "Checkpoint saved");
  await enter("/new", "forget the checkpoint");
  await writeFile(file, "after\n");
  const diff = await enter("/diff", "/undo ");
  assert.ok(diff.includes('+ "after"'));
  const code = required(diff.match(/\/undo ([0-9a-f]{12})/))[1];
  await enter(`/undo ${code}`, "Displaced version");
  assert.equal(await readFile(file, "utf8"), "before\n");
  assert.equal(requests.length, 0);
  fixture.reply = "ORIGINAL ANSWER";

  propose("First");
  await enter("original task", "Worked for");
  assert.match(JSON.stringify(requests[0]?.tools), /sessionTitle/);
  assert.deepEqual(
    requests[0]?.tools?.map((t) => t.function.name),
    ["bash"],
  );
  assert.doesNotMatch(
    messageText(required(requests[0].messages[0])),
    /sessionTitle/,
  );
  await Bun.sleep(200);
  tm("send-keys", "-l", "/new");
  key("Enter");
  await wait("ORIGINAL ANSWER", true);
  await wait("Loading session", true);
  fixture.reply = "SECOND ANSWER";
  await enter("another task", "Worked for");
  const projectDir = join(
    agent,
    "sessions",
    required((await readdir(join(agent, "sessions")))[0]),
  );
  const first = join(
    projectDir,
    required(
      (await readdir(projectDir)).filter((n) => n.endsWith(".jsonl")).sort()[0],
    ),
  );
  // Never edit a session. Simulate a removed and a replaced directory entry.
  for (const replace of [false, true]) {
    await enter("/resume", "Resume project session");
    await wait("First");
    await rename(first, first + ".away");
    if (replace) {
      await writeFile(first, "unrelated file");
    }
    key("Enter");
    await wait("Resume project session", true);
    await wait("Session changed or missing");
    await Bun.sleep(160);
    await wait("SECOND ANSWER");
    if (replace) {
      await rm(first);
    }
    await rename(first + ".away", first);
  }
  await enter("/resume", "Resume project session");
  await wait("First");
  key("Enter");
  await wait("ORIGINAL ANSWER");
  await wait("SECOND ANSWER", true);
  assert.equal(requests.length, 3);
  await enter("/quit", "EXIT=0");
  const hint = required(tm("capture-pane", "-pJ").trim().split("\n")[0]);
  const id = sessionId(
    required((await readFile(first, "utf8")).split("\n")[0]),
  );
  assert.ok(hint.endsWith(` --resume ${id.slice(-8)}`), hint);
  await mkdir(join(agent, "extensions"), { recursive: true });
  await writeFile(
    join(agent, "extensions", "ownership.ts"),
    `export default function(pi) {
    pi.on("before_agent_start", event => {
      if (event.prompt === "forced") event.systemPromptOptions.forceSystemPrompt = "FIXED";
    });
    pi.on("session_info_changed", ({ name }) => {
      if (name === "Contested") pi.setSessionName("Extension title");
    });
  }`,
  );
  tm(
    "respawn-pane",
    "-k",
    "-c",
    cwd,
    `${hint} --tools bash,read; echo EXIT=$?; exec bash --norc`,
  );
  await wait("ORIGINAL ANSWER");
  await wait("Loading session", true);
  assert.equal(requests.length, 3, "resume command replayed work");
  propose("New focus");
  fixture.reply = "UPDATED ANSWER";
  await enter("new topic", "UPDATED ANSWER");
  await Bun.sleep(300);
  await enter("/status", "New focus");
  await enter("/rename New focus", "Session renamed");
  propose("Do not overwrite");
  fixture.reply = "FINAL ANSWER";
  await enter("still working", "FINAL ANSWER");
  await Bun.sleep(300);
  const records = (await readFile(first, "utf8"))
    .trim()
    .split("\n")
    .map(objectJSON);
  assert.deepEqual(
    records.filter((e) => e.type === "session_info").map((e) => e.name),
    ["First", "New focus", "New focus"],
  );
  const declarations = records.flatMap((e) => {
    const tools = field(e.message, "toolsAdded");
    return Array.isArray(tools)
      ? tools.flatMap((tool: unknown) =>
          field(tool, "name") === "bash" ? [tool] : [],
        )
      : [];
  });
  assert.match(JSON.stringify(declarations[0]), /sessionTitle/);
  assert.doesNotMatch(JSON.stringify(declarations.at(-1)), /sessionTitle/);
  assert.deepEqual(
    field(declarations.at(-1), "parameters"),
    required(required(required(requests[5]).tools)[0]).function.parameters,
  );
  assert.equal(requests.length, 7);
  assert.match(JSON.stringify(requests[3]?.tools), /sessionTitle/);
  for (const i of [5, 6]) {
    assert.doesNotMatch(JSON.stringify(requests[i]?.tools), /sessionTitle/);
  }
  for (const i of [3, 5]) {
    assert.equal(
      required(required(requests[i]).messages[0]).content,
      required(requests[0].messages[0]).content,
    );
  }
  tm("send-keys", "/new", "Enter");
  await wait("FINAL ANSWER", true);
  await wait("Loading session", true);
  fixture.reply = "FORCED ANSWER";
  await enter("forced", "FORCED ANSWER");
  await Bun.sleep(300);
  assert.equal(required(required(requests[7]).messages[0]).content, "FIXED");
  assert.doesNotMatch(
    JSON.stringify(required(requests[7]).tools),
    /sessionTitle/,
  );
  propose("Contested");
  fixture.reply = "CONTESTED ANSWER";
  await enter("name this", "CONTESTED ANSWER");
  await Bun.sleep(300);
  assert.match(JSON.stringify(required(requests[8]).tools), /sessionTitle/);
  await enter("/status", "Extension title");
  fixture.reply = "LOCKED ANSWER";
  await enter("next topic", "LOCKED ANSWER");
  assert.doesNotMatch(
    JSON.stringify(required(requests[10]).tools),
    /sessionTitle/,
  );
  for (const request of requests) {
    assert.deepEqual(
      request.tools?.map((t) => t.function.name),
      ["bash"],
    );
  }
  await enter("/quit", "EXIT=0");
  console.log("Local checkpoint, project browsing and title ownership passed");
} finally {
  try {
    tm("kill-server");
  } catch {
    /* tmux may have exited with the last pane. */
  }
  await server.stop(true);
  await rm(home, { recursive: true, force: true });
}
