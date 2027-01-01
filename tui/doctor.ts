import { objectJSON, field } from "../src/values.ts";
import { defaultBunPrefixes } from "./bun-prefix.ts";
import { devPi } from "./platform.ts";
import { root } from "./layout.ts";
import { typed } from "./words.ts";
import { createHash } from "node:crypto";
import {
  accessSync,
  constants,
  existsSync,
  lstatSync,
  readFileSync,
  readdirSync,
  realpathSync,
  statSync,
} from "node:fs";
import { fileURLToPath } from "node:url";
import { homedir } from "node:os";
import {
  basename,
  delimiter,
  dirname,
  isAbsolute,
  join,
  resolve,
} from "node:path";
import pkg from "../package.json" with { type: "json" };

const windows = process.platform === "win32";
const entry = "bin/pi-hand.mjs";
export const runtime = process.versions.bun
  ? `Bun ${process.versions.bun}`
  : `Node ${process.versions.node}`;
const display = (path: string) =>
  JSON.stringify(path).replaceAll(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "?");

// SHA-256 of npm 11 cmd-shim for node_modules/@kriswill/pi-hand/bin/pi-hand.mjs.
export function npmShim(file: string) {
  const stat = lstatSync(file);
  return (
    stat.isFile() &&
    stat.size < 4096 &&
    createHash("sha256").update(readFileSync(file)).digest("hex") ===
      "45ff87f56f3d3afc9fce8e93c0fcbeebdee01d7a32e2632ec2a89ec012b6b8f4"
  );
}

function layout(dir: string) {
  const path = dir.split("\\").join("/");
  if (path.endsWith("/install/global/node_modules/@kriswill/pi-hand")) {
    return "Bun global";
  }
  if (
    path.endsWith("/lib/node_modules/@kriswill/pi-hand") ||
    (windows && path.endsWith("/node_modules/@kriswill/pi-hand"))
  ) {
    return "npm layout";
  }
  return "package";
}
export function runtimeInfo() {
  const kind = import.meta.url.endsWith(".ts")
    ? "source"
    : existsSync(join(root, entry))
      ? layout(root)
      : "Windows ZIP";
  return `pi-hand ${pkg.version} · ${runtime} · ${kind}`;
}

function executable(file: string) {
  try {
    accessSync(file, constants.X_OK);
    return statSync(file).isFile();
  } catch {
    return false;
  }
}
function metadata(dir: string) {
  const file = join(dir, "package.json");
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.size > 128 * 1024) {
    return;
  }
  const { name, version } = objectJSON(readFileSync(file, "utf8"));
  if (typeof version === "string" && /^[0-9a-z.+-]{1,48}$/i.test(version)) {
    return { name, version };
  }
  return undefined;
}

// Never import candidates or use them to choose an updater. Only --doctor probes off-PATH Bun prefixes.
export function inventory(
  active = root,
  path = process.env.PATH ?? "",
  bunPrefixes: Array<string> = [],
) {
  const entries = path.split(delimiter);
  const dirs = entries.filter(isAbsolute);
  const rows: Array<string> = [];
  const extra: Array<string> = [];
  const bunDirs = extraBins(bunPrefixes);
  const seen = new Set<string>();
  let activeFirst = false;
  for (const dir of new Set([...dirs, ...bunDirs])) {
    const outside = !dirs.includes(dir);
    visit(dir, outside);
  }
  function visit(dir: string, outside: boolean) {
    const file = join(dir, windows ? "pi-hand.cmd" : "pi-hand");
    if (!executable(file)) {
      return;
    }
    try {
      const candidate = launcher(file, outside);
      if (!candidate) {
        return;
      }
      const { canonical, info } = candidate;
      // A relative or empty PATH entry could shadow the launcher. Don't
      // inspect the project directory or suggest an unverified bare command.
      if (!outside && !rows.length) {
        activeFirst =
          canonical === active &&
          entries.slice(0, entries.indexOf(dir)).every(isAbsolute);
      }
      if (seen.has(canonical)) {
        return;
      }
      seen.add(canonical);
      if (outside) {
        extra.push(
          `Bun global ${info.version} outside PATH · ${display(file)}`,
        );
      } else {
        rows.push(
          `${canonical === active ? "active · " : ""}${layout(canonical)} ${info.version} · ${display(file)}`,
        );
      }
    } catch {
      if (!outside) {
        rows.push(`unverified launcher · ${display(file)}`);
      }
    }
  }
  const other = [...seen].some((dir) => dir !== active);
  return { dirs, rows, other, extra, activeFirst };
}

// Suggest only the launcher we checked. In PowerShell, a bare name can
// select a .ps1 or .exe in preference to the .cmd shim we inspected.
export function resumeLauncher(
  mode: "npm" | "source" | "zip",
  cwd: string,
  short: boolean,
  active = root,
  path = process.env.PATH ?? "",
  called = typed,
) {
  if (short && called === "ph" && ownShort(active, path)) {
    return "ph";
  }
  return short ? shortCommand(mode, active, cwd, path) : undefined;
}
// On Windows nobody knows that the user typed it. A relative folder in PATH can hold
// another one.
function ownShort(active: string, path: string) {
  const dirs = path.split(delimiter);
  const at = dirs.findIndex((dir) => executable(join(dir || ".", "ph")));
  return (
    !windows &&
    at >= 0 &&
    dirs.slice(0, at + 1).every(isAbsolute) &&
    starts(join(dirs[at] ?? "", "ph"), active)
  );
}
function shortCommand(mode: string, active: string, cwd: string, path: string) {
  if (mode === "npm" && inventory(active, path).activeFirst) {
    return windows ? "pi-hand.cmd" : "pi-hand";
  }
  if (mode === "source" && active === cwd && !windows) {
    return "./pi-hand";
  }
  return undefined;
}

// The short name can belong to another program. Look at the first one, never run it.
export function foreignShort(
  active = root,
  path = process.env.PATH ?? "",
  win = windows,
) {
  const names = win ? ["ph.com", "ph.exe", "ph.bat", "ph.cmd"] : ["ph"];
  const file = path
    .split(delimiter)
    .filter(isAbsolute)
    .flatMap((dir) => names.map((name) => join(dir, name)))
    .find(executable);
  return !file || (win && twin(file, active)) || starts(file, active)
    ? []
    : [`The command ph does not start this pi-hand · ${display(file)}`];
}
// npm and Bun write the same Windows launcher for both names, and for every copy.
function twin(file: string, active: string) {
  try {
    const dir = dirname(file);
    const long = join(dir, basename(file).replace("ph", "pi-hand"));
    return (
      readFileSync(file).equals(readFileSync(long)) &&
      ["..", "../install/global/node_modules"]
        .map((modules) => join(dir, modules, pkg.name))
        .some((home) => existsSync(home) && realpathSync(home) === active)
    );
  } catch {
    return false;
  }
}
function starts(file: string, active: string) {
  try {
    return (
      realpathSync(file) === join(active, "pi-hand") || // checkout
      launcher(file, false)?.canonical === active
    );
  } catch {
    return false;
  }
}

export function updateWarnings() {
  const { rows, other } = inventory();
  return other
    ? [
        "Multiple pi-hand installations detected. Only the active copy can be updated here.",
        `Active: ${runtimeInfo()} · ${display(root)}`,
        "PATH order:",
        ...rows,
      ]
    : [];
}

// Inspect names only: never load extensions or follow paths from project settings.
// Pi decides which configured entries are actually enabled after project trust.
export function profileWarnings(agent: string, project: string) {
  const sources = new Set<string>();
  for (const dir of [agent, project]) {
    scanExtensions(dir, sources);
    scanSettings(dir, agent, sources);
  }
  return sources.size > 1
    ? [
        "Possible duplicate pi-hand extensions in Pi settings. Check `pi list` and keep one public copy. Project trust and filters may affect loading.",
      ]
    : [];
}

export function doctor() {
  const { dirs, rows, other, extra } = inventory(root, process.env.PATH, [
    process.env.BUN_INSTALL ?? "",
    ...defaultBunPrefixes(),
  ]);
  const lines = [
    runtimeInfo(),
    `Active: ${display(root)}`,
    "PATH order (absolute directories):",
    ...(rows.length ? rows : ["No pi-hand launcher found."]),
  ];
  if (other && rows.length) {
    lines.push(
      "Multiple pi-hand installations detected. Only the active copy can be updated here.",
    );
  }
  if (extra.length) {
    lines.push(
      ...extra,
      "Compare `bun pm -g bin` with your PATH before updating.",
    );
  }
  lines.push(
    ...foreignShort(),
    ...profileWarnings(
      process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi/agent"),
      join(process.cwd(), ".pi"),
    ),
  );
  tools(dirs, lines);
  return lines.join("\n");
}
function launcher(file: string, outside: boolean) {
  const target = realpathSync(file);
  const home = windows
    ? join(dirname(target), "node_modules", pkg.name)
    : dirname(dirname(target));
  if (windows ? !npmShim(target) : target !== join(home, entry)) {
    throw Error();
  }
  if (outside && layout(home) !== "Bun global") {
    return;
  }
  const info = metadata(home);
  if (info?.name !== pkg.name) {
    throw Error();
  }
  const canonical = realpathSync(home);
  return { canonical, info };
}
function scanExtensions(dir: string, sources: Set<string>) {
  try {
    const extensions = join(dir, "extensions");
    if (!lstatSync(extensions).isDirectory()) {
      return;
    }
    for (const name of readdirSync(extensions)) {
      if (/^pi-hand(?:\.[jt]s)?$/.test(name)) {
        sources.add(join(extensions, name));
      }
    }
  } catch {
    // An extensions directory is optional.
  }
}
function scanSettings(dir: string, agent: string, sources: Set<string>) {
  try {
    const file = join(dir, "settings.json");
    const stat = dir === agent ? statSync(file) : lstatSync(file);
    if (!stat.isFile() || stat.size > 256 * 1024) {
      return;
    }
    const settings = objectJSON(readFileSync(file, "utf8"));
    for (const list of [settings.packages, settings.extensions]) {
      if (!Array.isArray(list)) {
        continue;
      }
      for (const item of list) {
        addSource(item, dir, sources);
      }
    }
  } catch {
    // Missing or malformed settings are not evidence of a conflict.
  }
}
function addSource(item: unknown, dir: string, sources: Set<string>) {
  const extensions = field(item, "extensions");
  if (Array.isArray(extensions) && !extensions.length) {
    return;
  }
  const source = typeof item === "string" ? item : field(item, "source");
  if (typeof source !== "string" || /^[!-]/.test(source)) {
    return;
  }
  if (/^npm:@kriswill\/pi-hand(?:@|$)/.test(source)) {
    sources.add(pkg.name);
  } else if (
    /(?:^|[/\\])pi-hand(?:-[\w.-]+|\.git)?(?:[/\\]src[/\\]index\.ts)?[/\\]?$/.test(
      source,
    )
  ) {
    sources.add(
      resolve(
        dir,
        source
          .replace(/^~[/\\]/, () => homedir() + "/")
          .replace(/[/\\]src[/\\]index\.ts$/, ""),
      ),
    );
  }
}
const pathDirs = () =>
  (process.env.PATH ?? "").split(delimiter).filter(isAbsolute);
const find = (cmd: string, dirs: Array<string>) =>
  dirs.map((dir) => join(dir, windows ? cmd + ".exe" : cmd)).find(executable);
export function findBash(dirs = pathDirs()) {
  return (
    find("bash", dirs) ??
    (windows
      ? [
          join(
            process.env.ProgramFiles || "C:/Program Files",
            "Git/bin/bash.exe",
          ),
          join(homedir(), ".pi/agent/win-git-bash/bin/bash.exe"),
        ].find(executable)
      : undefined)
  );
}
function tools(dirs: Array<string>, lines: Array<string>) {
  const bash = findBash(dirs);
  lines.push(
    bash
      ? `Bash found: ${display(bash)}`
      : "Bash not found in standard locations. Install Bash or check Pi shellPath.",
  );
  if (devPi) {
    lines.push(`Checkout Pi (Bun): ${display(devPi)}`);
  } else if (import.meta.url.endsWith(".ts")) {
    const pi = find("pi", dirs);
    lines.push(
      pi
        ? `Host Pi: ${display(pi)} (version not checked)`
        : "Host Pi not found on PATH.",
    );
  } else {
    peers(lines);
  }
}
const pi = "@earendil-works/pi-coding-agent";
/** The library beside this pi-hand. Without a version it is missing or incomplete. */
export function peer(name: typeof pi | "@earendil-works/pi-tui" = pi) {
  const expected = pkg.devDependencies[name];
  try {
    const module = fileURLToPath(import.meta.resolve(name));
    if (!existsSync(module)) {
      throw Error();
    }
    const dist = dirname(module);
    const info = metadata(dirname(dist));
    if (
      info?.name !== name ||
      (name === pi &&
        !existsSync(
          join(dist, process.versions.bun ? "bun/cli.js" : "bundle/cli.js"),
        ))
    ) {
      throw Error();
    }
    return { version: info.version, expected };
  } catch {
    return { expected };
  }
}
function peers(lines: Array<string>) {
  for (const name of [pi, "@earendil-works/pi-tui"] as const) {
    const { version, expected } = peer(name);
    lines.push(
      version
        ? `${name}: ${version} (${version === expected ? "matches pin" : `expected ${expected}`})`
        : `${name}: missing or incomplete (expected ${expected}). Reinstall pi-hand.`,
    );
  }
}
function extraBins(bunPrefixes: Array<string>) {
  const bunDirs = windows
    ? []
    : bunPrefixes.flatMap((prefix) =>
        isAbsolute(prefix) ? [join(prefix, "bin")] : [],
      );
  return bunDirs;
}
