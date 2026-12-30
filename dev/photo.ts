// A photo of any terminal program, without a window: Ghostty's library keeps the screen and
// a browser without a window draws it, with colours, fonts and pictures.
//   bun dev/photo.ts OUT.png [--size 100x40] [STEP]... -- COMMAND [ARGUMENT]...
// Steps run in order: --wait TEXT waits until the screen shows it, --keys KEYS types, with
// escapes as in JSON ("ls\r", "\u001b[A"), and --sleep MILLISECONDS waits.
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { Formatter, RenderState } from "libghostty-vt";
import type { CellStyle, RenderCell, RGB, Terminal } from "libghostty-vt";
import { backgrounds, pictures, pictureTerminal } from "./ghostty.ts";
import type { Size } from "./ghostty.ts";

// Twice the usual size, for a sharp picture.
const cell = { width: 20, height: 44 };
const paper: RGB = [14, 14, 14];
const pen: RGB = [218, 218, 218];
const css = (color: RGB) => `rgb(${color.join()})`;
const box = (x: number, y: number, width: number, height: number) =>
  `left:${x}px;top:${y}px;width:${width}px;height:${height}px`;

function look(style: CellStyle | undefined, color: string) {
  return [
    `color:${color}`,
    style?.bold ? "font-weight:700" : "",
    style?.italic ? "font-style:italic" : "",
    style?.faint ? "opacity:.5" : "",
    style?.underline && style.underline !== "none"
      ? "text-decoration:underline"
      : "",
    style?.strikethrough ? "text-decoration:line-through" : "",
  ]
    .filter(Boolean)
    .join(";");
}
function drawn(
  { x, text, wide, style }: RenderCell,
  top: number,
  ground: RGB | undefined,
  palette: ReadonlyArray<RGB>,
) {
  const { fg, inverse, invisible } = style ?? {};
  const ink = (fg && "palette" in fg ? palette[fg.palette] : fg) ?? pen;
  const [front, back] = inverse ? [ground ?? paper, ink] : [ink, ground];
  const place = box(
    x * cell.width,
    top,
    cell.width * (wide ? 2 : 1),
    cell.height,
  );
  return {
    ground: back ? `<i style="${place};background:${css(back)}"></i>` : "",
    text:
      text.trim() && !invisible
        ? `<i style="${place};${look(style, css(front))}${/^[─-╿]$/u.test(text) ? ";transform:scale(1.03)" : ""}">${Bun.escapeHTML(text)}</i>`
        : "",
  };
}
function cells(terminal: Terminal) {
  const all: Array<ReturnType<typeof drawn>> = [];
  const { palette } = terminal.colors();
  const grounds = backgrounds(terminal);
  using state = new RenderState();
  state.update(terminal);
  for (const row of state.rows()) {
    for (const one of row.cells()) {
      const ground = grounds[row.y]?.[one.x];
      all.push(drawn(one, row.y * cell.height, ground, palette));
    }
  }
  // A wide character reaches over the ground of the next cell.
  return [...all.map((one) => one.ground), ...all.map((one) => one.text)];
}
function images(terminal: Terminal) {
  return pictures(terminal).map((p) => {
    const [across, down] = [
      p.width / p.source.width,
      p.height / p.source.height,
    ];
    const whole = box(
      -p.source.x * across,
      -p.source.y * down,
      p.file.width * across,
      p.file.height * down,
    );
    return `<div style="${box(p.column * cell.width, p.row * cell.height, p.width, p.height)}"><img style="${whole}" src="data:image/png;base64,${Buffer.from(p.file.png).toString("base64")}"></div>`;
  });
}
/** The screen as a page that loads nothing. */
export function page(terminal: Terminal) {
  return `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"><style>body{margin:0;background:${css(paper)};font:33px/${cell.height}px "JetBrains Mono","JetBrainsMono Nerd Font",Menlo,"DejaVu Sans Mono",monospace}i,div,img{position:absolute;white-space:pre;font-style:normal}div{overflow:hidden}</style>${[...cells(terminal), ...images(terminal)].join("")}`;
}

function browser() {
  const found = [
    process.env.CHROME_PATH,
    "/Applications/Helium.app/Contents/MacOS/Helium",
    Bun.which("chromium"),
  ].find((path) => path && existsSync(path));
  if (!found) {
    throw Error("Set CHROME_PATH to a browser based on Chromium");
  }
  return found;
}
async function draw(html: string, size: Size, out: string) {
  const work = mkdtempSync(join(tmpdir(), "hand-photo-"));
  try {
    const file = join(work, "page.html");
    writeFileSync(file, html);
    rmSync(out, { force: true });
    const run = Bun.spawn(
      [
        browser(),
        "--headless=new",
        "--use-mock-keychain",
        `--user-data-dir=${join(work, "profile")}`,
        "--hide-scrollbars",
        `--window-size=${size.cols * cell.width},${size.rows * cell.height}`,
        `--screenshot=${out}`,
        pathToFileURL(file).href,
      ],
      { stdout: "ignore", stderr: "ignore", timeout: 30_000 },
    );
    await run.exited;
    if (!existsSync(out)) {
      throw Error("The browser wrote no picture");
    }
  } finally {
    rmSync(work, { recursive: true, force: true, maxRetries: 10 });
  }
}

export type Step = { wait: string } | { keys: string } | { sleep: number };
/** Runs the program, takes the steps and answers its last screen. */
export async function photograph(
  command: Array<string>,
  options: {
    size: Size;
    steps: Array<Step>;
    out: string;
    cwd?: string;
    env?: NodeJS.ProcessEnv;
  },
) {
  const { size, steps, out } = options;
  // It asks its terminal what that can do, and Ghostty answers.
  const terminal = pictureTerminal(size, cell, (bytes) => {
    child.terminal?.write(bytes);
  });
  let told = false;
  function show(bytes: Uint8Array) {
    terminal.vtWrite(bytes);
    // Ghostty says how large its cells are to a program that wants to know.
    if (!told && terminal.mode("in_band_resize")) {
      told = true;
      child.terminal?.write(
        `\u001b[48;${size.rows};${size.cols};${size.rows * cell.height};${size.cols * cell.width}t`,
      );
    }
  }
  const child = Bun.spawn(command, {
    cwd: options.cwd ?? process.cwd(),
    env: {
      ...(options.env ?? process.env),
      TERM: "xterm-256color",
      TERM_PROGRAM: "ghostty",
      COLORTERM: "truecolor",
    },
    terminal: { ...size, data: (_, bytes) => show(bytes) },
  });
  const text = () => {
    using formatter = new Formatter({ format: "plain", trim: true });
    return formatter.formatString(terminal);
  };
  try {
    for (const step of steps) {
      if ("keys" in step) {
        child.terminal?.write(step.keys);
      } else if ("sleep" in step) {
        await Bun.sleep(step.sleep);
      } else {
        await until(() => text().includes(step.wait), step.wait, text);
      }
    }
    // It may be in the middle of a frame.
    await Bun.sleep(300);
    await until(() => !terminal.mode("sync_output"), "a whole frame", text);
    const placed = pictures(terminal);
    await draw(page(terminal), size, out);
    return { text: text(), placed };
  } finally {
    child.kill();
    await child.exited;
    child.terminal?.close();
    terminal.close();
  }
}
async function until(ready: () => boolean, what: string, text: () => string) {
  const end = Date.now() + 15_000;
  while (!ready()) {
    if (Date.now() > end) {
      throw Error(`Waited for ${what}, but the screen is:\n${text()}`);
    }
    await Bun.sleep(30);
  }
}

const usage =
  "usage: photo.ts OUT.png [--size 100x40] [--wait TEXT | --keys KEYS | --sleep MILLISECONDS]... -- COMMAND [ARGUMENT]...";
function step(name: string, value: string): Step {
  switch (name) {
    case "--wait":
      return { wait: value };
    case "--keys":
      return { keys: String(JSON.parse(`"${value}"`)) };
    case "--sleep":
      if (/^\d{1,5}$/u.test(value)) {
        return { sleep: Number(value) };
      }
      break;
    default:
  }
  throw Error(usage);
}
export function options(args: Array<string>) {
  const split = args.indexOf("--");
  const [out, ...rest] = args.slice(0, Math.max(split, 0));
  const command = args.slice(split + 1);
  if (!out || out.startsWith("--") || !command.length || rest.length % 2) {
    throw Error(usage);
  }
  const steps: Array<Step> = [];
  let size = { cols: 100, rows: 40 };
  for (let i = 0; i < rest.length; i += 2) {
    const [name = "", value = ""] = rest.slice(i, i + 2);
    if (name === "--size" && /^[1-9]\d{0,2}x[1-9]\d{0,2}$/u.test(value)) {
      const [cols = 0, rows = 0] = value.split("x").map(Number);
      size = { cols, rows };
    } else {
      steps.push(step(name, value));
    }
  }
  return { command, size, steps, out: resolve(out) };
}
if (import.meta.main) {
  const { command, ...rest } = options(process.argv.slice(2));
  const { placed } = await photograph(command, rest);
  process.stdout.write(`${rest.out}\n`);
  for (const p of placed) {
    process.stdout.write(
      `picture ${p.id}: column ${p.column}, row ${p.row}, ${p.width}×${p.height} pixels\n`,
    );
  }
}
