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
import { bunPrefix } from "./bun-prefix.ts";
import { isAbsolute, join } from "node:path";

// Bun links a Node entry point, so process.execPath does not identify the
// installer. Only accept a direct dependency in Bun's standard global tree.
export function bunLayout(
  root: string,
  prefix: string,
  name: string,
  version: string,
) {
  if (!isAbsolute(prefix)) return;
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
    )
      return;
    const spec = JSON.parse(readFileSync(manifest, "utf8")).dependencies?.[
      name
    ];
    if (![version, `^${version}`, `~${version}`].includes(spec)) return;
    if (
      !["bun.lock", "bun.lockb"].some(
        (file) =>
          existsSync(join(global, file)) &&
          lstatSync(join(global, file)).isFile(),
      )
    )
      return;
    if (
      ["bunfig.toml", ".npmrc", ".env"].some((file) =>
        existsSync(join(global, file)),
      )
    )
      return;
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
  )
    return;
  // Never search PATH (which may include the working project). NixOS
  // provides a system Bun separately from its per-user global packages.
  const binary = [
    join(prefix, "bin/bun"),
    "/run/current-system/sw/bin/bun",
  ].find((path) => existsSync(path));
  if (!binary) return;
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
        env: { HOME: cwd, BUN_INSTALL: prefix },
        timeout: 120000,
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}
