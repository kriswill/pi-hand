// The Pi process. Agrees with blood/client/link.blood.
import { spawn } from "node:child_process";

const errorTail = 2000;
/** Pi gets this long after its input closes, and then as long again after SIGTERM. */
const grace = 3000;
const force = 2000;
/** For the last words of a Pi that has been asked to end. */
const farewell = 100;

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
  // What Pi has started can hold its output open long after Pi has gone.
  function letGo() {
    setTimeout(() => {
      child.stdout.destroy();
      child.stderr.destroy();
      resolve();
    }, farewell);
  }
  async function end() {
    child.stdin.end();
    if (child.exitCode === null && child.signalCode === null) {
      child.once("exit", letGo);
    } else {
      letGo();
    }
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
