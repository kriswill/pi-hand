// What the launcher has told this program, and what Pi and other programs get to see.
import { accessSync, constants, existsSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { searched } from "../tui/at-files.ts";
import { bunFlags } from "../tui/platform.ts";

// For the client alone. Pi and the commands that it runs must not see them.
const own = new Set(
  "PI EXTENSION PI_ENTRY SETTINGS ASK_TRUST TRUST PROVIDERS UPDATES CHECK_UPDATES COMMAND RUNTIME PLATFORM DEV"
    .split(" ")
    .map((name) => `PI_HAND_${name}`),
);
export const given = (name: string) => process.env[`PI_HAND_${name}`] ?? "";
export const cleanEnv = () =>
  Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !own.has(name)),
  );
/** Pi with its own arguments. It is a script for Bun, or a program. */
export function piCommand(...args: Array<string>) {
  const program = given("PI") || "pi";
  const entry = given("PI_ENTRY");
  return entry ? [program, ...bunFlags, entry, ...args] : [program, ...args];
}
/** A program of ours beside this one. */
export const helper = (script: string, ...args: Array<string>) => [
  given("PI"),
  ...bunFlags,
  script,
  ...args,
];
/** The terminal is on another computer, which has the clipboard. */
export const remote = ({ env } = process) =>
  env.SSH_CONNECTION !== undefined || env.SSH_TTY !== undefined;

/** The folder with `.git` around this one, or this one. */
function project(cwd: string) {
  for (let at = cwd; ; at = dirname(at)) {
    if (existsSync(join(at, ".git"))) {
      return at;
    }
    if (dirname(at) === at) {
      return cwd;
    }
  }
}
function runs(file: string) {
  try {
    accessSync(file, constants.X_OK);
    return statSync(file).isFile();
  } catch {
    return false;
  }
}
/** A program from PATH. One in a folder of the project is as untrusted as the project. */
export function findProgram(name: string, cwd = process.cwd()) {
  const windows = process.platform === "win32";
  return searched(project(cwd), process.env.PATH ?? "", windows)
    .map((folder) => join(folder, name))
    .find(runs);
}
