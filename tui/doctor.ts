import { root } from "./layout.ts";
import { createHash } from "node:crypto";
import {
  accessSync,
  constants,
  existsSync,
  lstatSync,
  readFileSync,
  realpathSync,
  statSync,
} from "node:fs";
import { fileURLToPath } from "node:url";
import { homedir } from "node:os";
import { delimiter, dirname, isAbsolute, join } from "node:path";
import pkg from "../package.json" with { type: "json" };

const windows = process.platform === "win32";
const entry = "bin/pi-hand.mjs";
const runtime = process.versions.bun
  ? `Bun ${process.versions.bun}`
  : `Node ${process.versions.node}`;
const display = (path: string) =>
  JSON.stringify(path).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "?");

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
  if (path.endsWith("/install/global/node_modules/@kriswill/pi-hand"))
    return "Bun global";
  if (
    path.endsWith("/lib/node_modules/@kriswill/pi-hand") ||
    (windows && path.endsWith("/node_modules/@kriswill/pi-hand"))
  )
    return "npm layout";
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
  if (!stat.isFile() || stat.size > 128 * 1024) return;
  const { name, version } = JSON.parse(readFileSync(file, "utf8"));
  if (typeof version === "string" && /^[0-9a-z.+-]{1,48}$/i.test(version))
    return { name, version };
}

// Only report PATH candidates. Never import them or use them to choose an updater.
export function inventory(active = root, path = process.env.PATH ?? "") {
  const dirs = path.split(delimiter).filter(isAbsolute);
  const rows: string[] = [];
  const seen = new Set<string>();
  for (const dir of dirs) {
    const file = join(dir, windows ? "pi-hand.cmd" : "pi-hand");
    if (!executable(file)) continue;
    try {
      const target = realpathSync(file);
      const home = windows
        ? join(dirname(target), "node_modules", pkg.name)
        : dirname(dirname(target));
      if (windows ? !npmShim(target) : target !== join(home, entry))
        throw Error();
      const info = metadata(home);
      if (info?.name !== pkg.name) throw Error();
      const canonical = realpathSync(home);
      if (seen.has(canonical)) continue;
      seen.add(canonical);
      rows.push(
        `${canonical === active ? "active · " : ""}${layout(canonical)} ${info.version} · ${display(file)}`,
      );
    } catch {
      rows.push(`unverified launcher · ${display(file)}`);
    }
  }
  const other = [...seen].some((dir) => dir !== active);
  return { dirs, rows, other };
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

export function doctor() {
  const { dirs, rows, other } = inventory();
  const lines = [
    runtimeInfo(),
    `Active: ${display(root)}`,
    "PATH order (absolute directories):",
    ...(rows.length ? rows : ["No pi-hand launcher found."]),
  ];
  if (other)
    lines.push(
      "Multiple pi-hand installations detected. Only the active copy can be updated here.",
    );
  const find = (cmd: string) =>
    dirs.map((dir) => join(dir, windows ? cmd + ".exe" : cmd)).find(executable);
  const bash =
    find("bash") ??
    (windows
      ? [
          join(
            process.env.ProgramFiles || "C:/Program Files",
            "Git/bin/bash.exe",
          ),
          join(homedir(), ".pi/agent/win-git-bash/bin/bash.exe"),
        ].find(executable)
      : undefined);
  lines.push(
    bash
      ? `Bash found: ${display(bash)}`
      : "Bash not found in standard locations. Install Bash or check Pi shellPath.",
  );
  if (import.meta.url.endsWith(".ts")) {
    const pi = find("pi");
    lines.push(
      pi
        ? `Host Pi: ${display(pi)} (version not checked)`
        : "Host Pi not found on PATH.",
    );
  } else {
    for (const name of [
      "@earendil-works/pi-coding-agent",
      "@earendil-works/pi-tui",
    ] as const) {
      const expected = pkg.devDependencies[name];
      try {
        const module = fileURLToPath(import.meta.resolve(name));
        if (!existsSync(module)) throw Error();
        const dist = dirname(module);
        const info = metadata(dirname(dist));
        if (
          info?.name !== name ||
          (name.endsWith("coding-agent") &&
            !existsSync(
              join(dist, process.versions.bun ? "bun/cli.js" : "bundle/cli.js"),
            ))
        )
          throw Error();
        lines.push(
          `${name}: ${info.version} (${info.version === expected ? "matches pin" : `expected ${expected}`})`,
        );
      } catch {
        lines.push(
          `${name}: missing or incomplete (expected ${expected}). Reinstall pi-hand.`,
        );
      }
    }
  }
  return lines.join("\n");
}
