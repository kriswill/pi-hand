// Pi asks whether to trust a folder only in its own terminal. In RPC mode it goes on
// without the folder's resources and says nothing. So our clients ask first, under the
// same conditions, before anything has the terminal.
import { closeSync, constants, openSync, readSync } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { isatty } from "node:tty";
import {
  getAgentDir,
  hasTrustRequiringProjectResources,
  ProjectTrustStore,
  SettingsManager,
} from "@earendil-works/pi-coding-agent";
import { field, objectJSON } from "../values.ts";
import { answer, answerName } from "./trusted.ts";

/** The folder that Pi will work in: this one, unless the user names a session of another. */
export function folderFor(args: ReadonlyArray<string>, cwd: string) {
  const name = args[args.lastIndexOf("--session") + 1] ?? "";
  if (
    !args.includes("--session") ||
    args.includes("--no-session") ||
    // Pi finds an ID only among the sessions of this folder.
    !/[/\\]|\.jsonl$/u.test(name)
  ) {
    return cwd;
  }
  const start = Buffer.alloc(65_536);
  try {
    const fd = openSync(
      resolve(cwd, name.replace(/^~(?=[/\\])/u, homedir())),
      "r",
    );
    try {
      const lines = start.toString("utf8", 0, readSync(fd, start)).split("\n");
      return lines.map(sessionFolder).find(Boolean) ?? cwd;
    } finally {
      closeSync(fd);
    }
  } catch {
    // Pi creates a session that is not there yet, in this folder.
  }
  return cwd;
}
function sessionFolder(line: string) {
  try {
    const header = objectJSON(line);
    const folder = field(header, "cwd");
    return field(header, "type") === "session" && typeof folder === "string"
      ? folder
      : undefined;
  } catch {
    return undefined;
  }
}
/** Pi waits a moment for the lock on its decisions. Two starts at once can need longer. */
function decision(cwd: string, agent: string) {
  const store = new ProjectTrustStore(agent);
  for (let tries = 0; ; tries++) {
    try {
      return store.get(cwd);
    } catch (error) {
      if (field(error, "code") !== "ELOCKED" || tries === 9) {
        throw error;
      }
    }
  }
}
/** Whether Pi would ask in its own terminal. */
export function undecided(cwd: string, agent = getAgentDir()) {
  try {
    return (
      hasTrustRequiringProjectResources(cwd) &&
      decision(cwd, agent) === null &&
      SettingsManager.create(cwd, agent, {
        projectTrusted: false,
      }).getDefaultProjectTrust() === "ask"
    );
  } catch (error) {
    process.stderr.write(
      `Pi’s trust decisions could not be read: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    return false;
  }
}

/** One line from the terminal, or nothing when it ends. No stream: that could keep what
 * is typed next from the client. Ctrl+C ends this process, and nothing has started. */
function readLine() {
  const bytes = Buffer.alloc(1024);
  for (;;) {
    try {
      const length = readSync(0, bytes);
      const text = bytes.toString("utf8", 0, length);
      // Ctrl+D also hands over an unfinished line. Only Enter answers.
      return length ? (text.endsWith("\n") ? text.trim() : "") : undefined;
    } catch (error) {
      const code = field(error, "code");
      if (code === "EOF") {
        return undefined;
      }
      if (code !== "EAGAIN" && code !== "EINTR") {
        throw error;
      }
      // Whoever started us left it so that a read does not wait. Node has no sleep.
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
    }
  }
}
/** Lines typed before the question was on screen are no answer to it. */
function forgetTyped() {
  if (process.platform === "win32") {
    return;
  }
  try {
    const fd = openSync("/dev/tty", constants.O_RDONLY | constants.O_NONBLOCK);
    try {
      const bytes = Buffer.alloc(4096);
      while (readSync(fd, bytes)) {
        // Until nothing is left, which is an error here.
      }
    } finally {
      closeSync(fd);
    }
  } catch {
    // Nothing is left.
  }
}
type Terminal = {
  read: () => string | undefined;
  say: (text: string) => void;
};
const terminal: Terminal = {
  read: readLine,
  say: (text) => {
    process.stdout.write(text);
  },
};

const signals = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
/** Whoever listens for a signal, such as Pi's file locks, cannot act on it while we wait
 * for a line. Without listeners the signal ends this process, as it should. */
function interruptible<T>(run: () => T) {
  const before = signals.map(
    (name) => [name, process.listeners(name)] as const,
  );
  for (const name of signals) {
    process.removeAllListeners(name);
  }
  try {
    return run();
  } finally {
    for (const [name, listeners] of before) {
      for (const listener of listeners) {
        process.on(name, listener);
      }
    }
  }
}

const question = (
  cwd: string,
) => `Pi found settings, skills or extensions that belong to this folder:

  ${cwd.replaceAll(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "\u{fffd}")}

If you trust it, Pi loads them, installs missing packages and runs its extensions.
Without trust Pi leaves them out, and the model cannot show pictures in the chat.

  1  Trust and remember, also for the folders in it
  2  Trust for this session only
  3  Continue without trust

`;
/** Whether the folder is trusted, or undefined if they want to leave. */
export function askTrust(
  cwd: string,
  agent = getAgentDir(),
  { read, say }: Terminal = terminal,
): boolean | undefined {
  say(question(cwd));
  for (;;) {
    say("Type 1, 2 or 3 and Enter, or Ctrl+C to leave: ");
    const answer = read();
    if (answer === undefined) {
      say("\n");
      return undefined;
    }
    if (answer === "1") {
      try {
        new ProjectTrustStore(agent).set(cwd, true);
        return true;
      } catch (error) {
        say(
          `Could not save it, so this holds for this session only: ${error instanceof Error ? error.message : String(error)}\n`,
        );
        return true;
      }
    }
    if (answer === "2") {
      return true;
    }
    if (answer === "3") {
      return false;
    }
  }
}
/** Asks if there is something to ask, and leaves the answer for our extension in the
 * environment. False if they want to leave. */
export function settleTrust(args: ReadonlyArray<string>, cwd: string) {
  delete process.env[answerName];
  if (!isatty(0) || !isatty(1)) {
    return true;
  }
  const folder = folderFor(args, cwd);
  if (!undecided(folder)) {
    return true;
  }
  forgetTyped();
  const trusted = interruptible(() => askTrust(folder));
  if (trusted === undefined) {
    return false;
  }
  process.env[answerName] = answer(folder, trusted);
  return true;
}
