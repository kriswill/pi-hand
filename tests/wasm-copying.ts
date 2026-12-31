// Copies formulas and pictures, on real Pi. A stand-in takes the place of the clipboard of a
// Wayland desktop: the real one is never touched. Run by scripts/blood-build.ts.
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { program } from "../dev/client-program.ts";
import { isolatedEnv } from "../tui/platform.ts";
import { nativeTerminal, removeFolder } from "./wasm-terminal.ts";
import type { NativeTerminal } from "./wasm-terminal.ts";

const [client] = process.argv.slice(2);
if (!client) {
  throw Error("usage: wasm-copying.ts CLIENT");
}
process.env.PI_HAND_TEST_BIN = process.execPath;
const { configure, fixture, server } = await import("./fixture.ts");
const home = realpathSync(mkdtempSync(join(tmpdir(), "hand-copying-")));
const [cwd, agent, bin] = [
  join(home, "project"),
  join(home, "agent"),
  join(home, "bin"),
];
const took = join(home, "took");
const chart = readFileSync(join(import.meta.dir, "assets/checks.png"));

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
      TERM_PROGRAM: "ghostty",
      PI_HAND_PI: process.execPath,
      PI_HAND_PI_ENTRY: join(
        import.meta.dir,
        "../node_modules/@earendil-works/pi-coding-agent/dist/bun/cli.js",
      ),
      PI_HAND_EXTENSION: join(import.meta.dir, "../src/standalone.ts"),
      ...more,
    },
    { cols: 100, rows: 40 },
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
async function click({ keys, screen, waitFor }: NativeTerminal, what: string) {
  await waitFor(what);
  const rows = screen().split("\n");
  const row = rows.findLastIndex((line) => line.includes(what));
  const column = (rows[row] ?? "").indexOf(what);
  keys(
    `\u001b[<0;${column + 1};${row + 1}M\u001b[<0;${column + 1};${row + 1}m`,
  );
}
async function formula(terminal: NativeTerminal, form: string) {
  await click(terminal, "copy ⧉");
  await terminal.waitFor("Copy formula as");
  await click(terminal, form);
}
const size = (png: Buffer) => [png.readUInt32BE(16), png.readUInt32BE(20)];
async function ask({ keys, waitFor }: NativeTerminal) {
  fixture.reply = String.raw`$$\frac{a}{b}$$`;
  keys("Explain", "Enter");
  await waitFor("Worked for");
  await waitFor("? keys");
}

/** On this computer: PNG files. */
async function here(terminal: NativeTerminal) {
  const { keys, waitFor } = terminal;
  writeFileSync(join(cwd, "chart.png"), chart);
  keys("/image chart.png", "Enter");
  await waitFor("Attached: chart.png");
  await ask(terminal);
  const files: Array<Buffer> = [];
  for (const form of ["PNG light", "PNG dark"]) {
    await formula(terminal, form);
    await waitFor("✓ Copied");
    files.push(readFileSync(took));
    await waitFor("✓ Copied", true);
  }
  const [light, dark] = files;
  assert.ok(light && dark && !light.equals(dark));
  assert.deepEqual(size(light), size(dark));
  assert.ok((size(light)[1] ?? 0) > 150, "it is large");
  // The picture as it came.
  await click(terminal, "image ⧉");
  await waitFor("✓ Copied");
  assert.ok(readFileSync(took).equals(chart));
  // Ctrl+V takes text too, and sends nothing.
  keys("Say ", "\u0016");
  await waitFor(/› Say two\n +lines/u);
  terminal.clear();
  await waitFor("Ask anything");
}
/** The user comes back to the window with an image on the clipboard: said once. */
async function back({ keys, waitFor }: NativeTerminal) {
  keys("\u001b[O", "\u001b[I");
  await waitFor("Image on clipboard · ctrl+v attaches it");
  await waitFor("Image on clipboard", true);
}
/** What the terminal got last. */
function copied({ raw }: NativeTerminal) {
  const all = Array.from(raw().matchAll(/\]52;c;([\w+/=]+)/gu));
  return Buffer.from(all.at(-1)?.[1] ?? "", "base64").toString();
}
/** The clipboard is on another computer: the terminal gets the text. */
async function away(terminal: NativeTerminal) {
  await ask(terminal);
  await formula(terminal, "SVG");
  await terminal.waitFor(
    /Sent SVG \([\d,]+ chars\) to the terminal’s clipboard/u,
  );
  assert.match(copied(terminal), /^<svg [^]*<\/svg>/u);
  // The reply, with its formula as GitHub reads it.
  await click(terminal, "md ⧉");
  await terminal.waitFor(
    /Sent markdown \(\d+ chars\) to the terminal’s clipboard/u,
  );
  const math = String.raw`\frac{a}{b}`;
  assert.equal(copied(terminal), `\`\`\`math\n${math}\n\`\`\``);
  await edit(terminal);
}

/** Selects in the prompt, with the keys and the mouse, then cuts, copies, undoes and redoes.
 * Only over SSH: elsewhere, text goes to the real clipboard of a Mac. */
async function edit(terminal: NativeTerminal) {
  const { keys, screen, waitFor } = terminal;
  const prompt = /›.*/gu;
  const wordBack = "\u001b[1;6D";
  const at = (kind: string, column: number, end = "M") => {
    const row = screen()
      .split("\n")
      .findLastIndex((line) => line.startsWith("› "));
    return `\u001b[<${kind};${column + 1};${row + 1}${end}`;
  };
  keys("one two");
  await waitFor("› one two");
  keys(wordBack);
  await waitFor("ctrl+c copies");
  keys("\u0018");
  await waitFor("Sent 3 chars to the terminal’s clipboard");
  assert.equal(copied(terminal), "two");
  assert.equal(screen().match(prompt)?.at(-1)?.trimEnd(), "› one");
  keys("\u001a");
  await waitFor("› one two");
  keys("\u0019");
  await waitFor("› one two", true);
  keys("\u001a");
  await waitFor("› one two");
  await waitFor("Sent 3 chars", true);
  // From the second letter to the fifth.
  keys(at("0", 3), at("32", 6), at("0", 6, "m"));
  await waitFor("ctrl+c copies");
  // Such a terminal reports the Ctrl key by itself first.
  keys("\u001b[57442;5u\u001b[99;5u");
  await waitFor("Sent 4 chars to the terminal’s clipboard");
  assert.equal(copied(terminal), "ne t");
  await waitFor("› one two");
  keys("\u001b[1;2H", "2");
  await waitFor("› 2wo");
  // Ctrl+A selects everything.
  keys("\u0001", "z");
  await waitFor(/› z\s*\n/u);
  terminal.clear();
  await waitFor("Ask anything");
}

/** herdr knows four computers. One cannot take a picture, one never answers, and one is gone.
 * The laptop runs our scripts: a Linux desktop of stand-ins, with herdr's app open. */
function herdr() {
  const machines = ["server", "slow", "laptop", "gone"].map((name) => ({
    name,
    state: name === "gone" ? "lost" : "connected",
  }));
  const desk = join(home, "laptop");
  const programs = {
    [join(bin, "hc")]: [
      'case "$*" in',
      `  "machine ls") echo '${JSON.stringify({ machines })}'; exit;;`,
      '  *" --on server "*) echo no; exit;;',
      '  *" --on laptop "*) ;;',
      "  *) sleep 5; echo open; exit;;",
      "esac",
      'while [ "$1" != -- ]; do shift; done; shift',
      `export WAYLAND_DISPLAY=x XDG_RUNTIME_DIR='${desk}' PATH='${desk}':/usr/bin:/bin`,
      // The line breaks in the middle of a picture.
      'if [ -e "$XDG_RUNTIME_DIR/cut" ] && [ "$5" ]; then head -c 99 | "$@"; else exec "$@"; fi',
    ],
    [join(desk, "uname")]: ["echo Linux"],
    [join(desk, "ps")]: ["echo herdr-app"],
    [join(desk, "systemctl")]: [`kill -0 "$(cat '${desk}/unit')" 2> /dev/null`],
    [join(desk, "systemd-run")]: [
      'while [ "$1" != sh ]; do shift; done',
      '"$@" > /dev/null 2>&1 &',
      `echo $! > '${desk}/unit'`,
    ],
    [join(desk, "wl-copy")]: [
      `[ -e '${desk}/broken' ] && exit 1`,
      `cat > '${took}.next' && mv '${took}.next' '${took}'`,
      // It stays as long as it offers the picture.
      "sleep 1",
    ],
  };
  mkdirSync(desk);
  for (const [file, lines] of Object.entries(programs)) {
    writeFileSync(file, ["#!/bin/sh", ...lines, ""].join("\n"), {
      mode: 0o755,
    });
  }
}
/** None of ours stays on the laptop. */
const leftThere = () =>
  readdirSync(join(home, "laptop")).filter((x) => x.startsWith("pi-hand-"));
/** To the computer that the user picks, of those that can take it. */
async function there(terminal: NativeTerminal) {
  const { press, screen, waitFor } = terminal;
  await ask(terminal);
  await formula(terminal, "PNG dark");
  await waitFor("Copy the picture to the clipboard of");
  assert.match(screen(), /❯ laptop +Herdr is open\n.*slow +did not answer/u);
  assert.doesNotMatch(screen(), /server|gone|this computer/u);
  // At first, an Enter would have been meant for the prompt.
  await press("Enter", "Copy the picture to the clipboard of", true);
  await waitFor("✓ Copied PNG dark to laptop");
  assert.ok((size(readFileSync(took))[1] ?? 0) > 150);
  await waitFor("✓ Copied", true);
  // What could not be offered, or came only in part, is not said to be there.
  for (const trouble of ["broken", "cut"]) {
    rmSync(took, { force: true });
    writeFileSync(join(home, "laptop", trouble), "");
    await formula(terminal, "PNG dark");
    await waitFor("Copy the picture to the clipboard of");
    await press("Enter", "Copy the picture to the clipboard of", true);
    await waitFor("Copy failed · no clipboard for pictures on laptop");
    assert.ok(!existsSync(took), trouble);
    rmSync(join(home, "laptop", trouble));
    await waitFor("Copy failed", true);
  }
  await Bun.sleep(1000);
  assert.deepEqual(leftThere(), []);
  writeFileSync(took, "");
}

try {
  mkdirSync(cwd);
  mkdirSync(agent);
  mkdirSync(bin);
  await configure(agent);
  // Only Blood's emulator knows pictures, and on Windows the console keeps them.
  const pictures =
    process.env.SCREEN_WASM !== undefined && process.platform !== "win32";
  if (pictures) {
    await during({ SSH_TTY: "/dev/pts/0" }, away);
    herdr();
    await during(
      {
        SSH_TTY: "/dev/pts/0",
        HC_TERMINAL_ID: "t1",
        PATH: `${bin}:${process.env.PATH}`,
      },
      there,
    );
    rmSync(took, { force: true });
  }
  if (pictures) {
    const copy = `#!/bin/sh\ncat > '${took}.next' && mv '${took}.next' '${took}'\n`;
    writeFileSync(join(bin, "wl-copy"), copy, { mode: 0o755 });
    const words = `#!/bin/sh\ncase "$*" in\n  --list-types) echo 'text/plain;charset=utf-8';;\n  *text) printf 'two\\nlines';;\n  *) exit 1;;\nesac\n`;
    writeFileSync(join(bin, "wl-paste"), words, { mode: 0o755 });
    await during(
      { WAYLAND_DISPLAY: "x", PATH: `${bin}:${process.env.PATH}` },
      here,
    );
    assert.ok(existsSync(took));
    writeFileSync(join(bin, "wl-paste"), "#!/bin/sh\necho image/png\n");
    await during(
      { WAYLAND_DISPLAY: "x", PATH: `${bin}:${process.env.PATH}` },
      back,
    );
  }
  console.log(
    `Copying: ${pictures ? "SVG, PNG, a picture and herdr" : "nothing here"} passed.`,
  );
} finally {
  await server.stop(true);
  await removeFolder(home);
}
