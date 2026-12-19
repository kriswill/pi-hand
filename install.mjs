// Run using Pi's Node runtime. No downloads, package manager or registry edits.
import {
  constants,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { findLauncher, locate, resolvePi } from "./windows/locate.mjs";

const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 22 || (major === 22 && minor < 19) || (major === 23 && minor < 6))
  throw Error("Use the Node runtime supplied with Pi (22.19+ or 24 LTS).");
if (!existsSync(join(import.meta.dirname, "tui/main.mjs")))
  throw Error("Use the extracted Windows ZIP.");
const args = process.argv.slice(2);
const opts = new Map();
while (args.length) {
  const key = args.shift(),
    value = args.shift();
  if (
    !["--destination", "--pi-root", "--launcher"].includes(key) ||
    !value ||
    opts.has(key)
  )
    throw Error(
      "Usage: node install.mjs [--destination NEW_FOLDER] [--pi-root PI_PACKAGE_FOLDER]",
    );
  opts.set(key, value);
}
const source = opts.has("--pi-root")
  ? { root: resolve(opts.get("--pi-root")) }
  : locate(opts.get("--launcher") || findLauncher(process.env.PATH || ""));
const pi = resolvePi(source);
console.log(`Using Pi ${pi.version}: ${pi.root}`);
const dest = resolve(
  opts.get("--destination") ?? join(process.env.LOCALAPPDATA, "pi-hand"),
);
if (process.platform === "win32" && !/^[A-Za-z]:\\/.test(dest))
  throw Error("Choose a new local folder.");
const files = readFileSync(
  join(import.meta.dirname, "windows/payload.txt"),
  "utf8",
)
  .trim()
  .split(/\r?\n/);
if (
  files.some(
    (f) => !/^[a-zA-Z0-9_-][a-zA-Z0-9_./-]*$/.test(f) || f.includes(".."),
  )
)
  throw Error("Invalid payload.");
// No recursive creation here: an existing install must remain untouched.
mkdirSync(dest);
for (const file of files) {
  const target = join(dest, file);
  mkdirSync(dirname(target), { recursive: true });
  copyFileSync(
    join(import.meta.dirname, file),
    target,
    constants.COPYFILE_EXCL,
  );
}
writeFileSync(join(dest, "windows/runtime.json"), JSON.stringify(source), {
  flag: "wx",
});
writeFileSync(join(dest, "windows/node.txt"), process.execPath, { flag: "wx" });
execFileSync(process.execPath, [join(dest, "windows/start.mjs"), "--version"], {
  stdio: "inherit",
});
console.log(`Installed in ${dest}. Try --self-test or --demo.`);
