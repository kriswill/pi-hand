import { objectJSON, isRecord } from "../src/values.ts";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { bunPrefix, bunBinary } from "./bun-prefix.ts";
import { isAbsolute, join } from "node:path";

// Bun links a Node entry point, so process.execPath does not identify the
// installer. Only accept a direct dependency in Bun's standard global tree.
export function bunLayout(
  root: string,
  prefix: string,
  name: string,
  version: string,
) {
  if (!isAbsolute(prefix)) {
    return;
  }
  const global = join(prefix, "install/global");
  const pkg = join(global, "node_modules", name);
  const manifest = join(global, "package.json");
  const launcher = join(prefix, "bin/pi-hand");
  const entry = join(pkg, "bin/pi-hand.mjs");
  try {
    if (
      realpathSync(root) !== pkg ||
      realpathSync(launcher) !== entry ||
      !lstatSync(launcher).isSymbolicLink() ||
      !lstatSync(manifest).isFile() ||
      !lstatSync(entry).isFile() ||
      realpathSync(manifest) !== manifest ||
      realpathSync(join(prefix, "bin")) !== join(prefix, "bin")
    ) {
      return;
    }
    if (!directDependency(manifest, name, version)) {
      return;
    }
    if (!standardConfig(global)) {
      return;
    }
    return global;
  } catch {
    return;
  }
}

export function bunInstallation(root: string, name: string, version: string) {
  const prefix = bunPrefix(join(root, "bin/pi-hand.mjs"));
  if (
    process.platform === "win32" ||
    !prefix ||
    !bunLayout(root, prefix, name, version)
  ) {
    return;
  }
  const binary = bunBinary(prefix);
  if (!binary) {
    return;
  }
  return { manager: "bun" as const, prefix, binary: realpathSync(binary) };
}

export function bunInstall(prefix: string, binary: string, target: string) {
  // Ignore the calling project's registry, dotenv, scripts and preload hooks.
  // Keep only the verified global destination; use public npm without auth.
  const cwd = mkdtempSync(join(tmpdir(), "pi-hand-bun-"));
  try {
    execFileSync(
      binary,
      [
        "add",
        "--global",
        "--exact",
        "--ignore-scripts",
        "--registry=https://registry.npmjs.org/",
        target,
      ],
      {
        cwd,
        encoding: "utf8",
        env: { HOME: cwd, BUN_INSTALL: prefix },
        timeout: 120_000,
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

function directDependency(file: string, name: string, version: string) {
  const { dependencies } = objectJSON(readFileSync(file, "utf8"));
  if (!isRecord(dependencies) || Array.isArray(dependencies)) {
    return false;
  }
  const spec = dependencies[name];
  return (
    typeof spec === "string" &&
    [version, `^${version}`, `~${version}`].includes(spec)
  );
}
function standardConfig(global: string) {
  if (
    !["bun.lock", "bun.lockb"].some(
      (file) =>
        existsSync(join(global, file)) &&
        lstatSync(join(global, file)).isFile(),
    )
  ) {
    return;
  }
  if (
    ["bunfig.toml", ".npmrc", ".env"].some((file) =>
      existsSync(join(global, file)),
    )
  ) {
    return;
  }
  return true;
}
