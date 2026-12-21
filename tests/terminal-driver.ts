import { required } from "./required.ts";
import { Screen } from "./terminal-screen.ts";

const controls = new Map([
  ["Enter", "\r"],
  ["M-Enter", "\u001b[13;3u"],
  ["Escape", "\u001b"],
  ["Tab", "\t"],
  ["BSpace", "\u007f"],
  ["Down", "\u001b[B"],
  ["Up", "\u001b[A"],
  ["C-_", "\u001f"],
  ["C-a", "\u0001"],
  ["C-c", "\u0003"],
  ["C-d", "\u0004"],
  ["C-g", "\u0007"],
  ["C-o", "\u000f"],
  ["C-p", "\u0010"],
  ["C-t", "\u0014"],
  ["C-v", "\u0016"],
]);
export const flat = (text: string) => text.replaceAll(/\s+/g, "");
function expectScreen(
  view: Screen,
  listeners: Set<() => void>,
  closed: () => boolean,
) {
  return function until(
    match: (text: string) => boolean,
    label: string,
    timeout: number,
  ) {
    return new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => {
        listeners.delete(check);
        reject(Error(`Expected ${label}:\n${view.text()}`));
      }, timeout);
      function check() {
        // A PTY read can end in the middle of a synchronized redraw (DEC 2026).
        if (!closed() && view.vt.mode("sync_output")) {
          return;
        }
        const value = view.text();
        if (!closed() && !match(value)) {
          return;
        }
        clearTimeout(timer);
        listeners.delete(check);
        if (closed()) {
          reject(Error(`Terminal closed waiting for ${label}`));
        } else {
          resolve(value);
        }
      }
      listeners.add(check);
      check();
    });
  };
}
function launch(
  command: Array<string>,
  cwd: string,
  env: NodeJS.ProcessEnv,
  cols: number,
  rows: number,
) {
  let closed = false;
  const listeners = new Set<() => void>();
  const view = new Screen(cols, rows, (bytes) => pty.write(bytes));
  const child = Bun.spawn(command, {
    cwd,
    env: { TERM: "xterm-256color", ...env },
    terminal: {
      cols,
      rows,
      data(_, bytes) {
        if (closed) {
          return;
        }
        view.vt.vtWrite(bytes);
        for (const listener of listeners) {
          listener();
        }
      },
    },
  });
  const pty = required(child.terminal);
  function close() {
    closed = true;
    for (const listener of listeners) {
      listener();
    }
    pty.close();
    if (child.exitCode === null) {
      child.kill();
    }
    view.vt.close();
  }
  const until = expectScreen(view, listeners, () => closed);
  return { pty, view, until, close, exited: child.exited };
}
function matchScreen(
  until: (match: (text: string) => boolean, label: string) => Promise<string>,
) {
  return function waitFor(
    mark: string | RegExp,
    absent = false,
    wrapped = false,
  ) {
    return until(
      (text) => {
        if (typeof mark !== "string") {
          return mark.test(text) !== absent;
        }
        return (
          (wrapped ? flat(text).includes(flat(mark)) : text.includes(mark)) !==
          absent
        );
      },
      `${absent ? "no " : ""}${mark}`,
    );
  };
}
function input(
  write: (text: string) => number,
  waitFor: (mark: string) => Promise<string>,
) {
  function keys(...input: Array<string>) {
    for (const key of input) {
      write(controls.get(key) ?? key);
    }
  }
  const paste = (text: string) => write(`\u001b[200~${text}\u001b[201~`);
  async function click(text: string) {
    const pane = await waitFor(text);
    const row = pane.split("\n").findIndex((line) => line.includes(text)) + 1;
    write(`\u001b[<0;10;${row}M\u001b[<0;10;${row}m`);
  }
  return { write, keys, paste, click };
}
export function terminalDriver(
  cwd: string,
  env: NodeJS.ProcessEnv,
  timeout = 8000,
) {
  let active: ReturnType<typeof launch> | undefined;
  const current = () => required(active);
  const close = () => {
    active?.close();
    active = undefined;
  };
  function start(
    command: string | Array<string>,
    cols = active?.view.vt.snapshot().cols ?? 106,
    rows = active?.view.vt.snapshot().rows ?? 46,
  ) {
    close();
    active = launch(
      typeof command === "string" ? ["bash", "-c", command] : command,
      cwd,
      env,
      cols,
      rows,
    );
  }
  function resize(cols: number, rows = current().view.vt.snapshot().rows) {
    const { view, pty } = current();
    view.vt.resize(cols, rows);
    pty.resize(cols, rows);
  }
  const until = (match: (text: string) => boolean, label: string) =>
    current().until(match, label, timeout);
  const waitFor = matchScreen(until);
  const screen = () => current().view.text();
  return {
    ready: () =>
      until(
        (text) =>
          text.includes("fixture · off") &&
          !/Starting Pi…|Loading session…/.test(text),
        "fixture ready",
      ),
    start,
    close,
    ...input((text) => current().pty.write(text), waitFor),
    screen,
    resize,
    waitFor,
    until,
    get exited() {
      return current().exited;
    },
    get view() {
      return current().view;
    },
  };
}
