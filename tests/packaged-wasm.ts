// `pi-hand --wasm` in the published package: the real client in a terminal, on real Pi
// with the loopback fixture. Node and Bun side by side. Each part runs from a bundle of its
// own: the client, both threads and the list of providers.
//   bun run pack:npm && bun tests/packaged-wasm.ts
// With zip it is the installed Windows archive in Node, on this system:
//   bun run release:windows && bun tests/packaged-wasm.ts zip
import assert from "node:assert/strict";
import { existsSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import {
  agent,
  app,
  at,
  closeTrap,
  env,
  home,
  installed,
  installZip,
  launcher,
  project,
  run,
  strays,
  write,
  zipLauncher,
} from "./packaged-workspace.ts";
import { configure, fixture, requests, server } from "./fixture.ts";
import { nativeTerminal } from "./wasm-terminal.ts";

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
async function enter({ keys, waitFor }: Terminal, text: string) {
  keys(text);
  await waitFor(text);
  keys("Enter");
}
async function session(command: Array<string>) {
  const { dir } = project();
  const start = (...args: Array<string>) =>
    nativeTerminal(
      [...command, "--wasm", ...model, ...args],
      dir,
      { ...env, SSH_TTY: "/dev/pts/0" },
      size,
    );
  let resume = "";
  await during(start(), async (terminal) => {
    const { keys, waitFor, exit, raw } = terminal;
    await waitFor("? keys");
    keys("a first question");
    await waitFor("a first question");
    keys("Enter");
    await waitFor(reply);
    // A thread for the project's files, and one for pictures.
    keys("@che");
    await waitFor("❯ checks.png");
    keys("\u007f".repeat(4));
    await waitFor("❯ checks.png", true);
    await enter(terminal, "/image checks.png");
    await waitFor("▀▀▀");
    await enter(terminal, "/detach");
    await waitFor("▀▀▀", true);
    await enter(terminal, "/quit");
    assert.equal(await exit(8000), 0);
    resume =
      /(?:pi-hand(?:\.mjs|\.ps1)?'?) --wasm --resume ([0-9a-f]+)/u.exec(
        raw(),
      )?.[1] ?? "";
    assert.ok(resume, `no command to resume: ${raw().slice(-300)}`);
  });
  await during(start("--resume", resume), async ({ waitFor, exit, leave }) => {
    await waitFor("a first question");
    await waitFor("? keys");
    leave();
    assert.equal(await exit(8000), 0);
  });
  // Without a session, Pi's ways to sign in.
  await during(start(), async (terminal) => {
    const { waitFor, keys, exit, leave } = terminal;
    await waitFor("? keys");
    await enter(terminal, "/login");
    await waitFor(/❯ .*[Aa]nthropic/u);
    keys("Escape");
    await waitFor("Type to filter", true);
    leave();
    assert.equal(await exit(8000), 0);
  });
}
/** The settings file chooses the client, and --no-wasm today's for one launch. */
async function setting(command: Array<string>, index: number) {
  const { dir } = project();
  const config = at(`client-setting-${index}`);
  const file = join(config, "pi-hand/config.toml");
  const start = (...args: Array<string>) =>
    nativeTerminal(
      [...command, ...model, ...args],
      dir,
      { ...env, SSH_TTY: "/dev/pts/0", XDG_CONFIG_HOME: config },
      size,
    );
  /** One question to today's client, and the command that it prints. */
  async function today(warning = "") {
    let printed = "";
    await during(start("--no-wasm"), async (terminal) => {
      const { waitFor, exit, raw } = terminal;
      await waitFor("? for shortcuts");
      await enter(terminal, "a question for today");
      await waitFor(reply);
      await waitFor(warning);
      await waitFor("? for shortcuts");
      await enter(terminal, "/quit");
      assert.equal(await exit(8000), 0);
      printed = /--resume [0-9a-f]+[^\r\n]*/u.exec(raw())?.[0] ?? "";
    });
    return printed;
  }
  assert.match(await today(), /^--resume [0-9a-f]+ --no-mcp/u);
  // A key of a later version stops neither client, and both name it.
  write(file, "[client]\nwasm = true\nlater = 1\n");
  const printed = await today("client.later");
  assert.match(printed, /^--resume [0-9a-f]+ --no-wasm --no-mcp/u);
  const [, id = ""] = printed.split(" ");
  await during(start("--resume", id, "--no-wasm"), async (terminal) => {
    await terminal.waitFor("a question for today");
    await terminal.waitFor("? for shortcuts");
  });
  await during(start(), async (terminal) => {
    const { waitFor, leave, exit } = terminal;
    await waitFor("? keys");
    await enter(terminal, "a question for the preview");
    await waitFor(reply);
    await waitFor("client.later");
    await waitFor("? keys");
    leave();
    assert.equal(await exit(8000), 0);
  });
}
/** Ignored names are told once where the model gets no guidance either. */
async function unguided(command: Array<string>, index: number) {
  const config = at(`unguided-${index}`);
  write(join(config, "pi-hand/config.toml"), "[client]\nwam = true\n");
  const chosen = write(
    at(`unguided-${index}.toml`),
    "[client]\nwasm = true\nlater = 1\n",
  );
  const untrusted = project(false).dir;
  const { dir } = project();
  const scenes = [
    [untrusted, "client.wam", ["--no-wasm"]],
    [untrusted, "client.wam", ["--wasm"]],
    [dir, "client.later", ["--no-tools", "--config", chosen, "--no-wasm"]],
    [dir, "client.later", ["--no-tools", "--config", chosen]],
  ] as const;
  const scene = ([cwd, name, args]: (typeof scenes)[number]) =>
    during(
      nativeTerminal(
        [...command, ...model, ...args],
        cwd,
        { ...env, SSH_TTY: "/dev/pts/0", XDG_CONFIG_HOME: config },
        size,
      ),
      async (terminal) => {
        const { waitFor, screen } = terminal;
        const today = args.some((arg) => arg === "--no-wasm");
        const ready = today ? "? for shortcuts" : "? keys";
        for (const question of ["first question", "second question"]) {
          await waitFor(ready);
          await enter(terminal, question);
          await waitFor(new RegExp(`${question}[^]*${reply}`, "u"));
        }
        await waitFor(ready);
        assert.equal(screen().split(name).length, 2, "told once");
      },
    );
  await Promise.all(scenes.map(scene));
}
/** The scripted demo to its end, once more when asked, and until a key is pressed. */
async function demo(command: Array<string>) {
  const { dir } = project();
  const start = nativeTerminal(
    [...command, "--wasm", "--demo"],
    dir,
    { ...env, SSH_TTY: "/dev/pts/0", PI_HAND_FAST_DEMO: "1" },
    size,
  );
  await during(start, async (terminal) => {
    const { keys, waitFor, screen, exit, clear, leave } = terminal;
    const end = "All three layouts fit";
    await waitFor("local demo");
    await waitFor(end, false, 30_000);
    await waitFor("? keys");
    await enter(terminal, "demo");
    await waitFor("Attached: checks.png");
    assert.ok(!screen().includes(end), "it goes on in the same session");
    keys("x");
    await waitFor(/› .*x\s*$/mu);
    // Longer than any of its pauses. The picture may still come.
    await Bun.sleep(1500);
    assert.match(screen(), /^› .{0,20}x\s*$/mu);
    clear();
    await waitFor("Attached: checks.png", true).catch(() => {});
    leave();
    await Bun.sleep(300);
    leave();
    assert.equal(await exit(8000), 0);
  });
}
/** What ends without a client. */
function quick(command: Array<string>) {
  const { dir } = project();
  const say = (...args: Array<string>) => run(command, args, dir);
  assert.match(say("--wasm", "--version").text, /^pi-hand \d/u);
  assert.match(say("--help").text, /--wasm/u);
  assert.match(say("--wasm", "config", "show").text, /settings/iu);
  const piped = say("--wasm");
  assert.match(piped.text, /interactive terminal/u);
  assert.equal(piped.code, 1);
  const both = say("--wasm", "--no-wasm");
  assert.match(both.text, /^Use only one of --wasm and --no-wasm\.$/mu);
  assert.equal(both.code, 1);
}
const zip = process.argv[2] === "zip";
try {
  await configure(agent);
  fixture.reply = reply;
  if (zip) {
    await installZip();
  }
  for (const name of ["client", "pictures", "sessions"]) {
    const file = join(zip ? installed : app, `wasm/${name}.wasm`);
    assert.ok(existsSync(file), file);
  }
  const commands = zip ? [zipLauncher] : [launcher("node"), launcher("bun")];
  commands.forEach(quick);
  // At most four clients at once: GitHub's small machine starts no more in time.
  await Promise.all([...commands.map(session), ...commands.map(demo)]);
  await Promise.all(commands.map(setting));
  for (const [index, command] of commands.entries()) {
    await unguided(command, index);
  }
  assert.equal(requests.length, 12 * commands.length);
  assert.deepEqual(strays, []);
  assert.ok(!readdirSync(home).some((x) => x.startsWith("pi-hand-demo-")));
  console.log(
    `Packaged --wasm ${zip ? "in the Windows ZIP" : "in Node and Bun"}: a reply, files, a picture, sign-in choices, resuming, the setting and the demo passed.`,
  );
} finally {
  closeTrap();
  await server.stop(true);
  rmSync(home, { recursive: true, force: true });
}
