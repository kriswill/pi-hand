// The Pi process. Its arguments come from blood/client/link.blood.
import { spawn } from "node:child_process";
import type { ChildProcessWithoutNullStreams } from "node:child_process";

const errorTail = 2000;
/** Pi gets this long after its input closes, and then as long again after SIGTERM. */
const grace = 3000;
const force = 2000;
/** After Pi has gone, its last words are through once nothing has come for so long. */
const farewell = 100;
/** What Pi has started can go on writing there. */
const longest = 2000;

/** Once it has gone. What it has started can hold its output open long after that. */
function lastWords(child: ChildProcessWithoutNullStreams, done: () => void) {
  const until = Date.now() + longest;
  let more = false;
  child.stdout.on("data", () => (more = true));
  // A timer that is late comes before what has arrived meanwhile, and this after it.
  const wait = () => setTimeout(() => setImmediate(look), farewell);
  function look() {
    if (more && Date.now() < until) {
      more = false;
      wait();
      return;
    }
    child.stdout.destroy();
    child.stderr.destroy();
    done();
  }
  wait();
}

export type Pi = ReturnType<typeof startPi>;
export function startPi(
  command: Array<string>,
  env: NodeJS.ProcessEnv,
  hear: { output: (bytes: Uint8Array) => void; ended: (why: string) => void },
) {
  const [program = "", ...args] = command;
  const child = spawn(program, args, {
    env,
    stdio: "pipe",
    windowsHide: true,
    // Ctrl+C in the terminal is the client's. A console on Windows would open a window.
    detached: process.platform !== "win32",
  });
  let errors = "";
  let why = "";
  let ending: Promise<void> | undefined;
  child.stdout.on("data", hear.output);
  child.stderr.setEncoding("utf8").on("data", (text: string) => {
    errors = (errors + text).slice(-errorTail);
  });
  // The process says how it ended. A write to it after that is no news.
  child.stdin.on("error", () => {});
  const { promise: ended, resolve } = Promise.withResolvers<void>();
  child.once("error", () => {
    why ||= `could not start ${program}`;
    resolve();
  });
  child.once("close", () => resolve());
  const told = ended.then(() => {
    child.stdout.off("data", hear.output);
    hear.ended(why || errors.trim() || "it exited");
  });
  // A signal ends this program without waiting, and Pi may not notice that its input has
  // closed. On Windows this would not let it finish.
  const last = () => process.platform !== "win32" && child.kill("SIGTERM");
  process.once("exit", last);
  child.once("exit", () => {
    process.off("exit", last);
    lastWords(child, resolve);
  });
  async function end() {
    child.stdin.end();
    const asked = setTimeout(() => child.kill("SIGTERM"), grace);
    const killed = setTimeout(() => child.kill("SIGKILL"), grace + force);
    await told;
    clearTimeout(asked);
    clearTimeout(killed);
  }
  return {
    write: (bytes: Uint8Array) => child.stdin.write(bytes),
    /** Asks it to finish, then again, and only then kills it. */
    stop(reason = "closed") {
      why ||= reason;
      return (ending ??= end());
    },
  };
}
