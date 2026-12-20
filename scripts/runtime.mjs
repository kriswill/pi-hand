// Independently enumerate the inputs, even in a source archive without Git.
import { lstatSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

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
if (import.meta.main) {
  runtimeFiles();
}
