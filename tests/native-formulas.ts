// Formulas as pictures in the native client, on real Pi: they never cover text, whatever
// the user does. Run by scripts/blood-build.ts, whose emulator knows of pictures.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { program } from "../dev/client-program.ts";
import { isolatedEnv } from "../tui/platform.ts";
import { pick, random } from "./native-random.ts";
import { nativeTerminal, removeFolder } from "./native-terminal.ts";
import type { NativeTerminal } from "./native-terminal.ts";

const [client] = process.argv.slice(2);
if (!client || !process.env.SCREEN_WASM) {
  throw Error("usage: SCREEN_WASM=screen.wasm native-formulas.ts CLIENT");
}
process.env.PI_HAND_TEST_BIN = process.execPath;
const { configure, fixture, server } = await import("./fixture.ts");
const home = realpathSync(mkdtempSync(join(tmpdir(), "hand-formulas-")));
const cwd = join(home, "project");
const agent = join(home, "agent");
mkdirSync(cwd);
mkdirSync(agent);
await configure(agent);
writeFileSync(join(agent, "trust.json"), JSON.stringify({ [cwd]: true }));

const raw = String.raw;
const known = [
  raw`x = \frac{-b \pm \sqrt{b^2 - 4ac}}{2a}`,
  raw`\int_0^\infty e^{-x^2}\,dx = \frac{\sqrt{\pi}}{2}`,
  raw`R = \begin{pmatrix} \cos\theta & -\sin\theta \\ \sin\theta & \cos\theta \end{pmatrix}`,
  "a^2 + b^2 = c^2",
  raw`P(A \mid B) = \frac{P(B \mid A)\,P(A)}{\sum_i P(B \mid A_i)\,P(A_i)} + \sum_{k=1}^{n} a_k b_k`,
];
const formula = () => `$$${pick(known)}$$`;
const part = () =>
  [
    formula(),
    `Text before it.\n\n${formula()}\n\nText after it.`,
    `- one\n- two\n\n  ${formula()}\n\n- three`,
    `> ${formula()}`,
    `1. ${formula()}`,
    "```sh\necho $$x$$\n```",
    raw`$$\unknown{x}$$`,
  ][random(7)] ?? "";
// All clients get the same.
fixture.reply = [
  ...Array.from({ length: 14 }, part),
  raw`$$\frac{abc}{d}$$`,
].join("\n\n");

/** What a client with that environment does. */
async function during(
  more: NodeJS.ProcessEnv,
  scene: (terminal: NativeTerminal) => Promise<void>,
) {
  const terminal = await nativeTerminal(
    [
      ...program(client ?? ""),
      "--no-mcp",
      "--provider",
      "localtest",
      "--model",
      "fixture",
    ],
    cwd,
    {
      ...isolatedEnv(home, agent),
      LANG: "C.UTF-8",
      // Then nothing is copied to the clipboard of this computer.
      SSH_TTY: "/dev/pts/0",
      PI_HAND_PI: process.execPath,
      PI_HAND_PI_ENTRY: join(
        import.meta.dir,
        "../node_modules/@earendil-works/pi-coding-agent/dist/bun/cli.js",
      ),
      PI_HAND_EXTENSION: join(import.meta.dir, "../src/standalone.ts"),
      ...more,
    },
    { cols: 100, rows: 30 },
  );
  try {
    await terminal.waitFor("? for shortcuts");
    await scene(terminal);
    terminal.keys("\u001b[F");
    terminal.leave();
    assert.equal(await terminal.exit(8000), 0);
    assert.deepEqual(terminal.images(), { known: [], placed: [] });
  } catch (error) {
    throw Error(`${String(error)}\n${terminal.screen()}`, { cause: error });
  } finally {
    await terminal.close();
  }
}
async function ask(terminal: NativeTerminal) {
  terminal.keys("Explain", "Enter");
  await terminal.waitFor("Worked for");
  await terminal.waitFor("? for shortcuts");
}
/** Until the client has said nothing for a while. It must not go on by itself. */
async function rest(terminal: NativeTerminal) {
  const end = Date.now() + 10_000;
  for (let last = -1; last !== terminal.raw().length;) {
    assert.ok(Date.now() < end, "The client never comes to rest");
    last = terminal.raw().length;
    await Bun.sleep(120);
  }
}
/** The number of pictures on the screen. */
function check(terminal: NativeTerminal) {
  const rows = terminal.screen().split("\n");
  const { placed, known: files } = terminal.images();
  for (const p of placed) {
    const file = files.find(({ id }) => id === p.id);
    assert.ok(file && p.y + p.height <= file.height, "part of its file");
    for (let row = p.row; row < p.row + p.rows; row++) {
      const under = (rows[row] ?? "").slice(p.column, p.column + p.columns);
      assert.equal(under.trim(), "", `Row ${row} is under a picture`);
    }
  }
  return placed.length;
}
const wheel = (down: boolean) => `\u001b[<${down ? 65 : 64};10;5M`;
/** Something that the user does, chosen now. */
function action() {
  const [cols, rows] = [30 + random(90), 12 + random(30)];
  const keys = [
    wheel(false).repeat(1 + random(6)),
    wheel(false).repeat(1 + random(6)),
    wheel(true).repeat(1 + random(6)),
    "\u001b[5~",
    "\u000f",
  ][random(6)];
  return (terminal: NativeTerminal) => {
    if (keys) {
      terminal.keys(keys);
    } else {
      terminal.resize(cols, rows);
    }
  };
}
async function play(
  terminal: NativeTerminal,
  actions: Array<ReturnType<typeof action>>,
) {
  await ask(terminal);
  // On a busy computer what draws them can take its time to start.
  for (let n = 0; n < 100 && !terminal.images().placed.length; n++) {
    await Bun.sleep(50);
  }
  await rest(terminal);
  let seen = check(terminal);
  assert.ok(seen > 0, "No formula was shown as a picture");
  for (const act of actions) {
    act(terminal);
    await rest(terminal);
    seen += check(terminal);
  }
  assert.ok(seen > actions.length / 2, `Only ${seen} pictures were seen`);
  terminal.resize(100, 30);
}

try {
  const kitty = { TERM_PROGRAM: "ghostty" };
  const text = async (terminal: NativeTerminal) => {
    await ask(terminal);
    await rest(terminal);
    assert.match(terminal.screen(), /abc\n.*───/u);
    assert.equal(check(terminal), 0);
  };
  await Promise.all([
    ...[0, 1, 2, 3].map(() => {
      const actions = Array.from({ length: 25 }, action);
      return during(kitty, (terminal) => play(terminal, actions));
    }),
    during({ ...kitty, PI_HAND_MATHS: "text" }, text),
    during({ TERM_PROGRAM: "Apple_Terminal" }, text),
  ]);
  console.log("Formula pictures: 100 steps passed.");
} finally {
  await server.stop(true);
  await removeFolder(home);
}
