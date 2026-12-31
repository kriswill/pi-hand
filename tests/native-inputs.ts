// What the user can do besides prompts in the native client, on real Pi: models and
// reasoning effort, questions that take text, `!` commands and pictures. Run by scripts/blood-build.ts.
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { program } from "../dev/client-program.ts";
import { isolatedEnv } from "../tui/platform.ts";
import { field, objectJSON } from "../src/values.ts";
import { nativeTerminal, removeFolder } from "./native-terminal.ts";
import type { NativeTerminal } from "./native-terminal.ts";
import { required } from "./required.ts";

const [client, only] = process.argv.slice(2);
if (!client) {
  throw Error("usage: native-inputs.ts NATIVE_CLIENT [SCENE]");
}
process.env.PI_HAND_TEST_BIN = process.execPath;
const { configure, fixture, requests, server } = await import("./fixture.ts");
const home = realpathSync(mkdtempSync(join(tmpdir(), "hand-inputs-")));
const cwd = join(home, "project");
const agent = join(home, "agent");
const usual = ["--provider", "localtest", "--model", "fixture"];
/** Runs `scene` in a client that is gone afterwards. */
async function during(
  args: Array<string>,
  scene: (terminal: NativeTerminal) => Promise<void>,
  more: NodeJS.ProcessEnv = {},
) {
  const terminal = await nativeTerminal(
    [...program(client ?? ""), "--no-mcp", ...args],
    cwd,
    {
      ...isolatedEnv(home, agent),
      LANG: "C.UTF-8",
      SSH_TTY: "/dev/pts/0",
      PI_HAND_PI: process.execPath,
      PI_HAND_PI_ENTRY: join(
        import.meta.dir,
        "../node_modules/@earendil-works/pi-coding-agent/dist/bun/cli.js",
      ),
      PI_HAND_EXTENSION: join(import.meta.dir, "../src/standalone.ts"),
      ...more,
    },
    { cols: 110, rows: 40 },
  );
  try {
    await terminal.waitFor("? for shortcuts");
    await scene(terminal);
    terminal.leave();
    assert.equal(await terminal.exit(8000), 0);
  } catch (error) {
    throw Error(`${String(error)}\n${terminal.screen()}`, { cause: error });
  } finally {
    await terminal.close();
  }
}
async function command({ keys, waitFor }: NativeTerminal, text: string) {
  keys(text);
  await waitFor(text);
  keys("Enter");
}
const ask = (question: object) => ({
  description: "Ask the user",
  command: `pi-hand:ask ${JSON.stringify(question)}`,
});
const later = process.platform === "win32" ? "\u0011" : "\u001b\r";
/** Types a prompt during a run. It is then one of `count` that wait. */
async function queue(terminal: NativeTerminal, text: string, count: number) {
  const { keys, waitFor, screen } = terminal;
  keys(text);
  await waitFor(text);
  const key = text.startsWith("follow") ? later : "Enter";
  // Pi may not have answered the one before. Then the prompt stays, with a hint that can be
  // gone again before it was seen.
  for (let tries = 0; tries < 10 && screen().includes(`› ${text}`); tries++) {
    keys(key);
    await waitFor(`[${count} queued] ↑ review`, false, 3000).catch(() => {});
  }
  await waitFor(`[${count} queued] ↑ review`);
}
/** Starts a run that goes on until the answer is called. */
async function begin({ keys, waitFor }: NativeTerminal) {
  const { promise, resolve } = Promise.withResolvers<void>();
  fixture.hold = promise;
  fixture.reply = "DONE";
  keys("Begin", "Enter");
  await waitFor("esc to interrupt");
  return () => {
    fixture.hold = undefined;
    resolve();
  };
}
const lastSays = (text: string) =>
  JSON.stringify(requests.at(-1) ?? "").includes(text);
/** What the last request says, in this order, and nothing of the rest. */
function inOrder(...texts: Array<string>) {
  const said = JSON.stringify(requests.at(-1));
  const places = texts.map((text) => said.indexOf(text));
  assert.ok(!places.includes(-1), said);
  assert.deepEqual(
    places,
    places.toSorted((a, b) => a - b),
  );
  return said;
}
/** At a picture that an answer names. Only Ctrl+P opens it. */
async function look(terminal: NativeTerminal) {
  const { keys, waitFor } = terminal;
  fixture.reply = "See ![it](my%20chart.png)";
  keys("Show it", "Enter");
  await waitFor("See it");
  await waitFor("? for shortcuts");
  await command(terminal, "/preview");
  await waitFor("Local preview only");
  keys("Enter");
  await waitFor("Ctrl+P preview");
  keys("\u0010");
  await waitFor(/Local preview only: \S/u);
}
/** A clipboard that never answers: Esc gives it up, and nothing waits for it. */
async function giveUp(terminal: NativeTerminal, program: string) {
  const { keys, waitFor } = terminal;
  // In one step: a system can refuse to run a file that has just been written.
  const next = `${program}.next`;
  writeFileSync(next, "#!/bin/sh\nexec sleep 30\n", { mode: 0o755 });
  renameSync(next, program);
  keys("\u0016");
  await waitFor("Reading image…");
  keys("Escape");
  // A key right behind Escape would make it Alt, and half a frame can lack the status.
  await Bun.sleep(150);
  await waitFor("Reading image…", true);
  await command(terminal, "/image my chart.png");
  await waitFor("Attached: my chart.png", false, 2000);
  await command(terminal, "/detach");
  await waitFor("Attached:", true);
}
const lastModel = () => field(requests.at(-1), "model");

const scenes: Record<string, () => Promise<void>> = {
  async models() {
    // A second model, which reasons.
    const file = join(agent, "models.json");
    const config = readFileSync(file, "utf8").replace(
      '"models":[',
      '"models":[{"id":"thinker","name":"The Thinker","reasoning":true,"input":["text"],"contextWindow":100000,"maxTokens":1000},',
    );
    writeFileSync(file, config);
    const preference = join(agent, "pi-hand-model.json");
    // A model on the command line: a choice is for this run alone.
    await during(usual, async (terminal) => {
      const { keys, waitFor } = terminal;
      await command(terminal, "/model");
      await waitFor("localtest/thinker");
      await waitFor(/localtest\/fixture +current/u);
      keys("think");
      await waitFor("localtest/fixture", true);
      keys("Enter");
      await waitFor("Model: localtest/thinker");
      await waitFor("? for shortcuts");
      await command(terminal, "/effort");
      await waitFor("Reasoning effort");
      keys("high");
      await waitFor("❯ high");
      keys("Enter");
      await waitFor("Reasoning effort updated.");
      await waitFor("thinker · high");
      fixture.reply = "THOUGHT";
      keys("Hello", "Enter");
      await waitFor("THOUGHT");
      await waitFor("? for shortcuts");
      assert.equal(lastModel(), "thinker");
    });
    assert.ok(!existsSync(preference));
    await during([], async (terminal) => {
      await command(terminal, "/model");
      await terminal.waitFor("remember for future pi-hand launches");
      terminal.keys("thinker", "Enter");
      await terminal.waitFor("Model: localtest/thinker");
      await terminal.waitFor("? for shortcuts");
    });
    assert.deepEqual(objectJSON(readFileSync(preference, "utf8")), {
      provider: "localtest",
      id: "thinker",
    });
    // Pi itself would start with another one.
    writeFileSync(
      join(agent, "settings.json"),
      JSON.stringify({ defaultProvider: "localtest", defaultModel: "fixture" }),
    );
    await during(["--thinking", "low"], async ({ waitFor }) => {
      await waitFor("thinker · low");
    });
    writeFileSync(
      preference,
      JSON.stringify({ provider: "localtest", id: "gone" }),
    );
    await during([], async ({ waitFor }) => {
      await waitFor("Saved model unavailable.");
      await waitFor(/fixture · off +\? for/u);
    });
  },
  /** The model asks for a choice and for words, and an extension for a line. */
  async questions() {
    writeFileSync(
      join(agent, "extensions/asker.js"),
      `export default (pi) => pi.registerCommand("name-it", { description: "asks", handler: async (_, ctx) => {
  const name = await ctx.ui.input("Name the branch", "feat/x");
  const text = await ctx.ui.editor("Edit the note", "first line");
  ctx.ui.notify("GOT " + JSON.stringify([name, text]));
} });`,
    );
    await during(usual, async (terminal) => {
      const { keys, waitFor } = terminal;
      fixture.bashCall = ask({
        text: "Which layout?",
        choices: ["Stacked", "Split"],
      });
      fixture.reply = "THANKS";
      keys("Plan it", "Enter");
      await waitFor("❯ 1. Stacked");
      await waitFor("Plan it");
      await Bun.sleep(500);
      keys("2");
      await waitFor("❯ 2. Split");
      keys("Enter");
      await waitFor("THANKS");
      await waitFor("? for shortcuts");
      requests.length = 0;
      fixture.bashCall = ask({ text: "What is missing?" });
      keys("Go on", "Enter");
      await waitFor("Type your feedback");
      await Bun.sleep(500);
      keys("a footer");
      await waitFor("a footer");
      keys("Enter");
      await waitFor("You: a footer");
      await waitFor("? for shortcuts");
      const sent = JSON.stringify(requests.at(-1));
      assert.match(sent, /User answer: Split/u);
      assert.match(sent, /User answer: a footer/u);
      await command(terminal, "/name-it");
      await waitFor("Name the branch");
      await Bun.sleep(500);
      keys("feat/y", "Enter");
      await waitFor("first line");
      await Bun.sleep(500);
      keys(" more", "Enter");
      await waitFor('GOT ["feat/y","first line more"]');
    });
  },
  /** `!` and `!!`: what the model gets to see, stopping one, and resuming. */
  async shell() {
    await during([...usual, "--session", join(home, "s.jsonl")], async (t) => {
      const { keys, waitFor } = t;
      keys("!echo SHARED; false");
      await waitFor("shared with your next message");
      keys("Enter");
      await waitFor("exit 1");
      await waitFor("The model will see this output");
      keys("!!echo PRI''VATE");
      await waitFor("not sent to the model");
      keys("Enter");
      await waitFor("PRIVATE");
      await waitFor("Not sent to the model.");
      keys("!sh: sleep 30");
      await waitFor("sleep 30");
      keys("Enter");
      await waitFor("Running sh · Esc to cancel");
      keys("Escape");
      await waitFor("Cancelled");
      fixture.reply = "SEEN";
      keys("What did it say?", "Enter");
      await waitFor("SEEN");
      await waitFor("? for shortcuts");
      const sent = JSON.stringify(requests.at(-1));
      assert.match(sent, /SHARED/u);
      assert.doesNotMatch(sent, /PRIVATE|PRI''VATE/u);
    });
    await during([...usual, "--session", join(home, "s.jsonl")], async (t) => {
      await t.waitFor("SEEN");
      t.keys("\u001b[5~");
      await t.waitFor("! echo SHARED;");
    });
  },
  /** Prompts typed during a run: kept in Pi, taken back, changed and returned. */
  async waiting() {
    await during(usual, async (terminal) => {
      const { keys, waitFor } = terminal;
      const release = await begin(terminal);
      await queue(terminal, "steer this", 1);
      await queue(terminal, "follow one", 2);
      await queue(terminal, "follow two", 3);
      await queue(terminal, "follow three", 4);
      await waitFor(/Thinking… +[1-9]s/u);
      keys("\u001b[A");
      await waitFor("Queue paused · agent still working");
      await waitFor("› ⠿ #1 Steer  steer this");
      keys("jj");
      await waitFor("› ⠿ #3 Later  follow two");
      keys("\u001b[3~");
      await waitFor("follow two", true);
      keys("Enter");
      await waitFor("Editing #4 Later");
      keys(" and a half");
      await waitFor("follow three and a half");
      keys("Enter");
      await waitFor("2 edits");
      keys("\u001bk");
      await waitFor("3 edits");
      keys("Escape");
      await waitFor("[3 queued] ↑ review");
      release();
      await waitFor("queued]", true);
      await waitFor("? for shortcuts");
      const half = "follow three and a half";
      const said = inOrder("Begin", "steer this", half, "follow one");
      assert.ok(!said.includes("follow two"));
    });
  },
  /** What a Stop leaves goes behind the next prompt, and quitting does not lose it. */
  async stopped() {
    await during(usual, async (terminal) => {
      const { keys, waitFor } = terminal;
      const release = await begin(terminal);
      await queue(terminal, "alpha one", 1);
      await queue(terminal, "beta two", 2);
      keys("Escape");
      await waitFor("[2 queued] · wait for your next prompt · ↑ review");
      keys("\u001b[A");
      await waitFor("Queue held · waits for your next prompt");
      keys("Escape");
      await waitFor("[2 queued here] · wait for your next prompt");
      keys("/quit");
      await waitFor("/quit");
      keys("Enter");
      await waitFor("2 prompts wait here · ↑ opens · /quit discard loses them");
      release();
      requests.length = 0;
      keys("gamma three");
      await waitFor("gamma three");
      keys("Enter");
      await waitFor("queued", true);
      await waitFor("? for shortcuts");
      // The list is empty a moment before the last prompt is in a request.
      for (let n = 0; n < 100 && !lastSays("beta two"); n++) {
        await Bun.sleep(20);
      }
      inOrder("gamma three", "alpha one", "beta two");
    });
  },
  /** Rows move under the mouse, and a Stop before the run begins holds the rest. */
  async held() {
    writeFileSync(
      join(agent, "extensions/slow.js"),
      `export default (pi) => pi.on("before_agent_start", async (e) => {
  if (e.prompt.includes("gamma")) await new Promise((r) => setTimeout(r, 1500));
});`,
    );
    await during(usual, async (terminal) => {
      const { keys, waitFor, screen } = terminal;
      const release = await begin(terminal);
      await queue(terminal, "follow one", 1);
      await queue(terminal, "follow two", 2);
      keys("\u001b[A");
      await waitFor("› ⠿ #1 Later  follow one");
      const y = screen()
        .split("\n")
        .findIndex((line) => line.includes("#1 Later"));
      keys(`\u001b[<0;3;${y + 1}M`);
      await waitFor("Drag within lane");
      keys(`\u001b[<32;3;${y + 2}M`);
      await waitFor("Drop below #2");
      keys(`\u001b[<0;3;${y + 2}m`);
      await waitFor(/#2 Later +follow two[^]*#1 Later +follow one/u);
      const stop = screen()
        .split("\n")
        .findIndex((line) => line.includes("[Stop]"));
      keys(`\u001b[<0;106;${stop + 1}M`);
      await waitFor("Queue held · waits for your next prompt");
      keys("Escape");
      await waitFor("[2 queued here] · wait for your next prompt");
      release();
      await waitFor("Interrupted");
      requests.length = 0;
      keys("gamma three");
      await waitFor("gamma three");
      keys("Enter");
      await waitFor("Sending…");
      keys("Escape");
      await waitFor("Sending…", true);
      await waitFor("? for shortcuts");
      // Long enough for one that should not have gone.
      await Bun.sleep(700);
      assert.ok(!JSON.stringify(requests).includes("follow"));
      await waitFor("[2 queued here] · wait for your next prompt");
      keys("/quit discard");
      await waitFor("/quit discard");
      keys("Enter");
    });
  },
  /** From a file, the clipboard and a dropped path. Pi gets the very bytes. */
  async pictures() {
    const file = readFileSync(join(import.meta.dir, "assets/checks.png"));
    writeFileSync(join(cwd, "my chart.png"), file);
    // Stands for the clipboard of a Wayland desktop. The real one is not read.
    const bin = join(home, "bin");
    mkdirSync(bin);
    const paste = `#!/bin/sh\ncat '${join(cwd, "my chart.png")}'\n`;
    writeFileSync(join(bin, "wl-paste"), paste, { mode: 0o755 });
    const windows = process.platform === "win32";
    const more = windows
      ? {}
      : { WAYLAND_DISPLAY: "x", PATH: `${bin}:${process.env.PATH}` };
    const pictures = () =>
      JSON.stringify(requests.at(-1)).split(file.toString("base64")).length - 1;
    await during(
      usual,
      async (terminal) => {
        const { keys, waitFor, paste: drop } = terminal;
        await command(terminal, "/image my chart.png");
        await waitFor("[Image #1] Attached: my chart.png");
        await waitFor("▀▀▀");
        drop(join(cwd, windows ? "my chart.png" : String.raw`my\ chart.png`));
        await waitFor("Pasted image path (escaped):");
        await waitFor(windows ? "Ctrl+A attach" : "my%20chart.png");
        keys("\u0001");
        await waitFor("[Image #1] [Image #2]");
        if (!windows) {
          keys("\u0016");
          await waitFor("[Image #3] Attached: clipboard");
        }
        fixture.reply = "PICTURES SEEN";
        keys("Compare them");
        await waitFor("Compare them");
        keys("Enter");
        await waitFor("PICTURES SEEN");
        await waitFor("Attached:", true);
        await waitFor("? for shortcuts");
        assert.equal(pictures(), windows ? 2 : 3);
        await command(terminal, "/image nothing.png");
        await waitFor("Image not found: nothing.png");
        await command(terminal, "/image .");
        await waitFor("Choose an image file, not a directory or device.");
        await look(terminal);
        if (!windows) {
          await giveUp(terminal, join(bin, "wl-paste"));
        }
        fixture.reply = "LAST";
        keys("Go on", "Enter");
        await waitFor("LAST");
        await waitFor("? for shortcuts");
      },
      more,
    );
  },
};

if (only) {
  mkdirSync(cwd);
  mkdirSync(join(agent, "extensions"), { recursive: true });
  try {
    await configure(agent);
    await required(scenes[only])();
  } finally {
    await server.stop(true);
    await removeFolder(home);
  }
} else {
  await server.stop(true);
  await removeFolder(home);
  const names = Object.keys(scenes);
  const failed = await Promise.all(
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
  if (failed.some(Boolean)) {
    throw Error(failed.filter(Boolean).join("\n\n"));
  }
  console.log(`Native inputs: ${names.join(", ")} passed.`);
}
