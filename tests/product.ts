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
  SHELL: Bun.which("bash")!,
  PATH: `${dirname(pi!)}:${process.env.PATH}`,
};
function tm(...args: string[]) {
  const p = Bun.spawnSync(["tmux", "-S", socket, "-f", "/dev/null", ...args], {
    cwd,
    env,
  });
  if (p.exitCode) throw Error(p.stderr.toString());
  return p.stdout.toString();
}
const key = (k: string) => tm("send-keys", k);
async function wait(text: string, absent = false) {
  let screen = "";
  for (let n = 0; n < 150; n++) {
    screen = tm("capture-pane", "-p");
    if (screen.includes(text) !== absent) return screen;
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
    '"$CLIENT" --no-mcp --no-extensions --workspace --provider localtest --model fixture; echo EXIT=$?; exec bash --norc',
  );
  await wait("fixture · off");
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
  const code = diff.match(/\/undo ([0-9a-f]{12})/)![1];
  await enter(`/undo ${code}`, "Displaced version");
  assert.equal(await readFile(file, "utf8"), "before\n");
  assert.equal(requests.length, 0);
  fixture.reply = "ORIGINAL ANSWER";
  await enter("original task", "Worked for");
  await enter("/rename First", "Session renamed");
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
    (await readdir(join(agent, "sessions")))[0]!,
  );
  const first = join(
    projectDir,
    (await readdir(projectDir)).filter((n) => n.endsWith(".jsonl")).sort()[0]!,
  );
  // Never edit a session. Simulate a removed and a replaced directory entry.
  for (const replace of [false, true]) {
    await enter("/resume", "Resume project session");
    await wait("First");
    await rename(first, first + ".away");
    if (replace) await writeFile(first, "unrelated file");
    key("Enter");
    await wait("Resume project session", true);
    await wait("Session changed or missing");
    await Bun.sleep(160);
    await wait("SECOND ANSWER");
    if (replace) await rm(first);
    await rename(first + ".away", first);
  }
  await enter("/resume", "Resume project session");
  await wait("First");
  key("Enter");
  await wait("ORIGINAL ANSWER");
  await wait("SECOND ANSWER", true);
  assert.equal(requests.length, 2);
  await enter("/quit", "EXIT=0");
  const hint = tm("capture-pane", "-pJ").trim().split("\n")[0]!;
  const id = JSON.parse((await readFile(first, "utf8")).split("\n")[0]!).id;
  assert.ok(hint.endsWith(` --resume ${id.slice(-8)}`), hint);
  tm(
    "respawn-pane",
    "-k",
    "-c",
    cwd,
    `${hint}; echo EXIT=$?; exec bash --norc`,
  );
  await wait("ORIGINAL ANSWER");
  await wait("Loading session", true);
  assert.equal(requests.length, 2, "resume command replayed work");
  await enter("/quit", "EXIT=0");
  console.log(
    "Local checkpoint → diff → undo and project session browsing passed, 2 prompts / 2 requests",
  );
} finally {
  try {
    tm("kill-server");
  } catch {
    /* tmux may have exited with the last pane. */
  }
  server.stop(true);
  await rm(home, { recursive: true, force: true });
}
