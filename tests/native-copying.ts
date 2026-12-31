// Copies formulas and pictures, on real Pi. A stand-in takes the place of the clipboard of a
// Wayland desktop: the real one is never touched. Run by scripts/blood-build.ts.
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
import { program } from "../dev/client-program.ts";
import { isolatedEnv } from "../tui/platform.ts";
import { nativeTerminal, removeFolder } from "./native-terminal.ts";
import type { NativeTerminal } from "./native-terminal.ts";

const [client] = process.argv.slice(2);
if (!client) {
  throw Error("usage: native-copying.ts CLIENT");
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
  await waitFor("? for shortcuts");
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
/** The clipboard is on another computer: the terminal gets the text. */
async function away(terminal: NativeTerminal) {
  await ask(terminal);
  await formula(terminal, "SVG");
  await terminal.waitFor("Sent SVG to the terminal’s clipboard");
  const [, text = ""] = /\]52;c;([\w+/=]+)/u.exec(terminal.raw()) ?? [];
  assert.match(Buffer.from(text, "base64").toString(), /^<svg [^]*<\/svg>/u);
}

try {
  mkdirSync(cwd);
  mkdirSync(agent);
  mkdirSync(bin);
  await configure(agent);
  // Only Blood's emulator knows pictures, and on Windows the console keeps them.
  const pictures =
    process.env.SCREEN_WASM !== undefined && process.platform !== "win32";
  // The native client on a Mac would use the real clipboard.
  const safe = client.startsWith("wasm") || process.platform === "linux";
  if (pictures) {
    await during({ SSH_TTY: "/dev/pts/0" }, away);
  }
  if (pictures && safe) {
    const copy = `#!/bin/sh\ncat > '${took}.next' && mv '${took}.next' '${took}'\n`;
    writeFileSync(join(bin, "wl-copy"), copy, { mode: 0o755 });
    const words = `#!/bin/sh\ncase "$*" in\n  --list-types) echo 'text/plain;charset=utf-8';;\n  *text) printf 'two\\nlines';;\n  *) exit 1;;\nesac\n`;
    writeFileSync(join(bin, "wl-paste"), words, { mode: 0o755 });
    await during(
      { WAYLAND_DISPLAY: "x", PATH: `${bin}:${process.env.PATH}` },
      here,
    );
    assert.ok(existsSync(took));
  }
  console.log(
    `Copying: ${pictures ? (safe ? "SVG, PNG and a picture" : "SVG") : "nothing here"} passed.`,
  );
} finally {
  await server.stop(true);
  await removeFolder(home);
}
