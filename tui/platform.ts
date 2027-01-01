import type { JsonObject } from "../src/values.ts";
import { homedir } from "node:os";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, win32, posix } from "node:path";
import { pathToFileURL } from "node:url";

import { usesBun, root } from "./layout.ts";

export const quotePowerShell = (s: string) =>
  "'" + s.replaceAll("'", "''") + "'";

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
/** A file of ours beside the one that runs: installed, each is a bundle of its own. */
export const beside = (name: string) =>
  new URL(`./${name}${installed ? ".mjs" : ".ts"}`, import.meta.url);
export const bunFlags = [
  "--no-env-file",
  `--config=${process.platform === "win32" ? "NUL" : "/dev/null"}`,
];

// The Windows ZIP has no Pi beside it. This finds the user's in every process of ours.
const finder = join(root, "windows/resolve.mjs");
/** For a program of ours, in the runtime that this one has. */
export const ownFlags = usesBun
  ? bunFlags
  : installed && existsSync(finder)
    ? ["--import", pathToFileURL(finder).href]
    : [];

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

export type FollowUpKey = "Ctrl+Q" | "Alt+Enter";

function kernelVersion() {
  try {
    return readFileSync("/proc/version", "utf8");
  } catch {
    return "";
  }
}

// Windows Terminal keeps Alt+Enter for fullscreen. Same Windows and WSL default
// as Pi, which does not export its check. Nothing else here depends on WSL.
export function followUpKey(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  kernel = kernelVersion,
): FollowUpKey {
  const wsl =
    platform === "linux" &&
    (!!(env.WSL_DISTRO_NAME || env.WSL_INTEROP || env.WSLENV) ||
      /microsoft|wsl/i.test(kernel()));
  return platform === "win32" || wsl ? "Ctrl+Q" : "Alt+Enter";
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

/** What starts the pi-hand in `root`, for a shell. Its path must be safe to quote. */
function launcherIn(
  root: string,
  windows: boolean,
  npm: boolean,
  bun: boolean,
) {
  const runtime = bun
    ? `bun --no-env-file --config=${windows ? "NUL" : "/dev/null"}`
    : "node";
  if (windows) {
    // PowerShell treats curly quotes as syntax too.
    return npm
      ? `${runtime} ${quotePowerShell(win32.join(root, "bin", "pi-hand.mjs"))}`
      : `& ${quotePowerShell(win32.join(root, "pi-hand.ps1"))}`;
  }
  return npm
    ? `${runtime} ${quotePosix(posix.join(root, "bin", "pi-hand.mjs"))}`
    : quotePosix(join(root, "pi-hand"));
}
/** The same for the running one, or nothing if a shell could misread its path. */
export function launcherCommand(
  npm: boolean,
  windows = process.platform === "win32",
) {
  const unsafe = windows
    ? !drivePath(root) || /[\u2018-\u201b]/u.test(root)
    : /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(root);
  return unsafe ? "" : launcherIn(root, windows, npm, usesBun);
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
  // Skip ambiguous hints.
  if (windows && !safeResume(root, file)) {
    return;
  }
  const launcher = command ?? launcherIn(root, windows, npm, bun);
  const quoted = windows ? quotePowerShell(file) : quotePosix(file);
  return `${launcher} ${key ? `resume ${key}` : `--session ${quoted}`}`;
}

// What a user types to open the Pi an npm install brought along, exactly as we
// start it. There may be no pi command. Refused if a shell could misread it.
type OwnPi = { command: string } | { unsafe: string };
export function piCommand(
  {
    bin,
    entry,
    runtimeArgs,
  }: { bin: string; entry: string; runtimeArgs: Array<string> },
  profile?: string,
  windows = process.platform === "win32",
): OwnPi {
  const paths = [bin, entry, profile ?? ""].join("");
  if (/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(paths)) {
    return { unsafe: "a control or invisible character" };
  }
  if (!windows) {
    const env = profile ? `PI_CODING_AGENT_DIR=${quotePosix(profile)} ` : "";
    const words = [quotePosix(bin), ...runtimeArgs, quotePosix(entry)];
    return { command: env + words.join(" ") };
  }
  // PowerShell also ends a string at a curly quote.
  if (/[\u2018-\u201b]/u.test(paths)) {
    return { unsafe: "a curly quote" };
  }
  const env = profile
    ? `$env:PI_CODING_AGENT_DIR = ${quotePowerShell(profile)}; `
    : "";
  const words = [
    "&",
    quotePowerShell(bin),
    ...runtimeArgs,
    quotePowerShell(entry),
  ];
  return { command: env + words.join(" ") };
}
// How to save trust with that Pi. A session wraps long lines, which breaks a
// pasted command, so it only names the report that prints the whole line.
export function trustHelp(pi: OwnPi, launcher?: string, profile?: string) {
  const same = profile ? ", with the same PI_CODING_AGENT_DIR," : "";
  return {
    show:
      "command" in pi
        ? `run ${pi.command} here and use /trust`
        : `the command that opens pi-hand’s own Pi cannot be shown safely, because its path or the Pi profile’s contains ${pi.unsafe}`,
    session: launcher
      ? `run ${launcher} config show here${same} to see how to save it`
      : `add config show to the command that starts pi-hand here${same} to see how to save it`,
  };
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
