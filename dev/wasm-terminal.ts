import { heard } from "./wasm-face.ts";
import { stopper } from "./wasm-stop.ts";

// The terminal, as Blood's own host sets it up: see `host_enter_modes` in pkg/terminal.
const enter = [
  "\u001b[?1049h",
  "\u001b[?25l",
  "\u001b[?1004h",
  "\u001b[?2004h",
  "\u001b[?1003h",
  "\u001b[?1006h",
  "\u001b[?2048h",
].join("");
// What it can do. The answers arrive as input, and the client reads them.
const probe =
  "\u001bP+q524742\u001b\\\u001b[>q\u001b]11;?\u001b\\\u001b[?2031$p\u001b[?2027$p\u001b[?1016$p\u001b[?2026$p\u001b[?u\u001b[c";
const leave = [
  "\u001b[?2048l",
  "\u001b[?1006l",
  "\u001b[?1003l",
  "\u001b[?2004l",
  "\u001b[?1004l",
  "\u001b[?2026l\u001b]8;;\u001b\\\u001b[0m\u001b[?25h",
  "\u001b[r\u001b[?1049l",
].join("");
/** What takes back the modes in a text. Those of others stay as they are. */
export function undone(modes: string) {
  const kitty = modes.includes("\u001b[>") ? "\u001b[<u" : "";
  const set = modes.split("\u001b[?").flatMap((x) => /^\d+h/u.exec(x) ?? []);
  return `${set.map((x) => `\u001b[?${x.slice(0, -1)}l`).join("")}${kitty}`;
}

function size({ columns, rows } = process.stdout) {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt16LE(columns, 0);
  bytes.writeUInt16LE(rows, 2);
  return bytes;
}

export type Terminal = ReturnType<typeof openTerminal>;
export function openTerminal(hear: {
  tell: (kind: number, input?: Uint8Array) => void;
  gone: () => void;
}) {
  const { stdin, stdout } = process;
  let undo = "";
  /** The shell has the terminal. All is drawn anew after that, so nothing is kept. */
  let away = false;
  const keys = (bytes: Uint8Array) => hear.tell(heard.keys, bytes);
  const measure = () => hear.tell(heard.size, size());
  function open() {
    // After a stop the shell may have changed it, and only a change is passed on.
    stdin.setRawMode(false);
    stdin.setRawMode(true);
    stdout.write(enter + probe);
    // A client before this one has paused it.
    stdin.resume();
  }
  function restore() {
    stdout.write(undo + leave);
    stdin.setRawMode(false);
  }
  const job = stopper({
    leave() {
      away = true;
      restore();
    },
    enter() {
      undo = "";
      open();
      away = false;
      hear.tell(heard.resumed);
      measure();
      // If the window has changed meanwhile, only the shell heard of it. This looks again.
      process.kill(process.pid, "SIGWINCH");
    },
  });
  function close() {
    stdin.off("data", keys).off("end", hear.gone);
    stdout.off("resize", measure);
    job.close();
    process.off("exit", restore);
    restore();
    stdin.pause();
  }
  stdin.on("data", keys).on("end", hear.gone);
  stdout.on("resize", measure);
  // Whatever ends us, the user gets their terminal back.
  process.on("exit", restore);
  // They can stay: a terminal that has gone may say so more than once.
  stdin.on("error", hear.gone);
  stdout.on("error", hear.gone);
  open();
  return {
    write: (bytes: Uint8Array) => away || stdout.write(bytes),
    /** Switches modes on, until the terminal is given back. */
    modes(bytes: Uint8Array) {
      // The terminal is asked again after a stop.
      if (!away) {
        undo = undone(new TextDecoder().decode(bytes)) + undo;
        stdout.write(bytes);
      }
    },
    stop: job.stop,
    measure,
    close,
  };
}
