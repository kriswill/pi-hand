// Run with Bun. Build only first-party code into the frontend. Pi stays on
// disk beside the public package so its loaders, themes and WASM still work.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  statSync,
  openSync,
  closeSync,
  readSync,
  copyFileSync,
  mkdtempSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { runtime } from "./bun-runtime.mjs";
import { nativeBuild } from "./native-targets.mjs";
import { matchesTarget } from "../bin/native.mjs";
import pkg from "../package.json" with { type: "json" };

const [mode, selection] = process.argv.slice(2);
const { dest, targets, release, flavor } = nativeBuild(mode, selection);
assert.equal(
  `bun@${Bun.version}`,
  pkg.packageManager,
  "Use the pinned Bun compiler",
);
// Reusing a distro-patched host Bun can embed a machine-specific dynamic
// loader. Check the interpreter in the first ELF page before packaging.
function checkLinuxLoader(binary, cpu) {
  const loader =
    cpu === "x64"
      ? "/lib64/ld-linux-x86-64.so.2"
      : "/lib/ld-linux-aarch64.so.1";
  const fd = openSync(binary, "r");
  try {
    const page = Buffer.alloc(4096);
    readSync(fd, page);
    assert(
      page.includes(`\0${loader}\0`),
      `Expected ${loader}; build with stock Bun`,
    );
  } finally {
    closeSync(fd);
  }
}
const stage = mkdtempSync(join(dest, ".native-"));
try {
  const result = await Bun.build({
    entrypoints: ["tui/native.ts"],
    target: "bun",
    outdir: stage,
    define: { PI_HAND_COMPILED: "true" },
    plugins: [
      {
        name: "installed Pi peers",
        setup(build) {
          build.onResolve(
            { filter: /^@earendil-works\/(pi-tui|pi-coding-agent)$/ },
            ({ path }) => ({ path, namespace: "peer" }),
          );
          build.onLoad({ filter: /.*/, namespace: "peer" }, ({ path }) => ({
            loader: "js",
            resolveDir: process.cwd(),
            contents: `
        import {createRequire} from 'node:module';
        import {${path.endsWith("pi-tui") ? "peerTui" : "peerAgent"} as entry} from './tui/layout.ts';
        module.exports = createRequire(entry)(entry);`,
          }));
        },
      },
    ],
  });
  if (!result.success)
    throw new AggregateError(result.logs, "Native frontend bundle failed");
  for (const target of targets) {
    const [os, cpu] = target.split("-");
    const compiler = `bun-${os === "win32" ? "windows" : os}-${cpu}${cpu === "x64" ? "-baseline" : ""}`;
    const name = `${pkg.name}-${target}`;
    const file = os === "win32" ? "pi-hand.exe" : "pi-hand";
    const binary = join(stage, file);
    // Always compile from the same portable JS bundle. A separate stage per
    // executable isn't needed: the manifest allowlist includes just this file.
    rmSync(binary, { force: true });
    execFileSync(
      process.execPath,
      [
        "build",
        "--compile",
        `--target=${compiler}`,
        "--no-compile-autoload-dotenv",
        "--no-compile-autoload-bunfig",
        "--compile-autoload-package-json",
        ...(release
          ? [`--compile-executable-path=${await runtime(stage, compiler)}`]
          : []),
        ...(flavor === "trim" ? ["--trim"] : []),
        join(stage, "native.js"),
        `--outfile=${binary}`,
      ],
      { stdio: "inherit" },
    );
    assert(
      matchesTarget(binary, os, cpu),
      `Unexpected executable format for ${target}`,
    );
    if (os === "linux") checkLinuxLoader(binary, cpu);
    const notices = ["LICENSE.md", "THIRD_PARTY_NOTICES.md", "BUN-LICENSE.md"];
    const manifest = {
      name,
      version: pkg.version,
      os: [os],
      cpu: [cpu],
      repository: pkg.repository,
      license: "SEE LICENSE IN THIRD_PARTY_NOTICES.md",
      ...(release ? {} : { private: true }),
      piHandNative: { flavor, bytes: statSync(binary).size, bun: Bun.version },
      ...(os === "linux" ? { libc: ["glibc"] } : {}),
      files: [file, "native.js", ...notices],
    };
    for (const notice of notices) copyFileSync(notice, join(stage, notice));
    writeFileSync(
      join(stage, "package.json"),
      JSON.stringify(manifest, null, 2),
    );
    const [packed] = JSON.parse(
      execFileSync("npm", ["pack", "--ignore-scripts", "--json"], {
        cwd: stage,
      }),
    );
    assert.deepEqual(
      packed.files.map((f) => f.path).sort(),
      [...manifest.files, "package.json"].sort(),
    );
    renameSync(join(stage, packed.filename), join(dest, `${target}.tgz`));
    console.log(`${name} (${mode}): ${packed.size} packed bytes`);
  }
} finally {
  rmSync(stage, { recursive: true, force: true });
}
