// The Pi process. Agrees with blood/client/link.blood.
import { spawn } from "node:child_process";

const errorTail = 2000;
/** Pi gets this long after its input closes, and then as long again after SIGTERM. */
const grace = 3000;
const force = 2000;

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
  child.stdout.on("data", hear.output);
  child.stderr.setEncoding("utf8").on("data", (text: string) => {
    errors = (errors + text).slice(-errorTail);
  });
  // The process says how it ended. A write to it after that is no news.
  child.stdin.on("error", () => {});
  const ended = new Promise<void>((resolve) => {
    child.once("error", () => {
      why ||= `could not start ${program}`;
      resolve();
    });
    child.once("close", () => resolve());
  }).then(() => {
    child.stdout.off("data", hear.output);
    hear.ended(why || errors.trim() || "it exited");
  });
  /** Asks it to finish, then again, and only then kills it. */
  function stop(reason = "closed") {
    why ||= reason;
    child.stdin.end();
    const asked = setTimeout(() => child.kill("SIGTERM"), grace);
    const killed = setTimeout(() => child.kill("SIGKILL"), grace + force);
    return ended.finally(() => {
      clearTimeout(asked);
      clearTimeout(killed);
    });
  }
  return { write: (bytes: Uint8Array) => child.stdin.write(bytes), stop };
}
