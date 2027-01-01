// Ctrl+Z in a real shell with job control, and `fg`: the shell gets its terminal back, and
// the draft is still there afterwards. With a scripted Pi. Run by scripts/blood-build.ts.
import assert from "node:assert/strict";
import {
  mkdtempSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { program } from "../dev/client-program.ts";
import { isolatedEnv, quotePosix } from "../tui/platform.ts";
import { nativeTerminal, removeFolder } from "./wasm-terminal.ts";

const [client] = process.argv.slice(2);
if (!client) {
  throw Error("usage: wasm-stop.ts CLIENT");
}
const command = program(client).map(quotePosix).join(" ");

/** Pi's process, from its own log. */
const piIn = (log: string) =>
  Number(/^pid (\d+)$/mu.exec(readFileSync(log, "utf8"))?.[1]);
/** The Kitty keyboard, without which Shift+Enter would send a prompt. */
const keyboard = "\u001b[>31u";
type Shown = Awaited<ReturnType<typeof nativeTerminal>>;
/** Answers as a terminal that has it, and waits until the client switches it on. */
async function switchedOn({ keys, raw }: Shown, from: number) {
  keys("\u001b[?0u");
  for (let i = 0; i < 100 && !raw().includes(keyboard, from); i += 1) {
    await Bun.sleep(50);
  }
  assert(raw().includes(keyboard, from), "the keyboard's mode stays off");
}
function open(start: Array<string>, home: string, mode: string) {
  return nativeTerminal(start, home, {
    ...isolatedEnv(home, home),
    LANG: "C.UTF-8",
    PS1: "SHELL> ",
    SSH_TTY: "/dev/pts/0",
    PI_HAND_PI: process.execPath,
    PI_HAND_PI_ENTRY: join(import.meta.dir, "fake-pi.ts"),
    PI_HAND_EXTENSION: "unused",
    FAKE_PI: mode,
    FAKE_LOG: join(home, "log"),
  });
}
/** To the shell with this key, and back. */
async function visit(terminal: Shown, key: string, meanwhile: () => void) {
  const { keys, waitFor, raw } = terminal;
  const from = raw().length;
  keys(key);
  await waitFor("SHELL>");
  for (const mode of ["?1049l", "?2004l", "<u"]) {
    const at = raw().indexOf(`\u001b[${mode}`, from);
    assert.notEqual(at, -1, `mode ${mode} stays on`);
  }
  // The shell reads whole lines again.
  keys(
    String.raw`stty -a | tr ' ' '\n' | grep -x -e icanon -e -icanon`,
    "Enter",
  );
  await waitFor(/^icanon$/mu);
  meanwhile();
  const back = raw().length;
  keys("fg", "Enter");
  await waitFor("READY");
  await switchedOn(terminal, back);
}
/** `key` is how the terminal sends Ctrl+Z. */
async function stopped(key: string) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "hand-stop-")));
  const shell = ["/bin/bash", "--norc", "--noprofile", "-i"];
  const terminal = await open(shell, home, "refuse");
  const { keys, waitFor, screen, resize } = terminal;
  try {
    await waitFor("SHELL>");
    keys(command, "Enter");
    await waitFor("READY");
    await waitFor("? keys");
    await switchedOn(terminal, 0);
    // Refused, it comes back, and with nothing typed there is nothing to undo.
    const draft = /─\s*› a draft/u;
    keys("a draft", "Enter");
    await waitFor(draft);
    await visit(terminal, key, () => {});
    await waitFor(draft);
    // Only the shell hears of it. In the old size the prompt would be below the window.
    await visit(terminal, key, () => resize(60, 14));
    await waitFor(draft);
    keys("!");
    await waitFor("a draft!");
    // Now it undoes.
    keys(key);
    await waitFor("a draft!", true);
    await waitFor(draft);
    keys("C-c");
    await waitFor("Ask anything");
    keys("C-c");
    await waitFor("SHELL>");
    keys("echo ended $?", "Enter");
    await waitFor("ended 0");
    const pi = piIn(join(home, "log"));
    assert.throws(() => process.kill(pi, 0), "Pi still runs");
  } catch (error) {
    throw Error(`${String(error)}\n${screen()}`, { cause: error });
  } finally {
    // An interactive shell ignores a polite end.
    process.kill(terminal.pid, "SIGKILL");
    await terminal.close();
    await removeFolder(home);
  }
}
/** The terminal is far away: it still reports the mouse after it was told to stop. */
async function lateMouse({ keys, raw, waitFor }: Shown, key: string) {
  const from = raw().length;
  keys(key);
  // It has switched the mouse off, and asks what stands behind the last reports.
  const asks = "\u001b[?1003l\u001b[?2004l\u001b[?1004l\u001b[c";
  for (let i = 0; i < 2000 && !raw().includes(asks, from); i += 1) {
    await Bun.sleep(1);
  }
  const reports = Array.from(
    { length: 6 },
    (_, i) => `\u001b[<35;${13 + i};8M`,
  );
  keys(...reports, "\u001b[?62;22c");
  await waitFor("SHELL>");
  await Bun.sleep(200);
  assert.doesNotMatch(raw().slice(from), /\[<35;|62;22c/u, "the shell got it");
}
async function moving() {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "hand-stop-")));
  const shell = ["/bin/bash", "--norc", "--noprofile", "-i"];
  const terminal = await open(shell, home, "refuse");
  const { keys, waitFor } = terminal;
  try {
    await waitFor("SHELL>");
    keys(command, "Enter");
    await waitFor("? keys");
    await lateMouse(terminal, "\u001a");
    keys("fg", "Enter");
    await waitFor("? keys");
    await lateMouse(terminal, "C-c");
    keys("echo ended $?", "Enter");
    await waitFor("ended 0");
  } finally {
    process.kill(terminal.pid, "SIGKILL");
    await terminal.close();
    await removeFolder(home);
  }
}
/** `kill %1` ends a stopped client, and its Pi, and leaves the shell's screen alone. */
async function killed() {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "hand-stop-")));
  const shell = ["/bin/bash", "--norc", "--noprofile", "-i"];
  const terminal = await open(shell, home, "refuse");
  const { keys, waitFor, raw } = terminal;
  try {
    await waitFor("SHELL>");
    keys(command, "Enter");
    await waitFor("? keys");
    keys("\u001a");
    await waitFor("Stopped");
    const from = raw().length;
    // However long that takes. The shell only knows of the stop until it has ended.
    keys("p=$(jobs -p); kill %1", "Enter");
    keys("while kill -0 $p; do sleep .1; done 2> /dev/null", "Enter");
    keys("jobs; echo 'jobs' ended", "Enter");
    await waitFor(/^jobs ended$/mu);
    const said = raw().slice(from);
    assert.doesNotMatch(said, /\?1049/u, "the shell's screen changed");
    const listed = said.slice(said.lastIndexOf("echo 'jobs'"));
    assert.doesNotMatch(listed, /Stopped/u, "it is still there");
    const pi = piIn(join(home, "log"));
    assert.throws(() => process.kill(pi, 0), "Pi still runs");
  } finally {
    process.kill(terminal.pid, "SIGKILL");
    await terminal.close();
    await removeFolder(home);
  }
}
/** The client ends while the terminal is on its way back to the shell, and another one opens
 * in the same process, as after a conflict. That one also gives the terminal back. */
async function replaced() {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "hand-stop-")));
  const file = join(home, "twice.ts");
  const from = JSON.stringify(join(import.meta.dir, "../tui/wasm-terminal.ts"));
  writeFileSync(
    file,
    `import { openTerminal } from ${from};
const hear = { tell() {}, gone() {} };
const first = openTerminal(hear);
first.stop();
await first.close(false);
await new Promise((done) => setTimeout(done, 700));
openTerminal(hear);
process.exit(process.stdin.isRaw ? 0 : 1);
`,
  );
  const [bin = "", ...more] = program(client ?? "");
  const flags = more.slice(
    0,
    more.findIndex((x) => x.endsWith(".ts")),
  );
  const terminal = await open([bin, ...flags, file], home, "refuse");
  try {
    assert.equal(await terminal.exit(8000), 0);
    const all = terminal.raw();
    const times = (mode: string) => all.split(`\u001b[?1049${mode}`).length - 1;
    assert.equal(times("h"), 2);
    assert.ok(
      all.lastIndexOf("\u001b[?1049l") > all.lastIndexOf("\u001b[?1049h"),
    );
  } finally {
    await terminal.close();
    await removeFolder(home);
  }
}
/** Stopped from outside, it still switches off all that it has switched on. */
async function paused() {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "hand-stop-")));
  const terminal = await open(program(client ?? ""), home, "refuse");
  try {
    await terminal.waitFor("? keys");
    await switchedOn(terminal, 0);
    const from = terminal.raw().length;
    process.kill(terminal.pid, "SIGCONT");
    // It asks the terminal again.
    for (
      let i = 0;
      i < 100 && !terminal.raw().includes("\u001b[?1049h", from);
      i += 1
    ) {
      await Bun.sleep(20);
    }
    await switchedOn(terminal, from);
    terminal.leave();
    assert.equal(await terminal.exit(8000), 0);
    const all = terminal.raw();
    assert.equal(all.split(keyboard).length, all.split("\u001b[<u").length);
  } finally {
    await terminal.close();
    await removeFolder(home);
  }
}
/** Waits for a whole frame with this. In half of one the emulators can disagree, and here
 * the next is always on its way. */
async function drawn({ screen }: Shown, mark: string) {
  let last: unknown;
  for (let i = 0; i < 1000; i += 1) {
    try {
      last = screen();
      if (String(last).includes(mark)) {
        return;
      }
    } catch (error) {
      last = error;
    }
    await Bun.sleep(10);
  }
  throw Error(`Expected ${mark}:\n${String(last)}`);
}
/** Pi goes on talking, and there is no shell, so the client goes on too. */
async function talking() {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "hand-stop-")));
  const terminal = await open(program(client ?? ""), home, "chatter");
  const { keys, waitFor, raw } = terminal;
  try {
    await waitFor("line 20");
    const from = raw().length;
    keys("\u001a");
    let back = -1;
    for (let i = 0; i < 100 && back < 0; i += 1) {
      await Bun.sleep(50);
      back = raw().indexOf("\u001b[?1049h", from);
    }
    const left = raw().indexOf("\u001b[?1049l", from);
    assert(left > 0 && back > left, "it did not give the terminal back");
    const between = raw().slice(left, back);
    assert(!between.includes("line"), "it drew on the shell's screen");
    const said = Array.from(raw().matchAll(/line (\d+)/gu), ([, n]) =>
      Number(n),
    );
    await drawn(terminal, `line ${Math.max(...said) + 60}`);
  } finally {
    await terminal.close();
    await removeFolder(home);
  }
}
if (process.platform === "win32") {
  console.log("Windows stops no programs.");
} else {
  // As a byte, and by the Kitty keyboard protocol.
  await Promise.all([
    stopped("\u001a"),
    stopped("\u001b[122;5u"),
    talking(),
    // Blood's own host, which the native program runs in, cannot do these.
    ...(client.startsWith("wasm")
      ? [moving(), killed(), paused(), replaced()]
      : []),
  ]);
  console.log("Ctrl+Z: back to the shell and on again passed.");
}
