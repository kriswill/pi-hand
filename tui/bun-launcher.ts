import {
  chmodSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { bunPrefix } from "./bun-prefix.ts";
import { field } from "../src/values.ts";

// npm and Bun build Windows launchers from the published first line, so it
// names Node. With sh there, the second line picks Bun or Node when it starts.
const published = "#!/usr/bin/env node\n";
const shell = "#!/bin/sh\n";
const second = '":"; // ';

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
  if (process.platform === "win32" || !bunPrefix(entry)) {
    process.stdout.write(
      "Setup is not needed: this is not a standard Bun global install on Linux or macOS.\n",
    );
    return;
  }
  let problem: string | undefined;
  try {
    problem = startWithShell(entry);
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
