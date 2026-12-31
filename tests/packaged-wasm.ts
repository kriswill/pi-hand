// `pi-hand --wasm` in the published package: the real client in a terminal, on real Pi
// with the loopback fixture. Node and Bun side by side. Each part runs from a bundle of its
// own: the client, both threads and the list of providers.
//   bun run pack:npm && bun tests/packaged-wasm.ts
import assert from "node:assert/strict";
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import {
  agent,
  app,
  closeTrap,
  env,
  home,
  launcher,
  project,
  run,
  strays,
} from "./packaged-workspace.ts";
import type { Runtime } from "./packaged-workspace.ts";
import { configure, fixture, requests, server } from "./fixture.ts";
import { nativeTerminal } from "./native-terminal.ts";

const model = ["--provider", "localtest", "--model", "fixture", "--no-mcp"];
const reply = "PACKAGED REPLY.";
const size = { cols: 110, rows: 36 };
type Terminal = Awaited<ReturnType<typeof nativeTerminal>>;

async function during(
  start: Promise<Terminal>,
  scene: (terminal: Terminal) => Promise<void>,
) {
  const terminal = await start;
  try {
    await scene(terminal);
  } catch (error) {
    throw Error(`${String(error)}\n${terminal.screen()}`, { cause: error });
  } finally {
    await terminal.close();
  }
}
/** Types a command, and takes it once the client shows it. */
async function command({ keys, waitFor }: Terminal, text: string) {
  keys(text);
  await waitFor(text);
  keys("Enter");
}
async function session(runtime: Runtime) {
  const { dir } = project();
  const start = (...args: Array<string>) =>
    nativeTerminal(
      [...launcher(runtime), "--wasm", ...model, ...args],
      dir,
      { ...env, SSH_TTY: "/dev/pts/0" },
      size,
    );
  let resume = "";
  await during(start(), async (terminal) => {
    const { keys, waitFor, exit, raw } = terminal;
    await waitFor("? for shortcuts");
    keys("a first question");
    await waitFor("a first question");
    keys("Enter");
    await waitFor(reply);
    // A thread for the project's files, and one for pictures.
    keys("@che");
    await waitFor("❯ checks.png");
    keys("\u007f".repeat(4));
    await waitFor("❯ checks.png", true);
    await command(terminal, "/image checks.png");
    await waitFor("▀▀▀");
    await command(terminal, "/detach");
    await waitFor("▀▀▀", true);
    await command(terminal, "/quit");
    assert.equal(await exit(8000), 0);
    resume =
      /(?:pi-hand(?:\.mjs)?'?) --wasm --resume ([0-9a-f]+)/u.exec(raw())?.[1] ??
      "";
    assert.ok(resume, `no command to resume: ${raw().slice(-300)}`);
  });
  await during(start("--resume", resume), async ({ waitFor, exit, leave }) => {
    await waitFor("a first question");
    await waitFor("? for shortcuts");
    leave();
    assert.equal(await exit(8000), 0);
  });
  // Without a session, Pi's ways to sign in.
  await during(start(), async (terminal) => {
    const { waitFor, keys, exit, leave } = terminal;
    await waitFor("? for shortcuts");
    await command(terminal, "/login ");
    await waitFor(/❯ .*[Aa]nthropic/u);
    keys("Escape");
    await waitFor("Type to filter", true);
    leave();
    assert.equal(await exit(8000), 0);
  });
}
/** What ends without a client. */
function quick(runtime: Runtime) {
  const { dir } = project();
  const say = (...args: Array<string>) => run(launcher(runtime), args, dir);
  assert.match(say("--wasm", "--version").text, /^pi-hand \d/u);
  assert.match(say("--help").text, /--wasm/u);
  assert.match(say("--wasm", "config", "show").text, /settings/iu);
  const piped = say("--wasm");
  assert.match(piped.text, /interactive terminal/u);
  assert.equal(piped.code, 1);
}
try {
  await configure(agent);
  fixture.reply = reply;
  for (const name of ["client", "pictures", "sessions"]) {
    assert.ok(existsSync(join(app, `wasm/${name}.wasm`)), name);
  }
  quick("node");
  quick("bun");
  await Promise.all([session("node"), session("bun")]);
  assert.equal(requests.length, 2);
  assert.deepEqual(strays, []);
  console.log(
    "Packaged --wasm in Node and Bun: a reply, files, a picture, sign-in choices and resuming passed.",
  );
} finally {
  closeTrap();
  await server.stop(true);
  rmSync(home, { recursive: true, force: true });
}
