import { objectJSON, isRecord } from "../src/values.ts";
// Local developer install, separate from Bun's global packages and the Pi profile.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  rmdirSync,
  readdirSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { devLauncher } from "./dev-launcher.ts";
import pkg from "../package.json" with { type: "json" };

const root = resolve(import.meta.dir, "..");
const home = homedir();
const prefix = join(home, ".local/share/pi-hand-dev");
const windows = process.platform === "win32";
const bin = join(
  home,
  ".local/bin",
  windows ? "pi-hand-dev.cmd" : "pi-hand-dev",
);
const modules = join(prefix, "node_modules");
const script = windows
  ? '@echo off\r\nbun.exe "%~dp0..\\share\\pi-hand-dev\\node_modules\\.bin\\pi-hand-dev.mjs" %*\r\n'
  : `#!/usr/bin/env sh
exec bun "$HOME/.local/share/pi-hand-dev/node_modules/.bin/pi-hand" "$@"
`;

const marker = ".pi-hand-dev";
const signature = "pi-hand setup-dev v1\n";
const stat = (file: string) => lstatSync(file, { throwIfNoEntry: false });

const saved = join(prefix, "node_modules.manual");
const displaced = join(prefix, ".previous");

function inspect() {
  const launcher = stat(bin);
  if (launcher) {
    assert(
      launcher.isFile() && readFileSync(bin, "utf8") === script,
      `Refusing to replace ${bin}`,
    );
  }
  if (stat(prefix)) {
    assert(stat(prefix)?.isDirectory(), `Expected a directory: ${prefix}`);
  }
  const previous = stat(modules);
  if (previous) {
    assert(previous.isDirectory(), `Expected a directory: ${modules}`);
  }
  const stamp = join(modules, marker);
  const managed = previous && stat(stamp);
  if (managed) {
    assert(
      managed.isFile() && readFileSync(stamp, "utf8") === signature,
      `Unrecognized marker: ${stamp}`,
    );
  }
  assert(
    !stat(displaced),
    `Interrupted operation: inspect ${displaced} and move it aside before retrying. It may be partially deleted.`,
  );
  const original = stat(saved);
  if (original) {
    assert(
      original.isDirectory() && managed,
      `Unexpected backup: ${saved}. If ${modules} is missing, restore the manual backup there before retrying.`,
    );
  }
  return { launcher, previous, managed, original };
}

function remove() {
  const { launcher, managed, original } = inspect();
  // inspect() accepts only our exact launcher. Remove it before changing the
  // tree so a read-only bin directory cannot strand a displaced install.
  if (launcher) {
    unlinkSync(bin);
  }
  if (!managed) {
    console.log(
      launcher
        ? "Removed leftover pi-hand-dev launcher."
        : "No managed pi-hand-dev installation to remove.",
    );
    return;
  }
  // Move aside exactly the marked tree, never the entire development prefix.
  renameSync(modules, displaced);
  try {
    if (original) {
      renameSync(saved, modules);
    }
  } catch (error) {
    renameSync(displaced, modules);
    throw error;
  }
  rmSync(displaced, { recursive: true });
  if (!readdirSync(prefix).length) {
    rmdirSync(prefix);
  }
  console.log("Removed pi-hand-dev.");
  if (original) {
    console.log(`Restored manual install at ${modules}`);
  }
}

function checkManual() {
  // Keep the original two-tarball manual install intact as a one-time backup.
  const legacyNative = `${pkg.name}-${process.platform}-${process.arch}`;
  const manifest = objectJSON(
    readFileSync(join(prefix, "package.json"), "utf8"),
  );
  assert(
    manifest.private &&
      isRecord(manifest.dependencies) &&
      !Array.isArray(manifest.dependencies) &&
      manifest.dependencies?.[pkg.name] &&
      manifest.dependencies[legacyNative] &&
      Object.keys(manifest.dependencies).length === 2,
    `Unrecognized installation or existing backup in ${prefix}`,
  );
}
function install() {
  const { launcher, previous, managed } = inspect();
  const manual = previous && !managed;
  const backup = manual ? saved : displaced;
  if (manual) {
    checkManual();
  }
  execFileSync(
    process.execPath,
    ["install", "--frozen-lockfile", "--ignore-scripts"],
    {
      cwd: root,
      stdio: "inherit",
    },
  );
  mkdirSync(prefix, { recursive: true });
  mkdirSync(join(home, ".local/bin"), { recursive: true });
  const stage = mkdtempSync(join(prefix, ".build-"));
  const next = join(stage, "node_modules");
  try {
    const entry = devLauncher(next, root);
    // The RPC probe is a separate entry, so check that the frontend loads too.
    const probe = (flag: string) =>
      execFileSync(process.execPath, [entry, flag], {
        cwd: stage,
        encoding: "utf8",
        timeout: 90_000,
      });
    assert.equal(probe("--version").trim(), `pi-hand ${pkg.version}`);
    const output = probe("--self-test");
    console.log(output.trim());
    assert.match(output, /session resume without replay, no-tools passed\./);
    writeFileSync(join(next, marker), signature, { flag: "wx" });
    if (!launcher) {
      writeFileSync(bin, script, { mode: 0o755, flag: "wx" });
    }
    if (previous) {
      renameSync(modules, backup);
    }
    try {
      renameSync(next, modules);
    } catch (error) {
      if (previous) {
        renameSync(backup, modules);
      }
      throw error;
    }
    if (managed) {
      rmSync(backup, { recursive: true });
    }
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
  console.log(`Live checkout: ${root}\nRun: pi-hand-dev\nLauncher: ${bin}`);
  if (manual) {
    console.log(`Previous manual install saved in ${backup}`);
  }
}

process.chdir(root);
const args = process.argv.slice(2);
if (!args.length) {
  install();
} else if (args.length === 1 && args[0] === "--remove") {
  remove();
} else {
  throw Error("Use bun run setup-dev or bun run remove-dev");
}
