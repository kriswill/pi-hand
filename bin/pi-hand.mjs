#!/usr/bin/env node
// npm generates its Windows shims from this shebang. For Bun global installs
// hand off before loading Pi, including for --demo, --self-test and --update.
import { fileURLToPath } from "node:url";
import {
  accessSync,
  constants,
  existsSync,
  readFileSync,
  realpathSync,
  statSync,
} from "node:fs";
import { homedir } from "node:os";
import { createRequire } from "node:module";
import { dirname, isAbsolute, join, sep } from "node:path";
import { spawnSync } from "node:child_process";

const prefix = process.env.BUN_INSTALL || join(homedir(), ".bun");
const global = join(prefix, "install/global");
const file = fileURLToPath(import.meta.url);
if (
  !process.versions.bun &&
  isAbsolute(prefix) &&
  file === join(global, "node_modules/@kriswill/pi-hand/bin/pi-hand.mjs") &&
  ["bun.lock", "bun.lockb"].some((lock) => existsSync(join(global, lock)))
) {
  const win = process.platform === "win32";
  const binary = [
    join(prefix, win ? "bin/bun.exe" : "bin/bun"),
    ...(win ? [] : ["/run/current-system/sw/bin/bun"]),
  ].find((p) => existsSync(p));
  if (!binary)
    throw Error(
      "Bun global install: run with Bun directly or check BUN_INSTALL.",
    );
  const bun = realpathSync(binary);
  const args = [
    "--no-env-file",
    `--config=${win ? "NUL" : "/dev/null"}`,
    file,
    ...process.argv.slice(2),
  ];
  if (!win && process.execve) process.execve(bun, [bun, ...args], process.env);
  const child = spawnSync(bun, args, { stdio: "inherit" });
  if (child.error) throw child.error;
  process.exit(child.status ?? 1);
}

// Diagnose incomplete installs before importing either Pi peer.
if (process.argv.length === 3 && process.argv[2] === "--doctor") {
  const { doctor } = await import("../tui/doctor.mjs");
  console.log(doctor());
} else {
  // Resolve Pi beside this package, never via the caller's cwd.
  const cli = fileURLToPath(
    new URL(
      process.versions.bun ? "./bun/cli.js" : "./bundle/cli.js",
      import.meta.resolve("@earendil-works/pi-coding-agent"),
    ),
  );
  if (!existsSync(cli))
    throw Error("This pi-hand build requires the Pi 1.10.0 npm package.");
  process.env.PI_HAND_NATIVE_ENTRY = cli;
  const require = createRequire(import.meta.url);
  const manifest = require("../package.json");
  const name = `@kriswill/pi-hand-${process.platform}-${process.arch}`;
  if (
    process.argv[2] !== "--update" &&
    manifest.optionalDependencies?.[name] === manifest.version
  ) {
    // Accept the frontend only where a package manager installs this package's
    // own dependency: nested, or hoisted beside it. Module resolution would also
    // search NODE_PATH, the home directory and every ancestor node_modules.
    const { matchesTarget, runFrontend } = await import("./native.mjs");
    const root = dirname(dirname(realpathSync(file)));
    const places = [join(root, "node_modules", name)];
    if (root.endsWith(join(sep, "node_modules", manifest.name)))
      places.push(join(root, "../..", name));
    let binary;
    for (const place of places) {
      try {
        const dir = realpathSync(place);
        const artifact = JSON.parse(
          readFileSync(join(dir, "package.json"), "utf8"),
        );
        const candidate = join(
          dir,
          process.platform === "win32" ? "pi-hand.exe" : "pi-hand",
        );
        const stat = statSync(candidate);
        if (
          artifact.name !== name ||
          artifact.version !== manifest.version ||
          !stat.isFile() ||
          artifact.piHandNative?.bytes !== stat.size
        )
          continue;
        accessSync(candidate, constants.X_OK);
        if (!matchesTarget(candidate, process.platform, process.arch)) continue;
        binary = candidate;
        break;
      } catch {
        // Missing or unreadable package. Try the next location, then JavaScript.
        continue;
      }
    }
    if (binary) {
      const args = [
        root,
        process.execPath,
        process.versions.bun ? "bun" : "node",
        ...["@earendil-works/pi-coding-agent", "@earendil-works/pi-tui"].map(
          (id) => fileURLToPath(import.meta.resolve(id)),
        ),
        ...process.argv.slice(2),
      ];
      // The frontend embeds a Bun runtime. BUN_BE_BUN would turn it into the Bun
      // CLI, and under Node BUN_OPTIONS would newly apply: the JS client ignores it.
      const { BUN_BE_BUN, ...env } = process.env;
      if (!process.versions.bun) delete env.BUN_OPTIONS;
      await runFrontend(binary, args, env);
    }
  }
  if (process.argv[2] === "--self-test")
    await import("../tests/native-rpc.mjs");
  else await import("../tui/main.mjs");
}
