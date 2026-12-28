// What starts and ends the native client, on real Pi: settings and their approval, a
// second copy of pi-hand, signing in, and the command that resumes. Through
// dev/native.ts, as a user starts it. Run by scripts/blood-build.ts.
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bunFlags, isolatedEnv } from "../tui/platform.ts";
import { nativeTerminal, removeFolder } from "./native-terminal.ts";
import { required } from "./required.ts";

const [client, only] = process.argv.slice(2);
if (!client) {
  throw Error("usage: native-launch.ts NATIVE_CLIENT [SCENE]");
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
    join(import.meta.dir, "../dev/native.ts"),
    client ?? "",
  ];
  return {
    home,
    cwd,
    agent,
    env,
    project: join(cwd, ".pi-hand/config.toml"),
    start: (args: Array<string>, more: NodeJS.ProcessEnv = {}) =>
      nativeTerminal(
        [...command, ...args],
        cwd,
        { ...env, ...more },
        { cols: 130, rows: 40 },
      ),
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
/** Runs `scene` in a client that is gone afterwards. */
async function during(
  terminal: Running,
  scene: (terminal: Running) => Promise<void>,
) {
  try {
    await scene(terminal);
  } catch (error) {
    throw Error(`${String(error)}\n${terminal.screen()}`, { cause: error });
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

async function chooseKey({ keys, waitFor }: Running) {
  await waitFor("/login connects a provider");
  keys("/login");
  await waitFor("/login ");
  keys("Enter");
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
      await waitFor("Enter sends");
      fixture.reply = "FIRST REPLY";
      keys("Check the quay.");
      await waitFor("Check the quay.");
      keys("Enter");
      await waitFor(question);
      await waitFor("Introduction: Keep the soundings.");
      await waitFor(/1\. No.*still be sent/u);
      keys("Escape");
      await waitFor("Nothing was sent");
      await waitFor(/─\n *Check the quay\./u);
      assert.equal(requests.length, 0);
      await askAgain(terminal);
      keys("Enter", "2");
      await waitFor("❯ 2. Yes");
      keys("Enter");
      await waitFor("FIRST REPLY");
      assert.equal(introduction(), "Keep the soundings.");
      await waitFor("Enter sends");
      await quit(terminal);
    });
    // Approved once. A named file needs no approval, and resuming names it again.
    const named = [...model, "--hand-confirm-edits", "--config", "trial.toml"];
    let hint = "";
    await during(await box.start(named), async (terminal) => {
      const { keys, waitFor } = terminal;
      await waitFor("Enter sends");
      fixture.reply = "TRIAL REPLY";
      keys("Again.", "Enter");
      await waitFor("TRIAL REPLY");
      assert.equal(introduction(), "Trial text.");
      await waitFor("Enter sends");
      await quit(terminal);
      const screen = terminal.screen().replaceAll("\n", "");
      hint = required(/--resume [0-9a-f]{8} .*$/u.exec(screen))[0];
      const file = join(box.cwd, "trial.toml");
      assert.equal(
        hint.slice(18),
        `--config '${file}' --no-mcp --hand-confirm-edits`,
      );
    });
    const resumed = [...model, "--resume", hint.slice(9, 17)];
    await during(await box.start(resumed), async (terminal) => {
      await terminal.waitFor("TRIAL REPLY");
      await terminal.waitFor("Enter sends");
      await quit(terminal);
    });
  },

  async refusals(box) {
    await configure(box.agent);
    for (const [args, code, said] of [
      [["--nope"], 1, /^Unsupported option: --nope\n$/u],
      [["--model"], 1, /^Missing value for --model\n$/u],
      [["--hand-settings", "{}"], 1, /is internal/u],
      [["--workspace"], 1, /not in this preview/u],
      [["--resume", "0123abcd"], 1, /No matching saved session/u],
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
      await terminal.waitFor("Enter sends");
      await quit(terminal);
    });
  },

  async login(box) {
    const auth = join(box.agent, "auth.json");
    await during(await box.start(["--no-mcp"]), async (terminal) => {
      const { keys, waitFor } = terminal;
      await chooseKey(terminal);
      // For Pi alone, also on Windows: no client has the terminal now.
      keys("C-c");
      await waitFor("Sign-in cancelled or incomplete.");
      assert.ok(
        !existsSync(auth) || !readFileSync(auth, "utf8").includes("SYNTHETIC"),
      );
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
  console.log(`Native launch: ${names.join(", ")} passed.`);
}
