import {
  closeSync,
  existsSync,
  fchmodSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { bunPrefix } from "./bun-prefix.ts";
import { quotePosix } from "./platform.ts";
import { field, objectJSON } from "../src/values.ts";

// npm and Bun build Windows launchers from the published first line, so it
// names Node. With sh there, the second line picks Bun or Node when it starts.
const published = "#!/usr/bin/env node\n";
const shell = "#!/bin/sh\n";
const second = '":"; // ';

// Who installed this file? Only the updater needs Bun's prefix. Links, custom
// folders and Bun's isolated layout all keep its files beside a node_modules.
// Undefined means unknown, for example a store that several installs share.
function installer(entry: string) {
  const home = dirname(dirname(entry));
  if (
    process.platform === "win32" ||
    !existsSync(entry) || // Windows ZIP
    existsSync(join(home, "tui/main.ts")) // checkout
  ) {
    return "other";
  }
  if (bunPrefix(entry)) {
    return "bun";
  }
  if (!home.endsWith("/node_modules/@kriswill/pi-hand")) {
    return undefined;
  }
  for (let dir = home; dir !== dirname(dir); dir = dirname(dir)) {
    const owner = basename(dir) === "node_modules" ? lockOwner(dir) : undefined;
    if (owner) {
      return owner === "both" ? undefined : owner;
    }
  }
  return undefined;
}
// Beside node_modules, Bun keeps its lock and a package.json that lists us. That
// folder may also hold an unrelated project. npm keeps a lock inside a local
// node_modules; its global one is in lib and listed nowhere.
function lockOwner(modules: string) {
  const parent = dirname(modules);
  const listed = listsUs(join(parent, "package.json"));
  const bun =
    listed &&
    ["bun.lock", "bun.lockb"].some((lock) => existsSync(join(parent, lock)));
  const npm =
    existsSync(join(modules, ".package-lock.json")) ||
    (basename(parent) === "lib" && !listed);
  if (bun && npm) {
    return "both";
  }
  return bun ? "bun" : npm ? "other" : undefined;
}

function listsUs(manifest: string) {
  if (!existsSync(manifest)) {
    return false;
  }
  const { dependencies } = objectJSON(readFileSync(manifest, "utf8"));
  return field(dependencies, "@kriswill/pi-hand") !== undefined;
}

function startWithShell(entry: string) {
  const text = readFileSync(entry, "utf8");
  const first = [published, shell].find((line) =>
    text.startsWith(line + second),
  );
  if (!first) {
    return `Nothing was changed: ${JSON.stringify(entry)} does not start as expected.`;
  }
  if (first === shell) {
    return undefined;
  }
  // Bun may hard-link this file to its cache. Replace it, never write into it.
  const next = `${entry}.${process.pid}.tmp`;
  const file = openSync(next, "wx");
  try {
    writeFileSync(file, shell + text.slice(first.length));
    fchmodSync(file, statSync(entry).mode);
    renameSync(next, entry);
  } catch (error) {
    rmSync(next, { force: true });
    throw error;
  } finally {
    closeSync(file);
  }
  return undefined;
}

// bun run and PATH can pick another copy than the user means, and plain pi-hand
// may not start yet. So name the copy and how to reach Bun's global one.
const another = `If you meant Bun's global copy: bun --no-env-file --config=/dev/null "$(bun pm bin -g)/pi-hand" --setup\n`;

function trySwap(entry: string) {
  const owner = installer(entry);
  if (owner === "bun") {
    return { owner, problem: startWithShell(entry) };
  }
  const direct = `bun --no-env-file --config=/dev/null ${quotePosix(entry)}`;
  return owner
    ? { owner }
    : {
        problem: `Nothing was changed: cannot tell whether Bun installed this copy. Start it directly: ${direct}`,
      };
}
function failure(entry: string, error: unknown) {
  const code = String(field(error, "code") ?? error);
  const hint = ["EACCES", "EPERM", "EROFS"].includes(code)
    ? " Check that you can write to its folder."
    : "";
  return `Could not set up ${JSON.stringify(entry)} (${code}).${hint}`;
}

// Reports by itself, for --setup and --update. False if pi-hand still needs Node.
export function setup(entry: string) {
  let result: ReturnType<typeof trySwap>;
  try {
    result = trySwap(entry);
  } catch (error) {
    result = { problem: failure(entry, error) };
  }
  if (result.problem) {
    process.stderr.write(`${result.problem}\n`);
    process.exitCode = 1;
    return false;
  }
  // The Windows ZIP has no such file. Name its folder.
  const copy = JSON.stringify(
    existsSync(entry) ? entry : dirname(dirname(entry)),
  );
  const said =
    result.owner === "bun"
      ? `${copy} now starts with Bun, or with Node if Bun is missing.\n`
      : `Setup is not needed for ${copy}. It is only for Bun installs on Linux and macOS.\n`;
  const sure = process.platform === "win32" || bunPrefix(entry);
  process.stdout.write(said + (sure ? "" : another));
  return true;
}
