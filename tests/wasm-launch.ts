// What starts and ends the new client, on real Pi: settings and their approval, a
// second copy of pi-hand, signing in, and the command that resumes. Through
// dev/wasm.ts, as a user starts it. Run by scripts/blood-build.ts.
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
import { bunFlags, isolatedEnv } from "../tui/platform.ts";
import { nativeTerminal, removeFolder } from "./wasm-terminal.ts";
import { required } from "./required.ts";

const [client, only] = process.argv.slice(2);
if (!client) {
  throw Error("usage: wasm-launch.ts CLIENT [SCENE]");
}
process.env.PI_HAND_TEST_BIN = process.execPath;
const { configure, fixture, messageText, requests, server } =
  await import("./fixture.ts");
const model = ["--provider", "localtest", "--model", "fixture", "--no-mcp"];
const question = "Use this project’s pi-hand settings?";
const toml = (text: string) => `[pictx]\nintroduction = "${text}"\n`;

function sandbox() {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "hand-launch-")));
  const cwd = join(home, "project");
  const agent = join(home, "agent");
  mkdirSync(join(cwd, ".pi-hand"), { recursive: true });
  mkdirSync(join(agent, "extensions"), { recursive: true });
  const env = { ...isolatedEnv(home, agent), LANG: "C.UTF-8" };
  const command = [
    process.execPath,
    ...bunFlags,
    join(import.meta.dir, "../dev/wasm.ts"),
    client ?? "",
  ];
  const today = [
    process.execPath,
    ...bunFlags,
    join(import.meta.dir, "../tui/main.ts"),
  ];
  const size = { cols: 130, rows: 40 };
  return {
    home,
    cwd,
    agent,
    env,
    project: join(cwd, ".pi-hand/config.toml"),
    start: (args: Array<string>, more: NodeJS.ProcessEnv = {}) =>
      nativeTerminal([...command, ...args], cwd, { ...env, ...more }, size),
    /** Today's client asks the same before it starts. */
    startToday: (args: Array<string>) =>
      nativeTerminal([...today, ...args], cwd, env, size),
    /** Without a terminal: what it says and how it ends. */
    async refuse(args: Array<string>) {
      const run = Bun.spawn([...command, ...args], {
        cwd,
        env,
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
      });
      const said = await Promise.all([
        new Response(run.stdout).text(),
        new Response(run.stderr).text(),
      ]);
      return { code: await run.exited, said: said.join("") };
    },
  };
}
type Box = ReturnType<typeof sandbox>;
type Running = Awaited<ReturnType<Box["start"]>>;
/** What was typed before the question could be read does not count. That ends 0.4 seconds
 * after it is there, and a busy Windows runner has shown it to us later than that. */
async function tooEarly({ keys, waitFor }: Running) {
  const early = process.platform === "win32";
  if (early) {
    keys("1", "Enter");
  }
  await waitFor("Do you trust this folder?");
  await waitFor("3. No, continue without trust");
  if (!early) {
    keys("1", "Enter");
  }
  await Bun.sleep(900);
}
/** A choice and its Enter that come at once were typed for something else, also if the console
 * has held them back until now. Windows did that once. */
async function together({ press, screen }: Running) {
  await press("1\r", "❯ 1. ");
  await Bun.sleep(300);
  assert.match(screen(), /Do you trust this folder\?/u);
}
/** Runs `scene` in a client that is gone afterwards. */
async function during(
  terminal: Running,
  scene: (terminal: Running) => Promise<void>,
) {
  try {
    await scene(terminal);
  } catch (error) {
    const screen =
      terminal.screen().trim() ||
      `Nothing. Written: ${JSON.stringify(terminal.raw().slice(-3000))}`;
    throw Error(`${String(error)}\n${screen}`, { cause: error });
  } finally {
    await terminal.close();
  }
}
async function quit(terminal: Running) {
  terminal.keys("/quit");
  await terminal.waitFor("/quit");
  terminal.keys("Enter");
  assert.equal(await terminal.exit(8000), 0);
}
/** Pi answers a stopped prompt with its session. Until that is read, Enter waits. */
async function askAgain({ keys, waitFor }: Running) {
  for (let tries = 0; tries < 5; tries++) {
    keys("Enter");
    try {
      return await waitFor(question, false, 1000);
    } catch {
      // Pressed too early: the prompt is still there.
    }
  }
  throw Error("Enter did not send the prompt again");
}
function introduction() {
  const first = required(requests.at(-1)?.messages[0]);
  return /pictx · Working context\n(.*)\n/u.exec(messageText(first))?.[1];
}

const mark = (file?: string) =>
  `import { appendFileSync } from "node:fs";
export default () => appendFileSync(${JSON.stringify(file)}, "x");`;
const took = (file = "") => {
  const did = existsSync(file);
  rmSync(file, { force: true });
  return did;
};
/** Extensions in this folder and in another that leave a mark, and /hop, which opens a
 * session of the other folder. */
function plant({ home, cwd, agent }: Box) {
  const [here, there, hopped] = ["here", "there", "hopped"].map((name) =>
    join(home, name),
  );
  const other = join(home, "other");
  for (const [folder, file] of [
    [cwd, here],
    [other, there],
  ] as const) {
    mkdirSync(join(folder ?? "", ".pi/extensions"), { recursive: true });
    writeFileSync(join(folder ?? "", ".pi/extensions/mark.js"), mark(file));
  }
  const session = join(home, "other.jsonl");
  const header = {
    type: "session",
    version: 3,
    id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    cwd: other,
  };
  writeFileSync(session, `${JSON.stringify(header)}\n`);
  writeFileSync(
    join(agent, "extensions/hop.js"),
    `import { writeFileSync } from "node:fs";
export default (pi) => pi.registerCommand("hop", { handler: async (_, ctx) => {
  await ctx.switchSession(${JSON.stringify(session)});
  writeFileSync(${JSON.stringify(hopped)}, "x");
} });`,
  );
  async function hop({ keys, waitFor }: Running) {
    keys("/hop");
    await waitFor("/hop");
    // The first Enter can go to the list of commands.
    let did = false;
    for (let i = 0; i < 20 && !did; i++) {
      keys("Enter");
      await Bun.sleep(300);
      did = took(hopped);
    }
    assert.ok(did, "The session did not change");
    assert.ok(!took(there), "Trust reached another folder");
  }
  return { ran: () => took(here), hop };
}

async function chooseKey({ keys, waitFor }: Running, command = true) {
  if (command) {
    await waitFor("/login · Connect provider");
    keys("/login");
    await waitFor("/login ");
    keys("Enter");
  }
  await waitFor("Sign in with Pi");
  keys("anthropic api key");
  await waitFor("❯ Anthropic API key");
  keys("Enter");
  await waitFor("Enter Anthropic API key:");
}

const scenes: Record<string, (box: Box) => Promise<void>> = {
  async settings(box) {
    await configure(box.agent);
    writeFileSync(
      join(box.agent, "trust.json"),
      JSON.stringify({ [box.cwd]: true }),
    );
    writeFileSync(box.project, toml("Keep the soundings."));
    writeFileSync(join(box.cwd, "trial.toml"), toml("Trial text."));
    await during(await box.start(model), async (terminal) => {
      const { keys, waitFor } = terminal;
      await waitFor("? keys");
      fixture.reply = "FIRST REPLY";
      keys("Check the quay.");
      await waitFor("Check the quay.");
      keys("Enter");
      await waitFor(question);
      await waitFor("Introduction: Keep the soundings.");
      await waitFor(/1\. No.*still be sent/u);
      keys("Escape");
      await waitFor("Nothing was sent");
      await waitFor(/─\n› *Check the quay\./u);
      assert.equal(requests.length, 0);
      await askAgain(terminal);
      keys("Enter", "2");
      await waitFor("❯ 2. Yes");
      keys("Enter");
      await waitFor("FIRST REPLY");
      assert.equal(introduction(), "Keep the soundings.");
      await waitFor("? keys");
      await quit(terminal);
    });
    // Approved once. A named file needs no approval, and resuming names it again.
    const named = [...model, "--hand-confirm-edits", "--config", "trial.toml"];
    let session = "";
    await during(await box.start(named), async (terminal) => {
      const { keys, waitFor } = terminal;
      await waitFor("? keys");
      fixture.reply = "TRIAL REPLY";
      keys("Again.", "Enter");
      await waitFor("TRIAL REPLY");
      assert.equal(introduction(), "Trial text.");
      await waitFor("? keys");
      keys("/update", "Enter");
      await waitFor("Update checks disabled.");
      await quit(terminal);
      // The window can wrap it anywhere, also at a space.
      const screen = terminal.screen().replaceAll(/\s/gu, "");
      const [, id = "", rest] = required(
        /resume([0-9a-f]{8})(.*)$/u.exec(screen),
      );
      session = id;
      const file = join(box.cwd, "trial.toml");
      assert.equal(rest, `--config'${file}'--no-mcp--hand-confirm-edits`);
    });
    const resumed = [...model, "--resume", session];
    await during(await box.start(resumed), async (terminal) => {
      await terminal.waitFor("TRIAL REPLY");
      await terminal.waitFor("? keys");
      await quit(terminal);
    });
  },

  async refusals(box) {
    await configure(box.agent);
    for (const [args, code, said] of [
      [
        ["--nope"],
        1,
        /^Unsupported option: --nope\nSee pi-hand help flags\.\n$/u,
      ],
      [["--model"], 1, /^Missing value for --model\n$/u],
      [["--hand-settings", "{}"], 1, /is internal/u],
      [
        ["--approve"],
        1,
        /^Unsupported option: --approve\nSee pi-hand help flags\.\n$/u,
      ],
      [
        ["--workspace"],
        1,
        process.platform === "win32"
          ? /on Windows/u
          : /requires an interactive/u,
      ],
      [["--resume", "0123abcd"], 1, /No matching saved session/u],
      [["--resume"], 1, /^Expected 8–32 hex digits/u],
      [["--resume", ""], 1, /^Expected 8–32 hex digits/u],
      [["--config", "none.toml"], 1, /file not found\. Nothing was started/u],
      [[], 1, /requires an interactive terminal/u],
      [["--version"], 0, /^pi-hand \d/u],
      [["config", "show"], 0, /config\.toml/u],
    ] as const) {
      const end = await box.refuse([...args]);
      assert.match(end.said, said);
      assert.equal(end.code, code, args.join(" "));
    }
  },

  async conflict(box) {
    await configure(box.agent);
    for (const name of ["one", "two"]) {
      writeFileSync(
        join(box.agent, `extensions/${name}.js`),
        `export default (pi) => { pi.registerFlag("hand", { type: "boolean" }); }`,
      );
    }
    const start = () => box.start(model);
    await during(await start(), async ({ keys, waitFor, exit }) => {
      await waitFor("Type yes to retry");
      keys("Enter");
      assert.equal(await exit(5000), 1);
    });
    await during(await start(), async (terminal) => {
      await terminal.waitFor("Type yes to retry");
      terminal.keys("yes", "Enter");
      await terminal.waitFor("? keys");
      fixture.reply = "ALONE";
      terminal.keys("hello", "Enter");
      await terminal.waitFor("Worked for");
      await terminal.waitFor("? keys");
      await quit(terminal);
      // Else the same question comes again.
      const shown = terminal.screen().replaceAll("\n", "");
      assert.match(shown, / resume [0-9a-f]{8}.*--no-extensions/u);
    });
  },

  // Both clients ask before Pi starts, because Pi itself would not.
  async trust(box) {
    await configure(box.agent);
    const saved = join(box.agent, "trust.json");
    const { ran, hop } = plant(box);
    // Today's client starts another Pi on Windows, which this test does not have.
    const clients =
      process.platform === "win32" ? [box.start] : [box.start, box.startToday];
    for (const start of clients) {
      const begin = () => start(model);
      if (process.platform !== "win32") {
        await during(await begin(), async ({ keys, waitFor, exit }) => {
          await waitFor("Do you trust this folder?");
          keys("C-c");
          assert.equal(await exit(5000), 0);
        });
        assert.ok(!ran(), "Pi started");
      }
      for (const [key, trusted] of [
        ["3", false],
        ["2", true],
        ["1", true],
      ] as const) {
        await during(await begin(), async (terminal) => {
          const { keys, waitFor } = terminal;
          await tooEarly(terminal);
          await together(terminal);
          keys("3");
          await waitFor("❯ 3. ");
          assert.ok(!ran(), "Pi started");
          for (const [press, at] of ["11", "22", "x2", "j3", "j1", "k3"]) {
            keys(press ?? "");
            await waitFor(`❯ ${at}. `);
          }
          keys(key);
          await waitFor(`❯ ${key}. `);
          await terminal.press("Enter", "Do you trust this folder?", true);
          await waitFor(/\? (?:keys|for shortcuts)/u);
          if (key === "2") {
            await hop(terminal);
          } else {
            await quit(terminal);
          }
        });
        assert.equal(ran(), trusted, `after ${key}`);
        assert.equal(existsSync(saved), key === "1");
      }
      assert.deepEqual(JSON.parse(readFileSync(saved, "utf8")), {
        [box.cwd]: true,
      });
      await during(await begin(), async (terminal) => {
        await terminal.waitFor(/\? (?:keys|for shortcuts)/u);
        await quit(terminal);
      });
      assert.ok(ran(), "It was remembered");
      rmSync(saved);
    }
  },

  // `resume` and `login` open their list by themselves, in both clients.
  async opens(box) {
    await configure(box.agent);
    plant(box);
    const clients =
      process.platform === "win32" ? [box.start] : [box.start, box.startToday];
    const ready = /\? (?:keys|for shortcuts)/u;
    for (const start of clients) {
      const answer = async (terminal: Running) => {
        await tooEarly(terminal);
        assert.doesNotMatch(terminal.screen(), /type to filter/u);
        terminal.keys("2");
        await terminal.waitFor("❯ 2. ");
        await terminal.press("Enter", "Do you trust this folder?", true);
      };
      await during(await start(model), async (terminal) => {
        await answer(terminal);
        await terminal.waitFor(ready);
        fixture.reply = "KEPT REPLY";
        terminal.keys("Keep this.", "Enter");
        await terminal.waitFor("KEPT REPLY");
        await terminal.waitFor(ready);
        await quit(terminal);
      });
      const sent = requests.length;
      for (const [command, title] of [
        ["resume", "Resume · type to filter"],
        ["login", "Sign in with Pi · type to filter"],
      ] as const) {
        await during(await start([command, ...model]), async (terminal) => {
          const { keys, waitFor } = terminal;
          await answer(terminal);
          await waitFor(title);
          keys("Escape");
          await waitFor(title, true);
          // A new session is not a new start.
          keys("/new");
          await waitFor("/new");
          keys("Enter");
          await Bun.sleep(700);
          await waitFor(ready);
          assert.ok(!terminal.screen().includes(title), "It opened again");
          if (command === "resume") {
            keys("/resume");
            await waitFor("/resume");
            keys("Enter");
            await waitFor(title);
            keys("Enter");
            await waitFor("KEPT REPLY");
            await waitFor(ready);
          }
          await quit(terminal);
        });
      }
      assert.equal(requests.length, sent, "Something went to the model");
    }
  },

  async login(box) {
    const auth = join(box.agent, "auth.json");
    await during(await box.start(["login", "--no-mcp"]), async (terminal) => {
      const { keys, waitFor } = terminal;
      await chooseKey(terminal, false);
      // For Pi alone, also on Windows: no client has the terminal now.
      keys("C-c");
      await waitFor("Sign-in cancelled or incomplete.");
      assert.ok(
        !existsSync(auth) || !readFileSync(auth, "utf8").includes("SYNTHETIC"),
      );
      // The list does not open by itself again: this types the command.
      await chooseKey(terminal);
      keys("SYNTHETIC-NOT-A-KEY", "Enter");
      await waitFor(/Pi setup finished\. Using claude-/u);
      assert.ok(!terminal.screen().includes("SYNTHETIC"));
      assert.match(readFileSync(auth, "utf8"), /SYNTHETIC-NOT-A-KEY/u);
      await quit(terminal);
    });
    assert.equal(requests.length, 0);
  },
};

if (only) {
  const box = sandbox();
  try {
    await required(scenes[only])(box);
  } finally {
    await removeFolder(box.home);
    await server.stop(true);
  }
} else {
  await server.stop(true);
  const names = Object.keys(scenes);
  const runs = await Promise.all(
    names.map(async (name) => {
      const run = Bun.spawn(
        [process.execPath, "--no-env-file", import.meta.path, client, name],
        { stdout: "pipe", stderr: "pipe" },
      );
      const said = await Promise.all([
        new Response(run.stdout).text(),
        new Response(run.stderr).text(),
      ]);
      return (await run.exited) ? `${name}:\n${said.join("\n")}` : "";
    }),
  );
  const failed = runs.filter(Boolean);
  if (failed.length) {
    throw Error(failed.join("\n\n"));
  }
  console.log(`Launch: ${names.join(", ")} passed.`);
}
