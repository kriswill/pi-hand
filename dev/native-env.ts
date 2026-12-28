// What the native client in blood/ needs from a launcher: which Pi and extension to
// start, and what stays TypeScript.
import { join, resolve } from "node:path";
import { bunFlags, quotePosix } from "../tui/platform.ts";

const root = resolve(import.meta.dir, "..");

type Launch = {
  pin?: string | undefined;
  /** Pi's option for the user's answer about trust, if it needs one. */
  trust: Array<string>;
  extension: string;
  /** What to type to start this again, or nothing if a shell could misread it. */
  command: string;
};
// Set all of them: one that is left over from an outer pi-hand is not ours.
export function nativeEnv({ pin, trust, extension, command }: Launch) {
  const { PI_HAND_DEV: _, ...env } = process.env;
  return {
    ...env,
    PI_HAND_PI: process.execPath,
    PI_HAND_PI_ENTRY: join(
      root,
      "node_modules/@earendil-works/pi-coding-agent/dist/bun/cli.js",
    ),
    PI_HAND_EXTENSION: join(root, extension),
    PI_HAND_SETTINGS: pin ?? "",
    PI_HAND_TRUST: trust.join(""),
    PI_HAND_PROVIDERS: join(root, "dev/native-providers.ts"),
    PI_HAND_COMMAND: command,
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
