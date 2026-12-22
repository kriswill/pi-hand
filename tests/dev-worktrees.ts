// Run two real checkout launchers concurrently; only the edited tree may reload.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  appendFile,
  cp,
  mkdir,
  mkdtemp,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { configure, fixture, requests, server } from "./fixture.ts";
import { terminalDriver } from "./terminal-driver.ts";
import { required } from "./required.ts";

const source = resolve(import.meta.dir, "..");
const home = await realpath(await mkdtemp(join(tmpdir(), "hand parallel ")));
const primary = join(home, "checkout"),
  other = join(home, "wt/checkout/feat-other"),
  agent = join(home, "agent");
const env = {
  HOME: home,
  PATH: process.env.PATH,
  PI_CODING_AGENT_DIR: agent,
  PI_OFFLINE: "1",
  SHELL: "bash",
  LANG: "C.UTF-8",
  GIT_CONFIG_NOSYSTEM: "1",
};
async function prepare() {
  await mkdir(primary);
  for (const name of [
    "package.json",
    "start.ts",
    "bunfig.toml",
    "bun.lock",
    ".gitignore",
    "src",
    "tui",
    "dev",
    "scripts",
    "tests",
  ]) {
    await cp(join(source, name), join(primary, name), { recursive: true });
  }
  const run = (program: string, ...args: Array<string>) =>
    execFileSync(program, args, { cwd: primary, env, stdio: "inherit" });
  run("git", "init", "-q", "-b", "main");
  run("git", "add", ".");
  run(
    "git",
    "-c",
    "user.name=Fixture",
    "-c",
    "user.email=fixture@example.invalid",
    "commit",
    "-qm",
    "synthetic",
  );
  run(process.execPath, "install", "--frozen-lockfile", "--ignore-scripts");
  run(process.execPath, "run", "worktree", "feat/other");
  await mkdir(agent);
  await configure(agent);
  await writeFile(
    join(agent, "trust.json"),
    JSON.stringify({ [primary]: true, [other]: true }),
  );
}
const first = terminalDriver(primary, env, 15_000),
  second = terminalDriver(other, env, 15_000);
try {
  await prepare();
  const cmd =
    "bun start --no-mcp --no-extensions --provider localtest --model fixture; echo EXIT=$?; exec bash --norc";
  const started = performance.now();
  first.start(cmd);
  second.start(cmd);
  await Promise.all([first.ready(), second.ready()]);
  console.log(
    `Two checkout prompts ready in ${Math.round(performance.now() - started)}ms`,
  );
  fixture.reply = "ALPHA_REPLY";
  first.keys("alpha question", "Enter");
  await first.waitFor("ALPHA_REPLY");
  fixture.reply = "BETA_REPLY";
  second.keys("beta question", "Enter");
  await second.waitFor("BETA_REPLY");
  for (const request of requests) {
    assert.match(JSON.stringify(request.messages[0]), /pi-hand:drive/);
  }
  const changed = performance.now();
  await appendFile(join(other, "dev/stage.ts"), "\n");
  await second.waitFor("Session restored in");
  console.log(
    `Edited worktree restored in ${Math.round(performance.now() - changed)}ms`,
  );
  assert.match(second.screen(), /BETA_REPLY/);
  assert.doesNotMatch(
    first.screen(),
    /Session restored|Source changed|BETA_REPLY/,
  );
  assert.equal(requests.length, 2);
  fixture.reply = "AFTER_RELOAD";
  second.keys("check restored", "Enter");
  await second.waitFor("AFTER_RELOAD");
  const wire = JSON.stringify(required(requests[2]).messages);
  assert.match(wire, /BETA_REPLY/);
  assert.doesNotMatch(wire, /ALPHA_REPLY/);
  assert.match(wire, /pi-hand:drive/);
  for (const terminal of [first, second]) {
    terminal.keys("/quit", "Enter");
    const pane = await terminal.waitFor("EXIT=0");
    assert.match(pane, /bun start --resume [0-9a-f]{8}/);
  }
  console.log(
    "Checkout startup, isolated reload, session history and resume commands passed.",
  );
} finally {
  first.close();
  second.close();
  await server.stop(true);
  await rm(home, { recursive: true, force: true });
}
