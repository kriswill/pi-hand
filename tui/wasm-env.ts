// What the launcher has told this program, and what Pi and other programs get to see.
import { accessSync, constants, existsSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { searched } from "./at-files.ts";
import { bunFlags, ownFlags } from "./platform.ts";

// For the client alone. Pi and the commands that it runs must not see them.
const own = new Set(
  "PI EXTENSION PI_ENTRY SETTINGS ASK_TRUST TRUST PROVIDERS UPDATES CHECK_UPDATES COMMAND RUNTIME PLATFORM DEV DEMO"
    .split(" ")
    .map((name) => `PI_HAND_${name}`),
);
export const given = (name: string) => process.env[`PI_HAND_${name}`] ?? "";
export const cleanEnv = () =>
  Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !own.has(name)),
  );
/** For a script. Node, if it is what runs this, takes no flags of Bun's. */
const flagsFor = (program: string) =>
  !process.versions.bun && program === process.execPath ? [] : bunFlags;
/** Pi with its own arguments. It is a script, or a program. */
export function piCommand(...args: Array<string>) {
  const program = given("PI") || "pi";
  const entry = given("PI_ENTRY");
  return entry
    ? [program, ...flagsFor(program), entry, ...args]
    : [program, ...args];
}
/** A program of ours beside this one. */
export function helper(script: string, ...args: Array<string>) {
  // Pi's program can run a script only if Pi is one.
  const program = given("PI_ENTRY") ? given("PI") : process.execPath;
  const flags = program === process.execPath ? ownFlags : bunFlags;
  return [program, ...flags, script, ...args];
}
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
/** The folders of PATH that are not in the project: a program there is as untrusted. */
export const trustedFolders = (cwd = process.cwd()) =>
  searched(project(cwd), process.env.PATH ?? "", process.platform === "win32");
export const findProgram = (name: string, cwd = process.cwd()) =>
  trustedFolders(cwd)
    .map((folder) => join(folder, name))
    .find(runs);
