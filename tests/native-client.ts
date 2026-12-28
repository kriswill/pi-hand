// The native client against real Pi and the loopback model, in a real terminal.
// Run by scripts/blood-build.ts.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isolatedEnv } from "../tui/platform.ts";
import { required } from "./required.ts";
import { nativeTerminal, removeFolder } from "./native-terminal.ts";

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
const env = {
  ...isolatedEnv(home, agent),
  LANG: "C.UTF-8",
  PI_HAND_PI: process.execPath,
  PI_HAND_PI_ENTRY: join(
    import.meta.dir,
    "../node_modules/@earendil-works/pi-coding-agent/dist/bun/cli.js",
  ),
  PI_HAND_EXTENSION: join(import.meta.dir, "../src/standalone.ts"),
};
const command = [
  client,
  "--provider",
  "localtest",
  "--model",
  "fixture",
  "--no-mcp",
  "--session",
  join(home, "test.jsonl"),
];
let terminal = await nativeTerminal(command, cwd, env);
async function quit() {
  terminal.leave();
  const code = await terminal.exit(8000);
  assert.equal(code, 0, `Expected the client to quit:\n${terminal.screen()}`);
}
try {
  await terminal.waitFor("Enter sends");
  assert.equal(requests.length, 0);

  fixture.reply = "Grüße aus dem Fixture 你好";
  terminal.paste("Say hello");
  await terminal.waitFor("Say hello");
  terminal.keys("Enter");
  await terminal.waitFor("Grüße aus dem Fixture 你好");
  await terminal.waitFor("Enter sends");
  assert.equal(requests.length, 1);

  fixture.bashCall = { command: "echo NATIVE", description: "Print a word" };
  fixture.repeat = 2;
  fixture.reply = "Tool finished";
  terminal.keys("run it", "Enter");
  await terminal.waitFor("✓ Print a word");
  await terminal.waitFor("Tool finished");
  await terminal.waitFor("Enter sends");
  assert.equal(requests.length, 3);
  fixture.bashCall = undefined;

  // Escape stops a run. A prompt typed meanwhile stays in the editor.
  let release: (() => void) | undefined;
  fixture.hold = new Promise((resolve) => {
    release = resolve;
  });
  terminal.keys("wait", "Enter");
  await terminal.waitFor("Working…");
  terminal.keys("later", "Enter");
  await terminal.waitFor("later");
  terminal.keys("Escape");
  await terminal.waitFor("Interrupted");
  fixture.hold = undefined;
  required(release)();
  await terminal.waitFor("Enter sends");
  assert.match(terminal.screen(), /later/);
  assert.equal(requests.length, 4);

  terminal.resize(50, 20);
  await terminal.waitFor("Interrupted");
  if (process.platform === "win32") {
    // It only copies there.
    terminal.keys("C-c", "!");
    await terminal.waitFor("later!");
  }
  terminal.clear();
  await terminal.waitFor("later", true);
  await quit();

  // The saved session comes back without asking the model again.
  await terminal.close();
  terminal = await nativeTerminal(command, cwd, env);
  await terminal.waitFor("Tool finished");
  await terminal.waitFor("Enter sends");
  assert.equal(requests.length, 4);
  await quit();
  console.log(
    "Native client: streaming, tools, stop, resize, quit and resume passed.",
  );
} finally {
  await terminal.close();
  await server.stop(true);
  await removeFolder(home);
}
