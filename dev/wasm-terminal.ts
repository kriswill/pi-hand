import { heard } from "./wasm-face.ts";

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
// Backwards, with those that the client switches on once the terminal has answered.
const leave = [
  "\u001b[?2027l",
  "\u001b[?2031l",
  "\u001b[?1016l",
  "\u001b[<u",
  "\u001b[?2048l",
  "\u001b[?1006l",
  "\u001b[?1003l",
  "\u001b[?2004l",
  "\u001b[?1004l",
  "\u001b[?2026l\u001b]8;;\u001b\\\u001b[0m\u001b[?25h",
  "\u001b[r\u001b[?1049l",
].join("");

// Exiting gives the terminal back. Being killed would not.
const killed = () => process.exit(143);

export type Terminal = ReturnType<typeof openTerminal>;
export function openTerminal(hear: {
  tell: (kind: number, input?: Uint8Array) => void;
  gone: () => void;
}) {
  const { stdin, stdout } = process;
  const keys = (bytes: Uint8Array) => hear.tell(heard.keys, bytes);
  function measure() {
    const size = Buffer.alloc(4);
    size.writeUInt16LE(stdout.columns, 0);
    size.writeUInt16LE(stdout.rows, 2);
    hear.tell(heard.size, size);
  }
  function open() {
    stdin.setRawMode(true);
    stdout.write(enter + probe);
  }
  function close() {
    stdin.off("data", keys);
    stdin.off("end", hear.gone);
    stdout.off("resize", measure);
    process.off("SIGCONT", resumed);
    process.off("SIGTERM", killed);
    process.off("SIGHUP", killed);
    process.off("exit", restore);
    restore();
    stdin.pause();
  }
  function restore() {
    stdout.write(leave);
    stdin.setRawMode(false);
  }
  function resumed() {
    open();
    hear.tell(heard.resumed);
    measure();
  }
  open();
  stdin.on("data", keys);
  stdin.on("end", hear.gone);
  stdout.on("resize", measure);
  process.on("SIGCONT", resumed);
  process.on("SIGTERM", killed);
  process.on("SIGHUP", killed);
  // Whatever ends us, the user gets their terminal back.
  process.on("exit", restore);
  return { write: (bytes: Uint8Array) => stdout.write(bytes), measure, close };
}
