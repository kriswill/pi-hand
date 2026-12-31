// The native client against real Pi and the loopback model, in a real terminal.
// Run by scripts/blood-build.ts.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isolatedEnv } from "../tui/platform.ts";
import { program } from "../dev/client-program.ts";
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
  ...program(client),
  "--provider",
  "localtest",
  "--model",
  "fixture",
  "--no-mcp",
  "--session",
  join(home, "test.jsonl"),
];
let terminal = await nativeTerminal(command, cwd, env);
const theme = join(agent, "pi-hand-theme.json");
/** Folding, colours, the clipboard and a picture. */
async function reading() {
  await terminal.close();
  // As over SSH: this computer's own clipboard is not touched.
  terminal = await nativeTerminal(command, cwd, {
    ...env,
    COLORTERM: "truecolor",
    SSH_TTY: "/dev/pts/0",
  });
  const { keys, waitFor } = terminal;
  await waitFor("? for shortcuts");
  await waitFor("├─ ✓ Print a word");
  assert.ok(!terminal.screen().includes("echo NATIVE"));
  keys("\u000f");
  await waitFor("$ echo NATIVE");
  keys("\u000f");
  await waitFor("$ echo NATIVE", true);

  keys("/theme light");
  await waitFor("/theme light");
  keys("Enter");
  await waitFor("Ask anything");
  assert.equal(
    await readFile(theme, "utf8"),
    '{"mode":"light","accent":"#ff9500"}\n',
  );

  fixture.reply =
    "Look:\n\n```ts\nconst answer = 42;\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |";
  keys("show code", "Enter");
  await waitFor("│ 1 │ 2 │");
  await waitFor("? for shortcuts");
  keys("/copy");
  await waitFor("/copy");
  keys("Enter");
  await waitFor("Copy ·");
  keys("code", "Enter");
  await waitFor("Sent code to the terminal’s clipboard");
  const sent = Buffer.from("const answer = 42;").toString("base64");
  assert.ok(terminal.raw().includes(`\u001b]52;c;${sent}`));
  // The light theme paints its own background.
  assert.ok(terminal.raw().includes("48;2;250;250;250"));
  await quit();
}
async function quit() {
  terminal.leave();
  const code = await terminal.exit(8000);
  assert.equal(code, 0, `Expected the client to quit:\n${terminal.screen()}`);
}
try {
  await terminal.waitFor("? for shortcuts");
  assert.equal(requests.length, 0);

  fixture.reply = "Grüße aus dem Fixture 你好";
  terminal.paste("Say hello");
  await terminal.waitFor("Say hello");
  terminal.keys("Enter");
  await terminal.waitFor("Grüße aus dem Fixture 你好");
  await terminal.waitFor("? for shortcuts");
  assert.equal(requests.length, 1);

  fixture.bashCall = { command: "echo NATIVE", description: "Print a word" };
  fixture.repeat = 2;
  fixture.reply = "Tool finished";
  terminal.keys("run it", "Enter");
  await terminal.waitFor("├─ ✓ Print a word");
  await terminal.waitFor("Tool finished");
  await terminal.waitFor("? for shortcuts");
  assert.equal(requests.length, 3);
  fixture.bashCall = undefined;

  // Escape stops a run. A prompt sent meanwhile waits, and ↑ brings it back.
  let release: (() => void) | undefined;
  fixture.hold = new Promise((resolve) => {
    release = resolve;
  });
  terminal.keys("wait", "Enter");
  await terminal.waitFor("esc to interrupt");
  terminal.keys("later", "Enter");
  await terminal.waitFor("[1 queued] ↑ review");
  terminal.keys("Escape");
  await terminal.waitFor("Interrupted");
  await terminal.waitFor("wait for your next prompt · ↑ review");
  terminal.keys("\u001b[A");
  await terminal.waitFor("Unsent · Enter steers");
  fixture.hold = undefined;
  required(release)();
  await terminal.waitFor("? for shortcuts");
  assert.match(terminal.screen(), /later/);
  assert.equal(requests.length, 4);

  terminal.resize(50, 20);
  await terminal.waitFor("Interrupted");
  if (process.platform !== "win32") {
    // Another viewer of this terminal says how large its own window is.
    terminal.keys("\u001b[48;24;140;528;1400t");
    await Bun.sleep(300);
    assert.equal(terminal.screen().match(/^›/gmu)?.length, 1);
    assert.match(terminal.screen().split("\n").at(-2) ?? "", /^─{50}$/u);
  }
  if (process.platform === "win32") {
    // It only copies there.
    terminal.keys("C-c", "!");
    await terminal.waitFor("later!");
  }
  terminal.clear();
  await terminal.waitFor("later", true);
  await quit();

  await reading();

  // The saved session comes back without asking the model again.
  await terminal.close();
  terminal = await nativeTerminal(command, cwd, env);
  // With the time of each run, which has left the older ones no room on this screen.
  await terminal.waitFor(/const answer = 42;[^]*✓ Worked for \d/u);
  await terminal.waitFor("? for shortcuts");
  assert.equal(requests.length, 5);
  await quit();
  console.log(
    "Native client: streaming, tools, stop, resize, quit and resume passed.",
  );
} finally {
  await terminal.close();
  await server.stop(true);
  await removeFolder(home);
}
