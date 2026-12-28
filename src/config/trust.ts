// Pi asks whether to trust a folder only in its own terminal. In RPC mode it goes on
// without the folder's resources and says nothing. So our clients ask first, under the
// same conditions, before anything has the terminal.
import { closeSync, openSync, readSync, realpathSync } from "node:fs";
import { isatty } from "node:tty";
import {
  getAgentDir,
  hasTrustRequiringProjectResources,
  ProjectTrustStore,
  SettingsManager,
} from "@earendil-works/pi-coding-agent";
import { field, objectJSON } from "../values.ts";

/** The folder of a session that the user named, or nothing if its file does not say. */
function folderOf(file: string) {
  const start = Buffer.alloc(65_536);
  try {
    const fd = openSync(file, "r");
    try {
      const [line = ""] = start
        .toString("utf8", 0, readSync(fd, start))
        .split("\n");
      return field(objectJSON(line), "cwd");
    } finally {
      closeSync(fd);
    }
  } catch {
    return undefined;
  }
}
function same(a: unknown, b: string) {
  try {
    return typeof a === "string" && realpathSync(a) === realpathSync(b);
  } catch {
    return false;
  }
}
/** Whether Pi would ask in its own terminal. */
export function undecided(
  args: ReadonlyArray<string>,
  cwd: string,
  agent = getAgentDir(),
) {
  // The answer holds for this run, whichever folder its session belongs to.
  const named = args.indexOf("--session");
  if (named >= 0 && !same(folderOf(args[named + 1] ?? ""), cwd)) {
    return false;
  }
  try {
    return (
      hasTrustRequiringProjectResources(cwd) &&
      new ProjectTrustStore(agent).get(cwd) === null &&
      SettingsManager.create(cwd, agent, {
        projectTrusted: false,
      }).getDefaultProjectTrust() === "ask"
    );
  } catch {
    // Pi reads the same files, and says what is wrong with them.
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
      return length ? bytes.toString("utf8", 0, length).trim() : undefined;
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
) => `This folder has its own Pi settings, skills or extensions:

  ${cwd.replaceAll(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "\u{fffd}")}

If you trust it, Pi loads them, installs missing packages and runs its extensions.
Without trust Pi leaves them out, and the model cannot show pictures in the chat.

  1  Trust and remember
  2  Trust for this session only
  3  Continue without trust

`;
/** The option for Pi that the user's answer means: none once it is saved. Undefined if
 * they want to leave. */
export function askTrust(
  cwd: string,
  agent = getAgentDir(),
  { read, say }: Terminal = terminal,
): Array<string> | undefined {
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
        return [];
      } catch (error) {
        say(
          `Could not save it, so this holds for this session only: ${error instanceof Error ? error.message : String(error)}\n`,
        );
        return ["--approve"];
      }
    }
    if (answer === "2") {
      return ["--approve"];
    }
    if (answer === "3") {
      return ["--no-approve"];
    }
  }
}
/** Asks if there is something to ask. Answers like askTrust. */
export function settleTrust(args: ReadonlyArray<string>, cwd: string) {
  return isatty(0) && isatty(1) && undecided(args, cwd)
    ? interruptible(() => askTrust(cwd))
    : [];
}
