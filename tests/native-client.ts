// The native client against real Pi and the loopback model, in a real terminal.
// Run by scripts/blood-build.ts.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { configure, fixture, pi, requests, server } from "./fixture.ts";
import { required } from "./required.ts";
import { terminalDriver } from "./terminal-driver.ts";

const [client] = process.argv.slice(2);
if (!client) {
  throw Error("usage: native-client.ts NATIVE_CLIENT");
}
const home = await realpath(await mkdtemp(join(tmpdir(), "hand-native-")));
const cwd = join(home, "project");
const agent = join(home, "agent");
await mkdir(cwd);
await mkdir(agent);
await configure(agent);
const terminal = terminalDriver(cwd, {
  HOME: home,
  TMPDIR: home,
  PATH: dirname(required(pi)) + delimiter + process.env.PATH,
  PI_CODING_AGENT_DIR: agent,
  PI_OFFLINE: "1",
  LANG: "C.UTF-8",
  PI_HAND_PI: required(pi),
  PI_HAND_EXTENSION: join(import.meta.dir, "../src/standalone.ts"),
  CLIENT: client,
});
const { waitFor, keys, paste } = terminal;
try {
  terminal.start(
    '"$CLIENT" --provider localtest --model fixture --no-mcp --session "$HOME/test.jsonl"; echo EXIT=$?; exec bash --norc',
    80,
    24,
  );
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
  keys("C-c");
  await waitFor("EXIT=0");

  // The saved session comes back without asking the model again.
  terminal.start(
    '"$CLIENT" --provider localtest --model fixture --no-mcp --session "$HOME/test.jsonl"; echo EXIT=$?; exec bash --norc',
    80,
    24,
  );
  await waitFor("Tool finished");
  assert.equal(requests.length, 4);
  keys("C-c");
  await waitFor("EXIT=0");
  console.log(
    "Native client: streaming, tools, stop, resize, quit and resume passed.",
  );
} finally {
  terminal.close();
  await server.stop(true);
  await rm(home, { recursive: true, force: true });
}
