// Exercise real source edits only inside a disposable copy of the checkout.
import assert from "node:assert/strict";
import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { devLauncher } from "../scripts/dev-launcher.ts";
import { configure, fixture, requests, server } from "./fixture.ts";

const home = await realpath(await mkdtemp(join(tmpdir(), "hand-reload-")));
const cwd = join(home, "project"),
  agent = join(home, "agent"),
  socket = join(home, "socket");
const copy = join(home, "checkout"),
  modules = join(home, "dev/node_modules");
const launcher = join(modules, ".bin/pi-hand"),
  session = join(home, "my session.jsonl");
const env = {
  HOME: home,
  TMPDIR: home,
  PATH: `${home}/.local/bin:${process.env.PATH}`,
  LANG: "C.UTF-8",
  PI_CODING_AGENT_DIR: agent,
  PI_OFFLINE: "1",
  SHELL: Bun.which("bash")!,
  CLIENT: launcher,
};
function tm(...args: string[]) {
  const p = Bun.spawnSync(["tmux", "-S", socket, "-f", "/dev/null", ...args], {
    cwd,
    env,
  });
  assert.equal(p.exitCode, 0, p.stderr.toString());
  return p.stdout.toString();
}
const screen = () => tm("capture-pane", "-p");
async function wait(text: string, absent = false) {
  for (let i = 0; i < 180; i++) {
    const view = screen();
    if (view.includes(text) !== absent) return view;
    await Bun.sleep(60);
  }
  throw Error(`Expected ${absent ? "no " : ""}${text}: ${screen()}`);
}
const submit = (text: string) => tm("send-keys", text, "Enter");
async function restored() {
  await wait("reload pending", true);
  await wait("session restored");
  await wait("Starting Pi", true);
}
try {
  await mkdir(cwd);
  await mkdir(agent);
  await configure(agent);
  await writeFile(join(agent, "trust.json"), JSON.stringify({ [cwd]: true }));
  await mkdir(copy);
  await mkdir(join(modules, ".bin"), { recursive: true });
  for (const name of [
    "package.json",
    "src",
    "tui",
    "scripts",
    "tests/fixture.ts",
    "tests/node-loopback.ts",
  ])
    await cp(join(import.meta.dir, "..", name), join(copy, name), {
      recursive: true,
    });
  await symlink(
    join(import.meta.dir, "../node_modules"),
    join(copy, "node_modules"),
  );
  await symlink("unused", launcher);
  devLauncher(modules, copy);
  await mkdir(join(home, ".local/bin"), { recursive: true });
  await symlink(launcher, join(home, ".local/bin/pi-hand-dev"));
  await writeFile(join(cwd, "sample.txt"), "before");
  const cmd =
    'bun "$CLIENT" -j --no-mcp --no-extensions --workspace --provider localtest --model fixture --session "$HOME/my session.jsonl"';
  tm(
    "new-session",
    "-d",
    "-x",
    "115",
    "-y",
    "40",
    `${cmd}; echo EXIT=$?; exec bash --norc`,
  );
  await wait("fixture · off");
  assert.match(tm("capture-pane", "-pe"), /38;2;255;149;0m/);
  fixture.reply = "ORIGINAL RESPONSE";
  submit("original user message");
  await wait("Worked for");
  assert.match(JSON.stringify(requests[0]!.messages[0]), /pi-hand:reload/);
  const header = async () =>
    JSON.parse((await readFile(session, "utf8")).split("\n")[0]!).id;
  const id = await header();
  submit("/reload");
  await wait("Manual reload");
  await restored();
  assert.equal(await header(), id);
  assert.ok(screen().includes("ORIGINAL RESPONSE"));
  assert.equal(requests.length, 1);
  const profile = join(copy, "src/profile.ts");
  const original = await readFile(profile, "utf8");
  await writeFile(profile, "export const invalid = ;");
  await wait("Reload failed: source did not build");
  assert.ok(screen().includes("ORIGINAL RESPONSE"));
  tm("send-keys", "UNSENT DRAFT");
  await writeFile(
    profile,
    original.replace("a terminal harness", "EDIT_MARK a terminal harness"),
  );
  await wait("Source changed");
  await Bun.sleep(650);
  assert.ok(screen().includes("UNSENT DRAFT"));
  tm("send-keys", "C-c");
  await restored();
  assert.equal(requests.length, 1);
  fixture.bashCall = {
    description: "Restart live harness",
    command: "pi-hand:reload",
  };
  fixture.repeat = 2;
  fixture.reply = "MODEL FINISHED";
  submit("request restart");
  await wait("Model requested reload");
  await restored();
  assert.match(JSON.stringify(requests[1]!.messages[0]), /EDIT_MARK/);
  assert.match(JSON.stringify(requests[2]!.messages.at(-1)), /Reload queued/);
  assert.equal(requests.length, 3);
  assert.equal(await header(), id);
  assert.ok(screen().includes("MODEL FINISHED"));
  // A checkpoint is process-local. No restart until the operator discards it.
  submit("/checkpoint sample.txt");
  await wait("Checkpoint saved");
  submit("/reload");
  await wait("Manual reload");
  await Bun.sleep(700);
  assert.ok(screen().includes("reload pending"));
  submit("/discard");
  await restored();
  // An edit while a request is live must never abort or resend the request.
  fixture.bashCall = undefined;
  fixture.reply = "FINISHED AFTER EDIT";
  let release!: () => void;
  fixture.hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  submit("wait for edit");
  for (let i = 0; i < 100 && requests.length < 4; i++) await Bun.sleep(30);
  assert.equal(requests.length, 4);
  const status = join(copy, "tui/status.ts");
  await writeFile(status, (await readFile(status, "utf8")) + "\n");
  await wait("Source changed");
  await Bun.sleep(650);
  assert.ok(screen().includes("reload pending"));
  release();
  await restored();
  assert.ok(screen().includes("FINISHED AFTER EDIT"));
  assert.equal(requests.length, 4);
  assert.equal(await header(), id);
  const log = await readFile(session, "utf8");
  await writeFile(session, log.replace(id, "different-session"));
  submit("/reload");
  await wait("saved session missing or changed");
  await writeFile(session, log);
  submit("/quit");
  await wait("EXIT=0");
  tm(
    "respawn-pane",
    "-k",
    "-c",
    cwd,
    `${cmd.replace('--session "$HOME/my session.jsonl"', "--no-session --no-tools")}; echo EXIT=$?; exec bash --norc`,
  );
  await wait("fixture · off");
  submit("/reload");
  await wait("Unsupported command");
  fixture.reply = "TRANSIENT";
  submit("no dev hook");
  await wait("TRANSIENT");
  assert.doesNotMatch(
    JSON.stringify(requests.at(-1)!.messages[0]),
    /pi-hand:reload|Development mode/,
  );
  submit("/quit");
  await wait("EXIT=0");
  // Saved dev sessions still support /reload with Bash disabled, but the
  // model must not see the restart command or gain access to any tools.
  tm(
    "respawn-pane",
    "-k",
    "-c",
    cwd,
    `${cmd} --no-tools; echo EXIT=$?; exec bash --norc`,
  );
  await wait("fixture · off");
  fixture.reply = "RESTRICTED";
  submit("no tools");
  await wait("RESTRICTED");
  await wait("Worked for");
  const restricted = requests.at(-1)!;
  assert.match(JSON.stringify(restricted.messages[0]), /Development mode/);
  assert.doesNotMatch(JSON.stringify(restricted.messages[0]), /pi-hand:reload/);
  assert.equal(restricted.tools?.length ?? 0, 0);
  submit("/reload");
  await wait("Manual reload");
  await restored();
  submit("/hand");
  await wait("pi-hand on · tools: none");
  submit("/quit");
  await wait("EXIT=0");
  tm(
    "respawn-pane",
    "-k",
    "-c",
    cwd,
    `pi-hand-dev -j --no-mcp --no-extensions --provider localtest --model fixture; echo EXIT=$?; exec bash --norc`,
  );
  await wait("fixture · off");
  fixture.reply = "SHORT RESUME ANSWER";
  submit("short resume test");
  await wait("Worked for");
  const before = requests.length;
  submit("/quit");
  await wait("EXIT=0");
  const hint = tm("capture-pane", "-pJ").trim().split("\n")[0]!;
  assert.match(hint, /^pi-hand-dev -j --resume [0-9a-f]{8}$/);
  tm(
    "respawn-pane",
    "-k",
    "-c",
    cwd,
    `${hint}; echo EXIT=$?; exec bash --norc`,
  );
  await wait("SHORT RESUME ANSWER");
  await wait("Loading session", true);
  assert.equal(requests.length, before);
  submit("/quit");
  await wait("EXIT=0");
  await rm(join(agent, "models.json"));
  tm(
    "respawn-pane",
    "-k",
    "-c",
    cwd,
    'bun "$CLIENT" -j --no-extensions --no-tools; echo EXIT=$?; exec bash --norc',
  );
  await wait("No model selected");
  submit("/reload");
  await wait("Reloaded TypeScript.");
  submit("/login");
  await wait("Anthropic Claude Pro/Max");
  tm("send-keys", "Escape");
  await wait("Anthropic Claude Pro/Max", true);
  submit("/quit");
  await wait("EXIT=0");
  console.log(
    "Dev reload: manual, source edit, deferred draft and model restart without replay passed.",
  );
} finally {
  try {
    tm("kill-server");
  } catch {
    /* not started */
  }
  server.stop(true);
  await rm(home, { recursive: true, force: true });
}
