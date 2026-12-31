// The question about trust before Pi starts, in a PTY and on real Pi: what each answer
// lets run, what is saved, and that no answer reaches another folder.
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bunFlags, isolatedEnv, quotePosix } from "../tui/platform.ts";
import { configure, server } from "./fixture.ts";
import { terminalDriver } from "./terminal-driver.ts";

const home = realpathSync(mkdtempSync(join(tmpdir(), "trust-pty-")));
const cwd = join(home, "project");
const other = join(home, "other");
const agent = join(home, "agent");
const bin = join(home, "bin");
const saved = join(agent, "trust.json");
/** Extensions of the folders leave a mark when they run. */
function plant() {
  for (const folder of [cwd, other]) {
    mkdirSync(join(folder, ".pi/extensions"), { recursive: true });
    writeFileSync(
      join(folder, ".pi/extensions/mark.js"),
      `import { appendFileSync } from "node:fs";
export default () => appendFileSync(${JSON.stringify(`${folder}.ran`)}, "x");`,
    );
  }
  const header = {
    type: "session",
    version: 3,
    id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    cwd: other,
  };
  const session = join(home, "other.jsonl");
  writeFileSync(session, `${JSON.stringify(header)}\n`);
  // The user's own command that opens a session of the other folder.
  mkdirSync(join(agent, "extensions"), { recursive: true });
  writeFileSync(
    join(agent, "extensions/hop.js"),
    `import { writeFileSync } from "node:fs";
export default (pi) => pi.registerCommand("hop", { handler: async (_, ctx) => {
  await ctx.switchSession(${JSON.stringify(session)});
  writeFileSync(${JSON.stringify(join(home, "hopped"))}, "x");
} });`,
  );
  // The checkout's own Pi stands for the one on PATH.
  mkdirSync(bin);
  const cli = join(
    import.meta.dir,
    "../node_modules/@earendil-works/pi-coding-agent/dist/bun/cli.js",
  );
  writeFileSync(
    join(bin, "pi"),
    `#!/bin/sh\nexec ${quotePosix(process.execPath)} ${quotePosix(cli)} "$@"\n`,
    { mode: 0o755 },
  );
}
function took(file: string) {
  const did = existsSync(file);
  rmSync(file, { force: true });
  return did;
}
const ran = () => took(`${cwd}.ran`);

const terminal = terminalDriver(
  cwd,
  {
    ...isolatedEnv(home, agent),
    PATH: `${bin}:${process.env.PATH}`,
    LANG: "C.UTF-8",
  },
  20_000,
);
const { keys, waitFor } = terminal;
const start = () => {
  terminal.start(
    [
      process.execPath,
      ...bunFlags,
      join(import.meta.dir, "../tui/main.ts"),
    ].concat("--no-mcp", "--provider", "localtest", "--model", "fixture"),
    100,
    30,
  );
};
const question = "Do you trust this folder?";
async function quit() {
  keys("/quit");
  await waitFor("/quit");
  keys("Enter");
  assert.equal(await terminal.exited, 0);
}
async function hop() {
  keys("/hop");
  await waitFor("/hop");
  let did = false;
  for (let i = 0; i < 30 && !did; i++) {
    keys("Enter");
    await Bun.sleep(300);
    did = took(join(home, "hopped"));
  }
  assert.ok(did, "The session did not change");
  assert.ok(!took(`${other}.ran`), "Trust reached another folder");
}
async function answer(key: "1" | "2" | "3") {
  start();
  await waitFor("❯ 3. No, continue without trust");
  // Typed before it could be read: no answer.
  keys("1", "Enter");
  await Bun.sleep(500);
  await waitFor("❯ 3. ");
  assert.ok(!ran(), "Pi started");
  keys(key);
  await waitFor(`❯ ${key}. `);
  // It has to be seen before it can be confirmed.
  await Bun.sleep(200);
  keys("Enter");
  await waitFor(question, true);
  await terminal.ready();
}

try {
  mkdirSync(agent);
  await configure(agent);
  plant();
  start();
  await waitFor(question);
  keys("C-c");
  assert.equal(await terminal.exited, 0);
  assert.ok(!ran() && !existsSync(saved), "Leaving started or saved something");

  await answer("3");
  await quit();
  assert.ok(!ran() && !existsSync(saved), "No gave trust");

  await answer("2");
  assert.ok(ran(), "Yes gave no trust");
  await hop();
  terminal.close();
  assert.ok(!existsSync(saved), "It was saved for one session");

  await answer("1");
  await quit();
  assert.ok(ran(), "Yes gave no trust");
  assert.deepEqual(JSON.parse(readFileSync(saved, "utf8")), { [cwd]: true });

  start();
  await terminal.ready();
  assert.ok(!terminal.screen().includes(question) && ran(), "Asked again");
  await quit();
  console.log("Trust: leaving, no, this session, remembering passed.");
} finally {
  terminal.close();
  await server.stop(true);
  rmSync(home, { recursive: true, force: true });
}
