// Independently enumerate the inputs, even in a source archive without Git.
import {
  lstatSync,
  readFileSync,
  readdirSync,
  copyFileSync,
  mkdirSync,
} from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";

export function runtimeFiles(root = process.cwd()) {
  const files = [
    "LICENSE.md",
    "README.md",
    "THIRD_PARTY_NOTICES.md",
    "bun.lock",
    "media/pi-hand-icon-256.png",
    "package.json",
    "pi-hand",
    "tests/assets/checks.png",
    "tests/assets/footer.png",
    "tests/fixture.ts",
    "tests/node-loopback.ts",
  ];
  const suffixes = { docs: ".md", src: ".ts", tui: ".ts", wasm: ".wasm" };
  for (const [directory, suffix] of Object.entries(suffixes)) {
    for (const path of readdirSync(join(root, directory), {
      recursive: true,
    })) {
      if (path.endsWith(suffix) || path === "hand.wasm") {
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

// Each runs by itself: a program, or a thread of one.
const wasmBundles = ["client", "draw", "providers", "updates", "work"].map(
  (name) => `tui/wasm-${name}`,
);
// complete.ts answers Tab without Pi, and loads the next one only for sessions.
const commonBundles = [
  "tui/main",
  "tui/words",
  "tui/complete",
  "tui/complete-sessions",
  "tests/native-rpc",
];
const licenses = ["LICENSE.md", "THIRD_PARTY_NOTICES.md"];
// npm installs this dependency. The Windows ZIP has no installer for it and
// takes only Pi's libraries from Pi, so it carries the package's runtime files.
export const vendored = [
  "LICENSE",
  "package.json",
  ...[
    "date.js",
    "error.js",
    "extract.js",
    "index.cjs",
    "index.js",
    "parse.js",
    "primitive.js",
    "stringify.js",
    "struct.js",
    "util.js",
  ].map((file) => `dist/${file}`),
].map((file) => `node_modules/smol-toml/${file}`);
/** @param {string[]} files */
export function layout(target, files) {
  if (target === "source") {
    return { files, aliases: [], bundles: [] };
  }
  const shared = files.filter(
    (f) =>
      f.startsWith("src/") ||
      f.startsWith("tests/assets/") ||
      f.startsWith("media/") ||
      f === "tui/hand.wasm",
  );
  if (target === "windows") {
    return {
      files: [
        ...shared,
        ...licenses,
        "package.json",
        ...files.filter((f) => f.startsWith("wasm/")),
        "windows/locate.mjs",
        "windows/resolve.mjs",
        "windows/start.mjs",
        "pi-hand.ps1",
        ...vendored,
      ],
      aliases: [["docs/WINDOWS.md", "README.md"]],
      bundles: [...commonBundles, ...wasmBundles],
    };
  }
  if (target === "npm") {
    return {
      files: [
        ...shared,
        ...licenses,
        "bin/pi-hand.mjs",
        "README.md",
        ...files.filter((f) => f.startsWith("docs/") || f.startsWith("wasm/")),
      ],
      aliases: [],
      bundles: [
        ...commonBundles,
        "tui/completions",
        "tui/doctor",
        "tui/bun-prefix",
        "tui/bun-launcher",
        "tui/herdr",
        ...wasmBundles,
      ],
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
// Additional tracked developer inputs, never included in an installed runtime.
export const archiveExtras = [
  "AGENTS.md",
  "bin/pi-hand.mjs",
  "scripts/pack-npm.mjs",
  "scripts/runtime.mjs",
  "start.ts",
  "blood-toolchain.json",
  "package.lock",
  "workspace.blood",
  "blood/*",
  "blood/*/*.blood",
  "devenv.*",
  "scripts/blood-build.ts",
  "scripts/blood-update.ts",
  "bunfig.toml",
  "scripts/worktree.ts",
  "scripts/worktree-config.ts",
  "dev/*.ts",
  "scripts/dev-profile.ts",
  "scripts/dev-wasm.ts",
  "scripts/dev-builds.ts",
  "scripts/dev-windows.ts",
  "scripts/bun-bin/pi",
  "scripts/check-npm.sh",
  "scripts/check-lifecycle.mjs",
  "scripts/check-upstream.sh",
  "scripts/ci.sh",
  "scripts/qualified-run.sh",
  "scripts/nightly.ts",
  "scripts/release/*.ts",
  "scripts/release/report.html.in",
  "scripts/verify-npm.sh",
  "install.sh",
  "tsconfig.json",
  "oxlint.config.ts",
  "lint-baseline.txt",
  "scripts/lint.ts",
  "scripts/pre-commit.ts",
  "tests/*.ts",
  "tests/completions.ps1",
  // A saved session. The archive refuses the name *.jsonl.
  "tests/assets/saved-edits.txt",
  "tests/assets/saved-edits.json",
  "tests/release-ci.sh",
  "tests/lint.sh",
  "tests/installed-update.sh",
  "tests/bun-launcher.sh",
  "tests/installed-login.sh",
  "scripts/package.sh",
  "scripts/check-release.sh",
  "scripts/runtime.files",
  "install.ps1",
  "install.mjs",
  "pi-hand.ps1",
  "scripts/windows.sh",
  "scripts/check-windows.sh",
  "windows/locate.mjs",
  "windows/resolve.mjs",
  "windows/start.mjs",
];
if (import.meta.main) {
  const files = runtimeFiles();
  const [, , target, dest] = process.argv;
  if (target === "archive") {
    process.stdout.write(
      [...layout("source", files).files, ...archiveExtras].join("\n") + "\n",
    );
  } else if (target) {
    stageRuntime(layout(target, files), dest);
  }
}
