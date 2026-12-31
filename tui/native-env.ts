// What the native client in blood/ needs from a launcher: which Pi and extension to
// start, and what stays TypeScript.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import type { TrustQuestion } from "../src/config/trust.ts";
import { runtimeInfo } from "./doctor.ts";
import { root } from "./layout.ts";
import { beside, bunFlags, quotePosix } from "./platform.ts";
import { packaged } from "./update-notes.ts";

type Launch = {
  pin?: string | undefined;
  /** What the client asks before it starts Pi. */
  ask?: TrustQuestion | undefined;
  extension: string;
  /** Pi's program, and its script if the program only runs that. */
  pi?: { bin: string; entry?: string };
  /** What the client has around it, if not what this process has. */
  around?: NodeJS.ProcessEnv;
  /** What to type to start this again, or nothing if a shell could misread it. */
  command: string;
};
/** The checkout's own. */
const pinned = {
  bin: process.execPath,
  entry: join(
    root,
    "node_modules/@earendil-works/pi-coding-agent/dist/bun/cli.js",
  ),
};
// Set all of them: one that is left over from an outer pi-hand is not ours.
export function nativeEnv({
  pin,
  ask,
  extension,
  pi = pinned,
  command,
  around = process.env,
}: Launch) {
  const {
    PI_HAND_DEV: _,
    PI_HAND_DEMO: __,
    PI_HAND_PI_ENTRY: ___,
    ...env
  } = around;
  return {
    ...env,
    PI_HAND_PI: pi.bin,
    ...(pi.entry ? { PI_HAND_PI_ENTRY: pi.entry } : null),
    PI_HAND_EXTENSION: join(root, extension),
    PI_HAND_SETTINGS: pin ?? "",
    PI_HAND_ASK_TRUST: ask ? JSON.stringify(ask) : "",
    PI_HAND_PROVIDERS: fileURLToPath(beside("wasm-providers")),
    PI_HAND_UPDATES: fileURLToPath(beside("wasm-updates")),
    // Source builds check only on request.
    PI_HAND_CHECK_UPDATES: packaged ? "1" : "",
    PI_HAND_COMMAND: command,
    PI_HAND_RUNTIME: runtimeInfo(),
    PI_HAND_PLATFORM: `${process.platform}-${process.arch}`,
  };
}
export function shellCommand(...paths: Array<string>) {
  if (paths.some((path) => /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}‘-‛]/u.test(path))) {
    return "";
  }
  const quoted = paths.map((path) =>
    process.platform === "win32"
      ? `'${path.replaceAll("'", "''")}'`
      : quotePosix(path),
  );
  return ["bun", ...bunFlags, ...quoted].join(" ");
}
/** Hands over the terminal. Only a Windows console keeps this process waiting. */
export async function become(command: Array<string>, env: NodeJS.ProcessEnv) {
  const [program = "", ...args] = command;
  if (process.platform !== "win32" && process.execve) {
    process.execve(program, command, env);
  }
  process.exitCode = await attend([program, ...args], { env });
}
const ignore = () => {};
/** Lends the terminal, and answers how that ended. */
export async function attend(
  [program = "", ...args]: Array<string>,
  options: { env: NodeJS.ProcessEnv; cwd?: string },
) {
  const child = spawn(program, args, { stdio: "inherit", ...options });
  // A console interrupt reaches both processes. It is the client's to act on.
  const pass = (signal: NodeJS.Signals) => child.kill(signal);
  process.on("SIGINT", ignore).on("SIGTERM", pass).on("SIGHUP", pass);
  try {
    return await new Promise<number>((done) => {
      child.once("error", () => done(1));
      child.once("exit", (code) => done(code ?? 1));
    });
  } finally {
    process.off("SIGINT", ignore).off("SIGTERM", pass).off("SIGHUP", pass);
  }
}
