// A real terminal around the native client. On Windows Blood's emulator reads the
// screen: SCREEN_WASM names blood/screen, compiled. Elsewhere, and to compare the
// two, the emulator of the other terminal tests does.
import { rm } from "node:fs/promises";
import { bridge, loader } from "../tui/blood.ts";

type Reader = {
  write(bytes: Uint8Array): void;
  resize(cols: number, rows: number): void;
  /** Undefined during a synchronized redraw. */
  text(): string | undefined;
  /** What the terminal knows of pictures. Only Blood's emulator does. */
  images?: () => string;
};
type Size = { cols: number; rows: number };

function replay(module: string, size: Size): Reader {
  const call = bridge(loader(module));
  let { cols, rows } = size;
  let input = new Uint8Array();
  function add(bytes: Uint8Array) {
    const next = new Uint8Array(input.length + 12 + bytes.length);
    next.set(input);
    const header = new DataView(next.buffer, input.length, 12);
    header.setUint32(0, cols, true);
    header.setUint32(4, rows, true);
    header.setUint32(8, bytes.length, true);
    next.set(bytes, input.length + 12);
    input = next;
  }
  add(new Uint8Array());
  return {
    write: add,
    resize(c, r) {
      cols = c;
      rows = r;
      add(new Uint8Array());
    },
    text() {
      const reply = call("screen_text", input, 65_536);
      return reply[0]
        ? undefined
        : new TextDecoder()
            .decode(reply.subarray(1))
            .replaceAll(/ +$/gm, "")
            .trimEnd();
    },
    images: () =>
      new TextDecoder().decode(call("screen_images", input, 65_536)),
  };
}
async function emulator(size: Size): Promise<Reader> {
  const { Screen } = await import("./terminal-screen.ts");
  // The client asks the terminal about itself; the console answers on Windows.
  const screen = new Screen(size.cols, size.rows, () => {});
  let height = size.rows;
  // A row that scrolled off the top is still in its text. The status is always in the
  // last row, so the screen is the end.
  const text = () => screen.text().split("\n").slice(-height).join("\n");
  return {
    write: (bytes) => {
      screen.vt.vtWrite(bytes);
    },
    resize: (cols, rows) => {
      height = rows;
      screen.vt.resize(cols, rows);
    },
    text: () => (screen.vt.mode("sync_output") ? undefined : text()),
  };
}
const keyCodes = new Map([
  ["Enter", "\r"],
  ["Escape", "\u001b"],
  ["C-c", "\u0003"],
]);

// A cold Windows runner has needed more than ten seconds to start Pi.
const patience = process.platform === "win32" ? 40_000 : 10_000;

/** One emulator leaves out empty rows at the end, and so miscounts those at the top. */
const inner = (text: string) => text.replaceAll(/^\n+|\n+$/gu, "");
function watch(readers: Array<Reader>, listeners: Set<() => void>) {
  let last = "";
  function screen() {
    const [first, second] = readers.map((reader) => reader.text());
    if (
      first !== undefined &&
      second !== undefined &&
      inner(first) !== inner(second)
    ) {
      throw Error(`The emulators disagree:\n${first}\n--- and ---\n${second}`);
    }
    last = first ?? last;
    return last;
  }
  function waitFor(mark: string | RegExp, absent = false, timeout = patience) {
    return new Promise<void>((resolve, reject) => {
      function finish(error?: Error) {
        clearTimeout(timer);
        listeners.delete(check);
        if (error) {
          reject(error);
        } else {
          resolve();
        }
      }
      function check() {
        try {
          const text = screen();
          const found =
            typeof mark === "string" ? text.includes(mark) : mark.test(text);
          if (found !== absent) {
            finish();
          }
        } catch (error) {
          finish(error instanceof Error ? error : Error(String(error)));
        }
      }
      const timer = setTimeout(
        () =>
          finish(Error(`Expected ${absent ? "no " : ""}${mark}:\n${screen()}`)),
        timeout,
      );
      listeners.add(check);
      check();
    });
  }
  return { screen, waitFor };
}
/** The rows on screen, from the top, that each picture covers, and of what part. */
function pictures(text: string) {
  const lines = text.split("\n").map((line) => line.split(" "));
  const of = (kind: string) =>
    lines.filter(([name]) => name === kind).map((l) => l.slice(1).map(Number));
  return {
    known: of("image").map(([id = 0, width = 0, height = 0]) => ({
      id,
      width,
      height,
    })),
    placed: of("place").map(
      ([
        id = 0,
        row = 0,
        column = 0,
        columns = 0,
        rows = 0,
        x = 0,
        y = 0,
        width = 0,
        height = 0,
      ]) => ({ id, row, column, columns, rows, x, y, width, height }),
    ),
  };
}
function typing(pty: Bun.Terminal) {
  const windows = process.platform === "win32";
  function keys(...input: Array<string>) {
    for (const key of input) {
      pty.write(keyCodes.get(key) ?? key);
    }
  }
  return {
    keys,
    // On Windows, Ctrl+C only copies.
    stop: () => {
      keys(windows ? "Escape" : "C-c");
    },
    /** Empties a prompt of up to 80 characters. */
    clear: () => {
      keys(windows ? "\u007f".repeat(80) : "C-c");
    },
    /** Quits with an empty prompt. */
    leave: () => {
      keys(...(windows ? ["/quit", "Enter"] : ["C-c"]));
    },
  };
}
export async function nativeTerminal(
  command: Array<string>,
  cwd: string,
  env: NodeJS.ProcessEnv,
  size: Size = { cols: 80, rows: 24 },
) {
  const module = process.env.SCREEN_WASM;
  const readers = [
    ...(module ? [replay(module, size)] : []),
    ...(process.platform === "win32" ? [] : [await emulator(size)]),
  ];
  const listeners = new Set<() => void>();
  let written = "";
  const child = Bun.spawn(command, {
    cwd,
    env: { TERM: "xterm-256color", ...env },
    terminal: {
      ...size,
      data(_, bytes) {
        written += Buffer.from(bytes).toString("latin1");
        for (const reader of readers) {
          reader.write(bytes);
        }
        for (const listener of listeners) {
          listener();
        }
      },
    },
  });
  const pty = child.terminal;
  if (!pty) {
    throw Error("No terminal");
  }
  return {
    ...watch(readers, listeners),
    ...typing(pty),
    pid: child.pid,
    images: () => pictures(readers.find((r) => r.images)?.images?.() ?? ""),
    /** Everything the client has written, as bytes. */
    raw: () => written,
    paste: (text: string) => {
      pty.write(`\u001b[200~${text}\u001b[201~`);
    },
    resize: (cols: number, rows: number) => {
      for (const reader of readers) {
        reader.resize(cols, rows);
      }
      pty.resize(cols, rows);
    },
    exit: (limit: number) => Promise.race([child.exited, Bun.sleep(limit)]),
    async close() {
      child.kill();
      await child.exited;
      pty.close();
    },
  };
}
// Windows keeps a folder locked until every process in it has gone. A leftover
// folder must not hide why a test failed.
export async function removeFolder(path: string) {
  try {
    await rm(path, {
      recursive: true,
      force: true,
      maxRetries: 20,
      retryDelay: 250,
    });
  } catch (error) {
    console.error(`Could not remove ${path}: ${String(error)}`);
  }
}
export type NativeTerminal = Awaited<ReturnType<typeof nativeTerminal>>;
