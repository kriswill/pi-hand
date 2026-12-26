import {
  chmodSync,
  existsSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { bunPrefix } from "./bun-prefix.ts";
import { quotePosix } from "./platform.ts";
import { field } from "../src/values.ts";

// npm and Bun build Windows launchers from the published first line, so it
// names Node. With sh there, the second line picks Bun or Node when it starts.
const published = "#!/usr/bin/env node\n";
const shell = "#!/bin/sh\n";
const second = '":"; // ';

// Who installed this file? Only the updater needs Bun's prefix. Links, custom
// folders and Bun's isolated layout all keep its lock beside a node_modules.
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
// npm leaves its own lock inside a local node_modules. Its global one is in lib,
// without the package.json that Bun always writes beside node_modules.
function lockOwner(modules: string) {
  const parent = dirname(modules);
  const bun = ["bun.lock", "bun.lockb"].some((lock) =>
    existsSync(join(parent, lock)),
  );
  const npm =
    existsSync(join(modules, ".package-lock.json")) ||
    (basename(parent) === "lib" && !existsSync(join(parent, "package.json")));
  if (bun && npm) {
    return "both";
  }
  return bun ? "bun" : npm ? "other" : undefined;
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
  try {
    writeFileSync(next, shell + text.slice(first.length), { flag: "wx" });
    chmodSync(next, statSync(entry).mode);
    renameSync(next, entry);
  } finally {
    rmSync(next, { force: true });
  }
  return undefined;
}

// Reports by itself: --setup and --update both end with this message.
export function setup(entry: string) {
  const owner = installer(entry);
  if (owner === "other") {
    process.stdout.write(
      "Setup is not needed here. It is only for Bun installs on Linux and macOS.\n",
    );
    return;
  }
  let problem: string | undefined;
  try {
    problem = owner
      ? startWithShell(entry)
      : `Nothing was changed: cannot tell whether Bun installed this copy. Start it directly: bun --no-env-file --config=/dev/null ${quotePosix(entry)}`;
  } catch (error) {
    problem = `Could not replace ${JSON.stringify(entry)} (${String(field(error, "code"))}). Check that you can write to its folder.`;
  }
  if (problem) {
    process.stderr.write(`${problem}\n`);
    process.exitCode = 1;
    return;
  }
  process.stdout.write(
    "pi-hand now starts with Bun, or with Node if Bun is missing.\n",
  );
}
