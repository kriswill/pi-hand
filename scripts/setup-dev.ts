// Local developer install, separate from Bun's global packages and the Pi profile.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { host, nativeBuild } from "./native-targets.mjs";
import pkg from "../package.json" with { type: "json" };

const root = resolve(import.meta.dir, "..");
const home = homedir();
const prefix = join(home, ".local/share/pi-hand-dev");
const bin = join(home, ".local/bin/pi-hand-dev");
const modules = join(prefix, "node_modules");
const script = `#!/usr/bin/env sh
exec bun "$HOME/.local/share/pi-hand-dev/node_modules/.bin/pi-hand" "$@"
`;
const native = `${pkg.name}-${host}`;
const marker = ".pi-hand-dev";
const signature = "pi-hand setup-dev v1\n";
const stat = (file: string) => lstatSync(file, { throwIfNoEntry: false });

function run(cwd: string, ...args: string[]) {
  execFileSync(process.execPath, args, { cwd, stdio: "inherit" });
}

function install() {
  assert(process.platform !== "win32", "setup-dev requires Linux or macOS");
  process.chdir(root);
  const { dest } = nativeBuild("full", host);
  const launcher = stat(bin);
  if (launcher)
    assert(
      launcher.isFile() && readFileSync(bin, "utf8") === script,
      `Refusing to replace ${bin}`,
    );
  if (stat(prefix))
    assert(stat(prefix)?.isDirectory(), `Expected a directory: ${prefix}`);
  const previous = stat(modules);
  if (previous)
    assert(previous.isDirectory(), `Expected a directory: ${modules}`);
  const stamp = join(modules, marker);
  const managed = previous && stat(stamp);
  if (managed)
    assert(
      managed.isFile() && readFileSync(stamp, "utf8") === signature,
      `Unrecognized marker: ${stamp}`,
    );
  const manual = previous && !managed;
  const backup = join(prefix, manual ? "node_modules.manual" : ".previous");
  assert(
    !stat(backup),
    `Existing backup: ${backup}. If an upgrade was interrupted and ${modules} is missing, restore the backup there before retrying.`,
  );
  if (manual) {
    // Keep the original two-tarball manual install intact as a one-time backup.
    const manifest = JSON.parse(
      readFileSync(join(prefix, "package.json"), "utf8"),
    );
    assert(
      manifest.private &&
        manifest.dependencies?.[pkg.name] &&
        manifest.dependencies[native] &&
        Object.keys(manifest.dependencies).length === 2,
      `Unrecognized installation or existing backup in ${prefix}`,
    );
  }
  run(root, "install", "--frozen-lockfile", "--ignore-scripts");
  run(root, "run", "pack:npm", "full");
  mkdirSync(prefix, { recursive: true });
  mkdirSync(join(home, ".local/bin"), { recursive: true });
  const stage = mkdtempSync(join(prefix, ".build-"));
  const next = join(stage, "node_modules");
  try {
    // Unique paths avoid same-version tarball caching across successive builds.
    const archives = ["pi-hand", host].map((id) => {
      const file = `${id}.tgz`;
      copyFileSync(join(dest, file), join(stage, file));
      return join(stage, file);
    });
    writeFileSync(join(stage, "package.json"), '{"private":true}\n');
    // Do not let a published optional binary shadow our locally built one.
    run(stage, "add", "--ignore-scripts", "--omit", "optional", ...archives);
    assert(
      !stat(join(next, pkg.name, "node_modules", native)),
      "Unexpected nested native package",
    );
    const output = execFileSync(
      process.execPath,
      [join(next, ".bin/pi-hand"), "--self-test"],
      { cwd: stage, encoding: "utf8", timeout: 90000 },
    );
    console.log(output.trim());
    assert.match(output, /Native frontend RPC check passed\./);
    writeFileSync(join(next, marker), signature, { flag: "wx" });
    if (!launcher) writeFileSync(bin, script, { mode: 0o755, flag: "wx" });
    if (previous) renameSync(modules, backup);
    try {
      renameSync(next, modules);
    } catch (error) {
      if (previous) renameSync(backup, modules);
      throw error;
    }
    if (managed) rmSync(backup, { recursive: true });
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
  console.log(`Installed ${host} from ${root}\nRun: pi-hand-dev (${bin})`);
  if (manual) console.log(`Previous manual install saved in ${backup}`);
}

install();
