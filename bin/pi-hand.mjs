#!/usr/bin/env node
// npm generates its Windows shims from this shebang. For Bun global installs
// hand off before loading Pi, including for --demo, --self-test and --update.
import { fileURLToPath } from "node:url";
import { existsSync, realpathSync } from "node:fs";
import { bunPrefix, bunBinary } from "../tui/bun-prefix.mjs";
import { join } from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";

const waitForFrontend = () => {};
const file = import.meta.filename;
const prefix = bunPrefix(file);
const globalBun =
  !process.versions.bun &&
  prefix &&
  ["bun.lock", "bun.lockb"].some((lock) =>
    existsSync(join(prefix, "install/global", lock)),
  );
const binary = globalBun && bunBinary(prefix);
if (globalBun && !binary && process.env.BUN_INSTALL) {
  throw Error(
    "Bun global install: run with Bun directly or check BUN_INSTALL.",
  );
}
// Keep implicit global installs usable under Node without a known Bun runtime.
if (binary) {
  const win = process.platform === "win32";
  const bun = realpathSync(binary);
  const args = [
    "--no-env-file",
    `--config=${win ? "NUL" : "/dev/null"}`,
    file,
    ...process.argv.slice(2),
  ];
  if (!win && process.execve) {
    process.execve(bun, [bun, ...args], process.env);
  }
  // A Windows console interrupt can reach both processes. Only the
  // interactive frontend should act on it; keep waiting for its exit code.
  if (
    win &&
    process.stdin.isTTY &&
    process.stdout.isTTY &&
    !process.argv
      .slice(2)
      .some((arg) =>
        ["--update", "--self-test", "--doctor", "--help", "--version"].includes(
          arg,
        ),
      )
  ) {
    process.on("SIGINT", waitForFrontend);
    try {
      const child = spawn(bun, args, { stdio: "inherit" });
      const [code] = await once(child, "exit");
      process.exitCode = typeof code === "number" ? code : 1;
    } finally {
      process.off("SIGINT", waitForFrontend);
    }
    process.exit();
  }
  const child = spawnSync(bun, args, { stdio: "inherit" });
  if (child.error) {
    throw child.error;
  }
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
  if (!existsSync(cli)) {
    throw Error("This pi-hand build requires the Pi 1.10.0 npm package.");
  }
  process.env.PI_HAND_NATIVE_ENTRY = cli;
  if (process.argv[2] === "--self-test") {
    await import("../tests/native-rpc.mjs");
  } else {
    await import("../tui/main.mjs");
  }
}
