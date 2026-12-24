import type { JsonObject } from "../src/values.ts";
import { homedir } from "node:os";
import { existsSync, writeFileSync } from "node:fs";
import { join, win32, posix } from "node:path";

import { usesBun, root } from "./layout.ts";

const quote = (s: string) => "'" + s.replaceAll("'", "''") + "'";

export const installed = import.meta.url.endsWith(".mjs");
// Keep bun start on the checkout's pinned Pi, even if a Node-based pi shadows it on PATH.
const launcher: unknown = Object.getOwnPropertyDescriptor(
  globalThis,
  Symbol.for("pi-hand.dev.source"),
)?.value;
const devLauncher =
  !installed && typeof launcher === "string" ? launcher : undefined;
export const checkoutLauncher =
  devLauncher === join(root, "start.ts") ||
  devLauncher === join(root, "scripts/dev-windows.ts")
    ? devLauncher
    : undefined;
export const devPi = checkoutLauncher
  ? join(
      root,
      process.platform === "win32"
        ? "node_modules/@earendil-works/pi-coding-agent/dist/bun/cli.js"
        : "scripts/bun-bin/pi",
    )
  : undefined;
const nativeEntry = installed ? process.env.PI_HAND_NATIVE_ENTRY : undefined;
if (installed) {
  delete process.env.PI_HAND_NATIVE_ENTRY;
}
export const bunFlags = [
  "--no-env-file",
  `--config=${process.platform === "win32" ? "NUL" : "/dev/null"}`,
];

// Use the actual CLI entry point instead of passing arguments through a .cmd
// shim. Only source builds use a host Pi.
export function backend(host = "pi") {
  if (!installed && typeof Bun !== "undefined") {
    if (devPi && process.platform === "win32") {
      return { bin: process.execPath, entry: devPi, runtimeArgs: bunFlags };
    }
    return { bin: devPi ?? host };
  }
  if (!nativeEntry) {
    throw Error("Launch through the installed client.");
  }
  return {
    bin: process.execPath,
    entry: nativeEntry,
    runtimeArgs: usesBun ? bunFlags : [],
  };
}

// No real provider, user settings or login environment in the demo/guest probe.
export function isolatedEnv(
  home: string,
  agent: string,
  windows = process.platform === "win32",
) {
  const env: NodeJS.ProcessEnv = {
    HOME: home,
    TMPDIR: home,
    PATH: process.env.PATH,
    PI_CODING_AGENT_DIR: agent,
    PI_OFFLINE: "1",
  };
  if (windows) {
    for (const key of [
      "SystemRoot",
      "WINDIR",
      "ComSpec",
      "PATHEXT",
      "ProgramFiles",
      "ProgramFiles(x86)",
      "ProgramW6432",
      "PROCESSOR_ARCHITECTURE",
    ]) {
      if (process.env[key]) {
        env[key] = process.env[key];
      }
    }
    Object.assign(env, {
      USERPROFILE: home,
      APPDATA: home,
      LOCALAPPDATA: home,
      TEMP: home,
      TMP: home,
    });
  }
  return env;
}

// Drive-absolute paths only. Never interpret pasted names as UNC/device paths,
// alternate streams or implicitly relative to another drive's current directory.
export function drivePath(path: string) {
  return (
    /^[a-z]:[\\/]/i.test(path) &&
    !/[:*?"<>|\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(path.slice(2))
  );
}

export function resumeCommand(
  root: string,
  file: string,
  windows = process.platform === "win32",
  npm = false,
  bun = false,
  key?: string,
  command?: string,
) {
  if (/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(root + file)) {
    return;
  }
  const runtime = bun
    ? `bun --no-env-file --config=${windows ? "NUL" : "/dev/null"}`
    : "node";
  const hint = (launcher: string, quotedFile: string) =>
    `${command ?? launcher} ${key ? `--resume ${key}` : `--session ${quotedFile}`}`;
  if (windows) {
    // PowerShell treats curly quotes as syntax too. Skip ambiguous hints.
    if (!safeResume(root, file)) {
      return;
    }

    const launcher = npm
      ? `${runtime} ${quote(win32.join(root, "bin", "pi-hand.mjs"))}`
      : `& ${quote(win32.join(root, "pi-hand.ps1"))}`;
    return hint(launcher, quote(file));
  }

  const launcher = npm
    ? `${runtime} ${quotePosix(posix.join(root, "bin", "pi-hand.mjs"))}`
    : quotePosix(join(root, "pi-hand"));
  return hint(launcher, quotePosix(file));
}

// What a user types to open the Pi an npm install brought along, exactly as we
// start it. There may be no pi command. Undefined if a shell could misread it.
export function piCommand(
  { bin, entry, runtimeArgs = [] }: ReturnType<typeof backend>,
  profile?: string,
  windows = process.platform === "win32",
) {
  const paths = [bin, entry ?? "", profile ?? ""].join("");
  if (!entry || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(paths)) {
    return undefined;
  }
  if (!windows) {
    const env = profile ? `PI_CODING_AGENT_DIR=${quotePosix(profile)} ` : "";
    return env + [quotePosix(bin), ...runtimeArgs, quotePosix(entry)].join(" ");
  }
  // PowerShell also ends a string at a curly quote.
  if (/[\u2018-\u201b]/u.test(paths)) {
    return undefined;
  }
  const env = profile ? `$env:PI_CODING_AGENT_DIR = ${quote(profile)}; ` : "";
  return env + ["&", quote(bin), ...runtimeArgs, quote(entry)].join(" ");
}

// Pi's official installer optionally provisions Portable Git outside PATH.
// Carry just that shell choice into the disposable demo, not the real profile.
export function fixtureShell(agent: string, settings: JsonObject = {}) {
  const shellPath = join(
    homedir(),
    ".pi",
    "agent",
    "win-git-bash",
    "bin",
    "bash.exe",
  );
  if (process.platform === "win32" && existsSync(shellPath)) {
    settings.shellPath = shellPath;
  }
  if (Object.keys(settings).length) {
    writeFileSync(join(agent, "settings.json"), JSON.stringify(settings), {
      flag: "wx",
    });
  }
}

export const quotePosix = (s: string) =>
  "'" + s.replaceAll("'", String.raw`'\''`) + "'";

function safeResume(root: string, file: string) {
  return !(
    !drivePath(root) ||
    !drivePath(file) ||
    /[\u2018-\u201b]/u.test(root + file)
  );
}
