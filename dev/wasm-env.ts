// What the launcher has told this program, and what Pi and other programs get to see.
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
