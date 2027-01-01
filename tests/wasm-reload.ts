// `bun start --wasm`, or `--native` with a program, in a disposable copy of the checkout: real
// edits, builds and restarts, against real Pi. Needs the Blood compiler. Run by
// scripts/blood-build.ts.
import assert from "node:assert/strict";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { isolatedEnv } from "../tui/platform.ts";
import { idle, nativeTerminal, removeFolder } from "./wasm-terminal.ts";
import { required } from "./required.ts";

const native = !(process.argv[2] ?? "wasm").startsWith("wasm");
process.env.PI_HAND_TEST_BIN = process.execPath;
const { configure, fixture, requests, server } = await import("./fixture.ts");
const root = resolve(import.meta.dir, "..");
const home = realpathSync(mkdtempSync(join(tmpdir(), "hand-dev-")));
const copy = join(home, "checkout");
const agent = join(home, "agent");
const temporary = join(home, "tmp");
for (const dir of [copy, agent, temporary]) {
  mkdirSync(dir);
}
for (const name of [
  "start.ts",
  "package.json",
  "package.lock",
  "workspace.blood",
  "blood-toolchain.json",
  "bunfig.toml",
  "blood",
  "wasm",
  "src",
  "tui",
  "dev",
  "scripts",
  "tests/terminal-driver.ts",
  "tests/terminal-screen.ts",
  "tests/required.ts",
  "tests/fixture.ts",
  "tests/node-loopback.ts",
]) {
  cpSync(join(root, name), join(copy, name), { recursive: true });
}
symlinkSync(join(root, "node_modules"), join(copy, "node_modules"));
await configure(agent);
// Something that needs trust, and says when it runs.
const loaded = join(home, "loaded");
mkdirSync(join(copy, ".pi/extensions"), { recursive: true });
writeFileSync(
  join(copy, ".pi/extensions/mark.js"),
  `import { appendFileSync } from "node:fs";
export default () => appendFileSync(${JSON.stringify(loaded)}, "x");`,
);

function edit(file: string, from: string, to: string) {
  const path = join(copy, file);
  const text = readFileSync(path, "utf8");
  assert.ok(text.includes(from), `${file} has no ${from}`);
  writeFileSync(path, text.replace(from, to));
}
const isolated = isolatedEnv(home, agent);
const terminal = await nativeTerminal(
  [
    process.execPath,
    "--no-env-file",
    "--config=/dev/null",
    "start.ts",
    native ? "--native" : "--wasm",
    "--provider",
    "localtest",
    "--model",
    "fixture",
    "--no-mcp",
  ],
  copy,
  {
    // The compiler needs what devenv sets, and its cache.
    ...process.env,
    XDG_CACHE_HOME:
      process.env.XDG_CACHE_HOME ?? join(process.env.HOME ?? "", ".cache"),
    ...isolated,
    PATH: process.env.PATH,
    LANG: "C.UTF-8",
    TMPDIR: temporary,
  },
  { cols: 100, rows: 34 },
);
const { keys, waitFor, screen } = terminal;
const screenFile = "blood/client/units.blood";
const began = performance.now();
function step(name: string) {
  if (process.env.VERBOSE) {
    console.log(`${((performance.now() - began) / 1000).toFixed(1)}s ${name}`);
  }
}
/** The next client is on screen, in the same session. */
async function reloaded(title: string) {
  await waitFor(title, false, 40_000);
  await waitFor("Reloaded · built in");
  await waitFor("REPLY ONE");
  await waitFor(idle);
  // From Pi's own times: the client that saw the run has gone.
  await waitFor(/✓ Worked for \d[^]*╭─ ! echo SHELL/u);
}
try {
  await waitFor("Do you trust this folder?", false, 30_000);
  await terminal.press("2", "❯ 2. ");
  await terminal.press("Enter", "Do you trust this folder?", true);
  await waitFor("? keys", false, 30_000);
  fixture.reply = "REPLY ONE";
  keys("one", "Enter");
  await waitFor("REPLY ONE");
  await waitFor("? keys");

  // It comes after the run, also in the next client.
  keys("!echo SHELL", "Enter");
  await waitFor(/! echo SHELL[^]*╰─ exit 0/u);

  step("answered");
  // An edit starts the next client in the same session, with what was typed.
  keys("half a thought");
  await waitFor("half a thought");
  edit(screenFile, '"preview"', '"SECOND CLIENT"');
  rmSync(loaded);
  await reloaded("SECOND CLIENT");
  // The answer holds without asking again.
  assert.ok(existsSync(loaded), "Trust was lost");
  assert.match(screen(), /─\n› half a thought/u);
  terminal.clear();
  await waitFor("Ask anything");

  step("edited");
  // One that does not build changes nothing.
  edit(screenFile, "fn title(", "fn title((");
  await waitFor("Build failed.", false, 40_000);
  await waitFor("units.blood:");
  assert.match(screen(), /SECOND CLIENT/u);
  step("build failed");
  edit(screenFile, "fn title((", "fn title(");
  edit(screenFile, "SECOND CLIENT", "THIRD CLIENT");
  await reloaded("THIRD CLIENT");

  step("repaired");
  // During a run it waits, and nothing is asked twice.
  let release: (() => void) | undefined;
  fixture.hold = new Promise((resolve) => {
    release = resolve;
  });
  fixture.reply = "REPLY TWO";
  keys("two", "Enter");
  await waitFor("esc to interrupt");
  edit(screenFile, "THIRD CLIENT", "FOURTH CLIENT");
  await waitFor("reload waits for the run", false, 40_000);
  const sent = requests.length;
  fixture.hold = undefined;
  required(release)();
  await reloaded("FOURTH CLIENT");
  await waitFor("REPLY TWO");
  assert.equal(requests.length, sent);

  step("waited for a run");
  // A save while the build runs that only TypeScript was changed for.
  edit(screenFile, "FOURTH CLIENT", "FIFTH CLIENT");
  await Bun.sleep(350);
  edit("scripts/dev-profile.ts", "const root", "// Saved.\nconst root");
  await reloaded("FIFTH CLIENT");

  step("saved during a build");
  // A mistake that stops Pi can be repaired from the same client.
  const profile = "scripts/dev-profile.ts";
  const begin = 'const root = resolve(import.meta.dirname, "..");';
  edit(profile, begin, `${begin} process.exit(9);`);
  await waitFor("Pi stopped", false, 40_000);
  step("Pi died");
  edit(profile, " process.exit(9);", "");
  await reloaded("FIFTH CLIENT");

  step("Pi repaired");
  // A build that ends at once gives way to the one before.
  const start = "    let app = App.new(";
  const trap = "    let none: Vec<u64> = []\n    let _ = none[3]\n";
  edit("blood/client/opening.blood", start, `${trap}${start}`);
  await waitFor("This is the one before.", false, 40_000);
  await waitFor("? keys");
  await waitFor("REPLY TWO");
  edit("blood/client/opening.blood", trap, "");
  await reloaded("FIFTH CLIENT");

  step("build repaired");
  // Only TypeScript was new, so there is none before. The next save starts it again.
  if (!native) {
    edit(
      "tui/wasm-client.ts",
      "try {\n  await main",
      "try {\n  process.exit(9);\n  await main",
    );
    await waitFor("The client ended with code 9", false, 40_000);
    await Bun.sleep(500);
    edit("tui/wasm-client.ts", "  process.exit(9);\n", "  oops(;\n");
    await waitFor("Build failed.", false, 40_000);
    edit("tui/wasm-client.ts", "  oops(;\n", "");
    await waitFor("Restarted", false, 40_000);
    await waitFor("? keys");
    await waitFor("REPLY TWO");
    step("client died");
  }
  terminal.leave();
  assert.equal(await terminal.exit(8000), 0);
  assert.match(screen(), /bun start --(?:wasm|native) --resume [0-9a-f]{8}/u);
  assert.deepEqual(
    readdirSync(temporary).filter((name) => name.startsWith("pi-hand-wasm-")),
    [],
  );
  console.log(
    `Live reload: edits, a draft, a failed build, a run, a dead Pi and a dead client passed.`,
  );
} catch (error) {
  throw Error(`${String(error)}\n${screen()}`, { cause: error });
} finally {
  await terminal.close();
  await server.stop(true);
  await removeFolder(home);
}
