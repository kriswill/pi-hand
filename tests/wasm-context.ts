// Context Studio in the new client on real Pi: looking, searching, omitting, undoing,
// a summary that the model drafts, the history, and what the model gets after each. Like
// client-browser.ts and history-pty.ts for the TypeScript client. Run by
// scripts/blood-build.ts.
import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { visibleWidth } from "@earendil-works/pi-tui";
import { isolatedEnv } from "../tui/platform.ts";
import { user } from "./context-fixture.ts";
import { program } from "../dev/client-program.ts";
import { idle, nativeTerminal, removeFolder } from "./wasm-terminal.ts";
import type { NativeTerminal } from "./wasm-terminal.ts";
import { required } from "./required.ts";

const [client, only] = process.argv.slice(2);
if (!client) {
  throw Error("usage: wasm-context.ts CLIENT [SCENE]");
}
process.env.PI_HAND_TEST_BIN = process.execPath;
const { configure, fixture, messageText, requests, server } =
  await import("./fixture.ts");
const { invocation, output, response } = await import("./retained-fixture.ts");
const home = realpathSync(mkdtempSync(join(tmpdir(), "hand-context-")));
const cwd = join(home, "project");
const agent = join(home, "agent");
const list = "Edit your context. Keep your history.";
async function during(
  file: string,
  scene: (terminal: NativeTerminal) => Promise<void>,
  options: Array<string> = [],
) {
  const terminal = await nativeTerminal(
    [...program(client ?? ""), "--no-mcp", "--provider", "localtest"].concat([
      "--model",
      "fixture",
      "--session",
      file,
      ...options,
    ]),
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
    },
    { cols: 106, rows: 46 },
  );
  try {
    await terminal.waitFor("? keys");
    await scene(terminal);
    terminal.leave();
    assert.equal(await terminal.exit(8000), 0);
  } catch (error) {
    throw Error(`${String(error)}\n${terminal.screen()}`, { cause: error });
  } finally {
    await terminal.close();
  }
}
async function click({ keys, waitFor, screen }: NativeTerminal, label: string) {
  await waitFor(label);
  const rows = screen().split("\n");
  const y = rows.findIndex((row) => row.includes(label));
  const line = required(rows[y]);
  const x = visibleWidth(line.slice(0, line.indexOf(label))) + 2;
  keys(`\u001b[<0;${x};${y + 1}M`, `\u001b[<0;${x};${y + 1}m`);
}
async function say({ keys, waitFor }: NativeTerminal, text: string) {
  fixture.reply = `END-${text}`;
  keys(text);
  await waitFor(text);
  keys("Enter");
  await waitFor(`END-${text}`);
  await waitFor("? keys");
}
/** A question whose first answer is No, then its Yes. */
async function yes({ keys, waitFor }: NativeTerminal, question: string) {
  await waitFor(question);
  keys("\t");
  keys("Enter");
}
async function open({ keys, waitFor }: NativeTerminal) {
  keys("\u001b[18~");
  await waitFor(list);
}
async function close(
  terminal: NativeTerminal,
  mark: string | RegExp = "? keys",
) {
  await click(terminal, "Esc Close");
  await terminal.waitFor(mark);
}
const sent = () => JSON.stringify(requests.at(-1)?.messages);

/** With a draft in the prompt, which has to stay. */
async function looks(terminal: NativeTerminal) {
  const { keys, waitFor } = terminal;
  fixture.bashCall = {
    description: "Print the mark",
    command: `printf ORIGINAL_MARK; seq 1 60 | tr '\\n' ' '`,
  };
  await say(terminal, "first");
  fixture.bashCall = undefined;
  await say(terminal, "second");
  // The draft stays.
  keys("a draft");
  await waitFor("a draft");
  await open(terminal);
  await waitFor("Conversation · never edited");
  await click(terminal, "b Hive");
  await waitFor("Working heat");
  await click(terminal, "b List");
  await waitFor("b Hive");
  keys("?");
  await waitFor("Inspector shortcuts");
  keys("Escape");
  await waitFor("Inspector shortcuts", true);
  keys("/ORIGINAL_MARK", "Enter");
  await waitFor("Selection hidden");
  keys("j");
  await waitFor(/Editable ~\d/u);
  await waitFor("s Summarize");
  keys("Escape");
  await waitFor("/ ORIGINAL_MARK", true);
}
/** Nothing that was meant for something else saves an edit, and a small window is enough. */
async function declines(terminal: NativeTerminal) {
  const { keys, waitFor, paste, resize } = terminal;
  for (const other of [
    () => keys("\u001b[A"),
    () => keys("\u001b[D"),
    () => paste("yes"),
  ]) {
    keys("d");
    await waitFor("Omit ‹");
    // A question takes no keys at first.
    await Bun.sleep(500);
    keys("\t");
    other();
    keys("Enter");
    await waitFor("s Summarize");
    await waitFor("Omit ‹", true);
  }
  keys("d");
  await waitFor("Omit ‹");
  resize(40, 12);
  await waitFor("   No   ");
  keys("Enter");
  resize(106, 46);
  await waitFor("s Summarize");
  // A pasted line ends with a break.
  await terminal.press("e", "Enter reviews");
  await Bun.sleep(500);
  paste("a pasted fact\n");
  await waitFor("a pasted fact");
  keys("Enter");
  await waitFor("   No   ");
  keys("Enter");
  await waitFor("s Summarize");
}
async function omits(terminal: NativeTerminal) {
  const { keys, waitFor } = terminal;
  const before = requests.length;
  keys("d");
  await yes(terminal, "Omit ‹");
  await waitFor("Working: Omitted");
  keys("u");
  await yes(terminal, "Restore ‹");
  await waitFor("s Summarize");
  keys("d");
  await yes(terminal, "Omit ‹");
  await waitFor("Working: Omitted");
  await close(terminal, idle);
  await waitFor("a draft");
  // What the edits did stays in the conversation.
  assert.match(
    terminal.screen(),
    /◆ You edited the context · ~\d+ → ~\d+ message tokens/u,
  );
  assert.equal(requests.length, before);
  // Just after the Studio, keys count for nothing yet: all of it, and away with it.
  await terminal.press("\u0001\u007f", "? keys");
  await say(terminal, "third");
  assert.doesNotMatch(sent(), /ORIGINAL_MARK/u);
}
async function summarizes(terminal: NativeTerminal) {
  const { keys, waitFor } = terminal;
  await open(terminal);
  keys("\u001b[Z");
  keys("g");
  await waitFor("r Restore");
  keys("r");
  await yes(terminal, "Restore ‹");
  await waitFor("No omitted entries");
  keys("\t", "g", "\t");
  keys("g");
  await waitFor("s Summarize");
  fixture.reply = "A short draft";
  keys("s");
  await yes(terminal, "Send this result for a summary?");
  await waitFor("Continue to confirmation");
  await waitFor("A short draft");
  keys("e");
  await waitFor("Enter reviews");
  await Bun.sleep(500);
  keys(" edited", "Enter");
  // The field has the same words, so wait for the question itself.
  await waitFor("Shorten ‹");
  await yes(terminal, "[Model summary of Bash output] A short draft edited");
  await waitFor("Command + summary");
  await close(terminal);
  await say(terminal, "fourth");
  assert.match(sent(), /A short draft edited/u);
}
const mark = (name: string) => `printf '${name} '; seq 1 1500 | tr '\\n' ' '`;
/** What the last request has in place of each output, without the footer. */
const outputs = () =>
  required(requests.at(-1))
    .messages.filter((m) => m.role === "tool")
    .map((m) => messageText(m).split("\n")[0]?.slice(0, 60));
/** One turn in which the model acts on what it has just read. */
async function judges(terminal: NativeTerminal) {
  const { waitFor } = terminal;
  fixture.repeat = Infinity;
  fixture.sequence = [
    mark("FIRST"),
    "pictx drop\nprintf NARROW",
    mark("SECOND"),
    "pictx keep The port is 8080\npictx run\nprintf PART",
  ].map((command) => ({ description: "Look", command }));
  await say(terminal, "search");
  const { sequence } = fixture;
  fixture.sequence = [];
  assert.equal(sequence?.length, 0);
  assert.deepEqual(outputs(), [
    "[Bash output omitted]",
    "NARROW",
    "[Model summary of Bash output] The port is 8080",
    "PART",
  ]);
  await waitFor("The model edited its own context");
  assert.doesNotMatch(terminal.raw(), /this output ~/u);
}
/** While a question replaces the Studio, the two emulators can differ for a moment. */
const settles = () => Bun.sleep(600);
async function takesBack(terminal: NativeTerminal) {
  const { keys, waitFor } = terminal;
  keys("/hand context undo");
  await waitFor("› /hand context undo");
  keys("Enter");
  await yes(terminal, "Undo: Restore ‹");
  await waitFor(idle);
  await say(terminal, "after undo");
  assert.match(outputs()[2] ?? "", /^SECOND 1 2/u);
  assert.match(sent() ?? "", /pi-hand: this output ~\d+ tokens; context/u);
  await open(terminal);
  keys("u");
  await settles();
  await yes(terminal, "Shorten ‹");
  await waitFor("Shorten ‹", true);
  await close(terminal, idle);
  await say(terminal, "after redo");
  assert.match(outputs()[2] ?? "", /The port is 8080/u);
  // The model itself takes back what it dropped.
  const [, id = ""] = required(
    /context saved: exclude ([0-9a-f]{8})/u.exec(terminal.raw()),
  );
  fixture.sequence = [
    { description: "Look again", command: `pictx restore ${id}` },
  ];
  await say(terminal, "after restore");
  fixture.sequence = [];
  assert.match(outputs()[0] ?? "", /^FIRST 1 2/u);
}
const scenes: Record<string, () => Promise<void>> = {
  /** The strategy in which the model judges each large output when it arrives. */
  async selective() {
    await during(
      join(home, "selective.jsonl"),
      async (terminal) => {
        await judges(terminal);
        await takesBack(terminal);
      },
      ["--hand-strategy", "selective"],
    );
  },
  async edit() {
    await during(join(home, "edit.jsonl"), async (terminal) => {
      await looks(terminal);
      await declines(terminal);
      await omits(terminal);
      await summarizes(terminal);
    });
  },
  /** The user goes back to an earlier version of a file. The model learns nothing. */
  async checkpoint() {
    if (process.platform === "win32") {
      return;
    }
    const file = join(cwd, "dirty.txt");
    writeFileSync(file, "before\n");
    await during(
      join(home, "checkpoint.jsonl"),
      async (terminal) => {
        const { keys, waitFor, screen } = terminal;
        const before = requests.length;
        const enter = async (text: string, answer: string | RegExp) => {
          keys(text);
          await waitFor(`› ${text}`);
          keys("Enter");
          await waitFor(answer);
        };
        await enter("/undo 0123456789ab", "No checkpoint. Use /checkpoint");
        await enter("/checkpoint dirty.txt", "Checkpoint saved in memory");
        await enter("/new", "Use /discard to forget the checkpoint before");
        terminal.clear();
        writeFileSync(file, "after\n");
        await enter("/diff", /\/undo [0-9a-f]{12}/u);
        assert.match(screen(), /- "before"\n.*\+ "after"/u);
        const [, code = ""] = /\/undo ([0-9a-f]{12})/u.exec(screen()) ?? [];
        await enter(`/undo ${code}`, "Displaced version:");
        assert.equal(readFileSync(file, "utf8"), "before\n");
        await enter("/new", "? keys");
        assert.equal(requests.length, before);
      },
      ["--workspace"],
    );
    await during(join(home, "plain.jsonl"), async ({ keys, waitFor }) => {
      keys("/checkpoint dirty.txt");
      await waitFor("› /checkpoint dirty.txt");
      keys("Enter");
      await waitFor("Requires --workspace and trusted pi-hand Bash.");
    });
  },
  /** The bar of an edit that no page of the Studio covers. */
  async moving() {
    await during(join(home, "moving.jsonl"), async (terminal) => {
      const { keys, waitFor, screen } = terminal;
      fixture.bashCall = {
        description: "Print a lot",
        command: "seq 1 1500 | tr '\\n' ' '",
      };
      await say(terminal, "first");
      fixture.bashCall = undefined;
      await say(terminal, "second");
      await open(terminal);
      for (let i = 0; i < 3; i++) {
        keys("j");
        await Bun.sleep(80);
      }
      keys("d");
      await yes(terminal, "Omit ‹");
      await waitFor("Working: Omitted");
      await close(terminal);
      keys("/hand context undo");
      await waitFor("› /hand context undo");
      keys("Enter");
      await yes(terminal, "Undo: Restore ‹");
      await waitFor("Loading your edited context");
      await waitFor(/context [━─]+ \d+%/u);
      if (process.env.VERBOSE) {
        console.log(screen());
      }
      assert.equal(screen().match(/You edited the context/gu)?.length, 1);
      // It ends by itself, and both edits are in the conversation.
      await waitFor(/(You edited the context[^]*){2}/u);
      await waitFor("Loading your edited context", true);
      await waitFor("? keys");
      assert.equal(screen().match(/You edited the context/gu)?.length, 2);
    });
  },
  async history() {
    const sessions = SessionManager.create(cwd, home);
    sessions.appendMessage(user);
    sessions.appendMessage(response(30));
    for (const n of [40, 60, 90]) {
      sessions.appendMessage(user);
      sessions.appendMessage(invocation(`gauge-${n}`));
      sessions.appendMessage(output(`gauge-${n}`));
      sessions.appendMessage(response(n * 10));
    }
    sessions.appendMessage(user);
    sessions.appendMessage(response(1000));
    const file = required(sessions.getSessionFile());
    await during(file, async (terminal) => {
      const { keys, waitFor } = terminal;
      const before = requests.length;
      await open(terminal);
      await waitFor("H History");
      keys("H");
      await waitFor("Input incl. cache · response #");
      await waitFor(/Retained #1\.\.\d+ of \d+/u);
      keys("\u001b[H");
      await waitFor("▲");
      for (
        let i = 0;
        i < 12 && !terminal.screen().includes("Enter Preview");
        i++
      ) {
        keys("\u001b[C");
        await Bun.sleep(80);
      }
      await waitFor("Enter Preview");
      keys("Enter");
      await waitFor("History / Working now · read only");
      keys("Escape");
      await waitFor("Input incl. cache");
      keys("Escape");
      await waitFor(list);
      await close(terminal);
      assert.equal(requests.length, before);
    });
  },
};

if (only) {
  mkdirSync(cwd);
  mkdirSync(join(agent, "extensions"), { recursive: true });
  try {
    await configure(agent);
    writeFileSync(join(agent, "trust.json"), JSON.stringify({ [cwd]: true }));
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
  console.log(`Context Studio: ${names.join(", ")} passed.`);
}
