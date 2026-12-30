// What the native client in blood/ needs from a launcher: which Pi and extension to
// start, and what stays TypeScript.
import { join, resolve } from "node:path";
import type { TrustQuestion } from "../src/config/trust.ts";
import { runtimeInfo } from "../tui/doctor.ts";
import { bunFlags, quotePosix } from "../tui/platform.ts";
import { packaged } from "../tui/update-notes.ts";

const root = resolve(import.meta.dir, "..");

type Launch = {
  pin?: string | undefined;
  /** What the client asks before it starts Pi. */
  ask?: TrustQuestion | undefined;
  extension: string;
  /** What to type to start this again, or nothing if a shell could misread it. */
  command: string;
};
// Set all of them: one that is left over from an outer pi-hand is not ours.
export function nativeEnv({ pin, ask, extension, command }: Launch) {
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
    PI_HAND_ASK_TRUST: ask ? JSON.stringify(ask) : "",
    PI_HAND_PROVIDERS: join(root, "dev/native-providers.ts"),
    PI_HAND_UPDATES: join(root, "dev/native-updates.ts"),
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
