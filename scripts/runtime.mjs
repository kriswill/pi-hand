// Independently enumerate the inputs, even in a source archive without Git.
import { lstatSync, readFileSync, readdirSync } from "node:fs";
import { copyFileSync, mkdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";

export function runtimeFiles(root = process.cwd()) {
  const files = [
    "LICENSE.md",
    "README.md",
    "THIRD_PARTY_NOTICES.md",
    "bun.lock",
    "package.json",
    "pi-hand",
    "tests/assets/checks.png",
    "tests/assets/footer.png",
    "tests/fixture.ts",
    "tests/node-loopback.ts",
  ];
  for (const directory of ["docs", "src", "tui"]) {
    const suffix = directory === "docs" ? ".md" : ".ts";
    for (const path of readdirSync(join(root, directory), {
      recursive: true,
    })) {
      if (path.endsWith(suffix)) {
        files.push(`${directory}/${path.replaceAll("\\", "/")}`);
      }
    }
  }
  files.sort();
  const manifest = readFileSync(
    join(root, "scripts/runtime.files"),
    "utf8",
  ).replaceAll("\r\n", "\n");
  if (manifest !== files.join("\n") + "\n") {
    const listed = manifest.split("\n");
    const missing = files.filter((file) => !listed.includes(file));
    const extra = listed.filter((file) => file && !files.includes(file));
    throw Error(
      `Expected sorted, unique scripts/runtime.files. Missing: ${missing.join(", ")}. Unexpected: ${extra.join(", ")}.`,
    );
  }
  for (const file of files) {
    if (!lstatSync(join(root, file)).isFile()) {
      throw Error(`Expected regular runtime file: ${file}`);
    }
  }
  return files;
}

const commonBundles = ["tui/main", "tests/native-rpc"];
const licenses = ["LICENSE.md", "THIRD_PARTY_NOTICES.md"];
/** @param {string[]} files */
export function layout(target, files) {
  if (target === "source") {
    return { files, aliases: [], bundles: [] };
  }
  const shared = files.filter(
    (f) => f.startsWith("src/") || f.startsWith("tests/assets/"),
  );
  if (target === "windows") {
    return {
      files: [
        ...shared,
        ...licenses,
        "package.json",
        "windows/locate.mjs",
        "windows/start.mjs",
        "pi-hand.ps1",
      ],
      aliases: [["docs/WINDOWS.md", "README.md"]],
      bundles: commonBundles,
    };
  }
  if (target === "npm") {
    return {
      files: [
        ...shared,
        ...licenses,
        "bin/pi-hand.mjs",
        "README.md",
        ...files.filter((f) => f.startsWith("docs/")),
      ],
      aliases: [],
      bundles: [...commonBundles, "tui/doctor", "tui/bun-prefix"],
    };
  }
  throw Error("Unknown runtime layout");
}
function path(root, file) {
  if (!/^[a-zA-Z0-9_-][a-zA-Z0-9_./-]*$/.test(file) || file.includes("..")) {
    throw Error("Invalid runtime path");
  }
  return join(root, file);
}
export function stageRuntime(plan, dest, root = process.cwd()) {
  /** @type {string[]} */
  const written = [];
  function destination(file) {
    const out = path(dest, file);
    mkdirSync(dirname(out), { recursive: true });
    written.push(file);
    return out;
  }
  function copy(file, name = file) {
    const from = path(root, file);
    if (!lstatSync(from).isFile()) {
      throw Error("Not a regular file: " + file);
    }
    copyFileSync(from, destination(name));
  }
  for (const file of plan.files) {
    copy(file);
  }
  for (const [file, name] of plan.aliases) {
    copy(file, name);
  }
  for (const entry of plan.bundles) {
    const out = destination(`${entry}.mjs`);
    execFileSync("bun", [
      "build",
      path(root, `${entry}.ts`),
      "--target=node",
      "--format=esm",
      "--packages=external",
      `--outfile=${out}`,
    ]);
  }
  return written;
}
if (import.meta.main) {
  const files = runtimeFiles();
  const [, , target, dest] = process.argv;
  if (target) {
    stageRuntime(layout(target, files), dest);
  }
}
