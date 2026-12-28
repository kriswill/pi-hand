// The native client against real Pi and the loopback model, in a real terminal.
// Run by scripts/blood-build.ts.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isolatedEnv } from "../tui/platform.ts";
import { required } from "./required.ts";
import { terminalDriver } from "./terminal-driver.ts";

const [client] = process.argv.slice(2);
if (!client) {
  throw Error("usage: native-client.ts NATIVE_CLIENT");
}
process.env.PI_HAND_TEST_BIN = process.execPath;
const { configure, fixture, requests, server } = await import("./fixture.ts");
const home = await realpath(await mkdtemp(join(tmpdir(), "hand-native-")));
const cwd = join(home, "project");
const agent = join(home, "agent");
await mkdir(cwd);
await mkdir(agent);
await configure(agent);
// Bun runs the pinned Pi directly: Windows cannot start its shell launcher.
const terminal = terminalDriver(cwd, {
  ...isolatedEnv(home, agent),
  LANG: "C.UTF-8",
  PI_HAND_PI: process.execPath,
  PI_HAND_PI_ENTRY: join(
    import.meta.dir,
    "../node_modules/@earendil-works/pi-coding-agent/dist/bun/cli.js",
  ),
  PI_HAND_EXTENSION: join(import.meta.dir, "../src/standalone.ts"),
});
const native = client;
function start() {
  terminal.start(
    [
      native,
      "--provider",
      "localtest",
      "--model",
      "fixture",
      "--no-mcp",
      "--session",
      join(home, "test.jsonl"),
    ],
    80,
    24,
  );
}
const { waitFor, keys, paste } = terminal;
async function quit() {
  const code = await Promise.race([terminal.exited, Bun.sleep(8000)]);
  assert.equal(code, 0, `Expected the client to quit:\n${terminal.screen()}`);
}
try {
  start();
  await waitFor("Enter sends");
  assert.equal(requests.length, 0);

  fixture.reply = "Grüße aus dem Fixture 你好";
  paste("Say hello");
  await waitFor("Say hello");
  keys("Enter");
  await waitFor("Grüße aus dem Fixture 你好");
  await waitFor("Enter sends");
  assert.equal(requests.length, 1);

  fixture.bashCall = { command: "echo NATIVE", description: "Print a word" };
  fixture.repeat = 2;
  fixture.reply = "Tool finished";
  keys("run it", "Enter");
  await waitFor("✓ Print a word");
  await waitFor("Tool finished");
  await waitFor("Enter sends");
  assert.equal(requests.length, 3);
  fixture.bashCall = undefined;

  // Escape stops a run. A prompt typed meanwhile stays in the editor.
  let release: (() => void) | undefined;
  fixture.hold = new Promise((resolve) => {
    release = resolve;
  });
  keys("wait", "Enter");
  await waitFor("Working…");
  keys("later", "Enter");
  await waitFor("later");
  keys("Escape");
  await waitFor("Interrupted");
  fixture.hold = undefined;
  required(release)();
  await waitFor("Enter sends");
  assert.match(terminal.screen(), /later/);
  assert.equal(requests.length, 4);

  terminal.resize(50, 20);
  await waitFor("Interrupted");
  // The first clears the draft, the second quits.
  keys("C-c");
  await waitFor("later", true);
  keys("C-c");
  await quit();

  // The saved session comes back without asking the model again.
  start();
  await waitFor("Tool finished");
  assert.equal(requests.length, 4);
  keys("C-c");
  await quit();
  console.log(
    "Native client: streaming, tools, stop, resize, quit and resume passed.",
  );
} finally {
  terminal.close();
  await server.stop(true);
  await rm(home, { recursive: true, force: true });
}
