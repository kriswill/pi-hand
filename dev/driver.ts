import { guestHeight } from "./geometry.ts";
import { annotation } from "./bubble.ts";
import { Live, initialSize } from "./live.ts";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname, delimiter } from "node:path";
import { terminalDriver } from "../tests/terminal-driver.ts";
import { objectJSON, present } from "../src/values.ts";
import { screenshot } from "./screenshot.ts";
import { visibleWidth } from "@earendil-works/pi-tui";

const root = dirname(import.meta.dir);
const keys = new Map(
  Object.entries({
    Enter: "\r",
    Escape: "\u001b",
    Tab: "\t",
    BackTab: "\u001b[Z",
    Space: " ",
    Backspace: "\u007f",
    Up: "\u001b[A",
    Down: "\u001b[B",
    Right: "\u001b[C",
    Left: "\u001b[D",
    Home: "\u001b[H",
    End: "\u001b[F",
    PageUp: "\u001b[5~",
    PageDown: "\u001b[6~",
    Clear: "\u0003",
    Expand: "\u000f",
  }),
);
function integer(v: unknown, min: number, max: number) {
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) {
    throw Error(`Expected integer ${min}–${max}`);
  }
  return v;
}
function literal(v: unknown) {
  if (typeof v !== "string" || !v || v.length > 2048 || /\p{Cc}/u.test(v)) {
    throw Error("Expected 1–2048 printable characters");
  }
  return v;
}
function size(arg: unknown) {
  if (!Array.isArray(arg) || arg.length !== 2) {
    throw Error("Expected [columns,rows]");
  }
  const width = integer(arg[0], 34, 200);
  return [width, integer(arg[1], 14, guestHeight(width))] as const;
}
type Terminal = ReturnType<typeof terminalDriver>;
function point(t: Terminal, arg: unknown) {
  const { cols, rows } = t.view.vt.snapshot();
  if (Array.isArray(arg) && arg.length === 2) {
    return [integer(arg[0], 1, cols), integer(arg[1], 1, rows)] as const;
  }
  const label = literal(arg),
    lines = t.screen().split("\n");
  const y = lines.findIndex((line) => line.includes(label));
  if (y < 0) {
    throw Error("Label not visible");
  }
  const line = present(lines[y]);
  return [
    1 +
      visibleWidth(line.slice(0, line.indexOf(label))) +
      Math.floor(visibleWidth(label) / 2),
    y + 1,
  ] as const;
}
function mouse(t: Terminal, action: string, arg: unknown) {
  const [x, y] = point(t, arg);
  const button = action === "click" ? 0 : action === "up" ? 64 : 65;
  t.write(
    `\u001b[<${button};${x};${y}M` +
      (button === 0 ? `\u001b[<0;${x};${y}m` : ""),
  );
}
async function step(t: Terminal, action: string, arg: unknown) {
  switch (action) {
    case "type":
    case "submit":
      t.write(literal(arg));
      if (action === "submit") {
        t.keys("Enter");
      }
      break;
    case "key":
      t.write(present(keys.get(literal(arg))));
      break;
    case "wait":
      await t.waitFor(literal(arg));
      break;
    case "resize":
      t.resize(...size(arg));
      break;
    case "click":
    case "up":
    case "down":
      mouse(t, action, arg);
      break;
    case "observe":
    case "screenshot":
      break;
    default:
      throw Error("Unknown drive action");
  }
}
async function launch(arg: unknown) {
  const [cols, rows] = size(arg === true ? [108, 44] : arg);
  const home = await mkdtemp(join(tmpdir(), "hand-drive-"));
  const cwd = join(home, "project");
  const env = {
    HOME: home,
    TMPDIR: home,
    PATH: [
      join(root, "scripts/bun-bin"),
      dirname(process.execPath),
      process.env.PATH,
    ].join(delimiter),
    PI_CODING_AGENT_DIR: join(home, "agent"),
    PI_OFFLINE: "1",
    LANG: "C.UTF-8",
    SHELL: "bash",
  };
  const terminal = terminalDriver(cwd, env, 6000);
  async function close() {
    terminal.close();
    await rm(home, { recursive: true, force: true });
  }
  try {
    await mkdir(cwd);
    terminal.start(
      [
        process.execPath,
        "--no-env-file",
        "--config=/dev/null",
        join(root, "dev/guest.ts"),
      ],
      cols,
      rows,
    );
    await terminal.ready();
    return { terminal, close };
  } catch (error) {
    await close();
    throw error;
  }
}
function parse(raw: string) {
  const entries = Object.entries(objectJSON(raw));
  if (entries.length !== 1) {
    throw Error("Use one drive action per call");
  }
  return present(entries[0]);
}
async function explain(
  t: Terminal,
  arg: unknown,
  live: Live | undefined,
  signal?: AbortSignal,
) {
  if (!live) {
    throw Error('Annotations require {"present":true}');
  }
  const note = annotation(arg);
  if (note.target) {
    point(t, note.target);
  }
  live.show(note.target ?? "Walkthrough", undefined, note);
  // Keep a short note readable even when actions are issued back to back.
  const until = performance.now() + Math.max(2000, note.text.length * 40);
  while (performance.now() < until) {
    signal?.throwIfAborted();
    await Bun.sleep(100);
  }
  return { text: t.screen(), image: undefined };
}
function caption(action: string, arg: unknown) {
  const value = typeof arg === "string" ? arg.slice(0, 72) : "";
  switch (action) {
    case "key":
      return `Press ${value}`;
    case "click":
      return `Click ${value}`.trimEnd();
    case "up":
    case "down":
      return `Scroll ${action}`;
    case "submit":
      return value.startsWith("/") ? `Run ${value}` : "Send prompt";
    case "type":
      return `Type ${value}`;
    case "resize":
      return `Resize to ${size(arg).join("×")}`;
    default:
      return "Walkthrough";
  }
}
async function perform(
  t: Terminal,
  action: string,
  arg: unknown,
  live: Live | undefined,
  signal?: AbortSignal,
) {
  live?.resume();
  if (action === "screenshot" && arg !== true) {
    return present(live).screenshot(arg, signal);
  }
  if (action === "note") {
    return explain(t, arg, live, signal);
  }
  if (action === "ask") {
    return present(live).ask(arg, signal);
  }
  return interact(t, action, arg, live, signal);
}
async function interact(
  t: Terminal,
  action: string,
  arg: unknown,
  live: Live | undefined,
  signal?: AbortSignal,
) {
  if (action === "resize" && live) {
    size(arg);
    live.fixed();
  }
  const label = caption(action, arg);
  if (action === "click" && live) {
    await live.spotlight(label, point(t, arg), signal);
  }
  const exited = t.exited;
  if (!["start", "present"].includes(action)) {
    await step(t, action, arg);
  }
  const closed = await guestExit(exited, action, arg, signal);
  if (closed) {
    return closed;
  }
  live?.show(label);
  if (live) {
    await Bun.sleep(500);
  }
  return {
    text: t.screen(),
    image: action === "screenshot" ? screenshot(t.view) : undefined,
  };
}
function requireGuest(guest: Awaited<ReturnType<typeof launch>> | undefined) {
  if (!guest) {
    throw Error('Start with pi-hand:drive {"start":true}');
  }
  return guest.terminal;
}
export function driver() {
  let active: Awaited<ReturnType<typeof launch>> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let busy = false;
  let live: Live | undefined;
  async function stop() {
    clearTimeout(timer);
    live?.stop();
    live = undefined;
    const old = active;
    active = undefined;
    await old?.close();
  }
  async function run(
    raw: string,
    ui: ExtensionContext["ui"],
    signal?: AbortSignal,
  ) {
    if (busy) {
      throw Error("Drive busy. Use sequential calls.");
    }
    busy = true;
    clearTimeout(timer);
    try {
      signal?.throwIfAborted();
      const [action, arg] = parse(raw);
      if (action === "stop") {
        await stop();
        return { text: "Driver stopped.", image: undefined };
      }
      if (action === "start" || action === "present") {
        await stop();
        const guest = await launch(await initialSize(action, arg, ui, signal));
        active = guest;
        void guest.terminal.exited.then(async () => {
          if (active === guest) {
            await stop();
          }
        });
        if (action === "present") {
          live = new Live(ui, active.terminal, arg === true);
        }
      }
      return await perform(requireGuest(active), action, arg, live, signal);
    } finally {
      busy = false;
      if (signal?.aborted) {
        await stop();
      } else if (active) {
        timer = setTimeout(() => void stop(), 180_000);
        timer.unref();
      }
    }
  }
  return { run, stop };
}

async function guestExit(
  exited: Promise<number>,
  action: string,
  arg: unknown,
  signal?: AbortSignal,
) {
  const quitting = action === "submit" && (arg === "/quit" || arg === "/exit");
  const code = await Promise.race([
    exited,
    Bun.sleep(quitting ? 3000 : 120).then(() => undefined),
  ]);
  signal?.throwIfAborted();
  if (code !== undefined) {
    if (code !== 0) {
      throw Error(`Guest exited with status ${code}`);
    }
    return { text: "Guest exited.", image: undefined };
  }
  return undefined;
}
