#!/usr/bin/env node
":"; // 2>/dev/null; _pi_hand_i=$IFS; for _pi_hand_n in bun node; do set -f; IFS=:; for _pi_hand_d in "${BUN_INSTALL:-$HOME/.bun}/bin" "$HOME/.bun/bin" $PATH; do set +f; IFS=$_pi_hand_i; case $_pi_hand_d/ in */node_modules/* | [!/]*) continue;; esac; _pi_hand_f=$_pi_hand_d/$_pi_hand_n; [ -f "$_pi_hand_f" ] && [ -x "$_pi_hand_f" ] || continue; [ $_pi_hand_n = node ] && exec "$_pi_hand_f" "$0" "$@"; exec "$_pi_hand_f" --no-env-file --config=/dev/null "$0" "$@"; done; done; echo "pi-hand needs Bun or Node.js. Install one or add it to PATH." >&2; exit 127
// --setup puts #!/bin/sh in the first line of a Bun install. sh then runs the
// line above; its // fails silently and exec or exit ends the script. It skips
// relative folders and those inside node_modules, so a project's packages cannot
// supply Bun or Node. Other absolute folders on PATH are trusted, as for any
// command, also when they belong to a project. set and IFS are undone at once:
// exported, they would reach the programs that pi-hand starts.
// npm generates its Windows shims from this shebang. For Bun global installs
// hand off before loading Pi, including for --demo, --self-test and --update.
import { fileURLToPath } from "node:url";
import { existsSync, realpathSync } from "node:fs";
import { bunPrefix, bunBinary } from "../tui/bun-prefix.mjs";
import { settleWords, typed } from "../tui/words.mjs";
import { join } from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";

const waitForFrontend = () => {};
// Tab. Whichever runtime this is answers, without a handoff.
if (process.argv[2] === "--complete") {
  const { complete } = await import("../tui/complete.mjs");
  await complete(process.argv.slice(3));
  process.exit();
}
settleWords();
const file = import.meta.filename;
const prefix = bunPrefix(file);
const globalBun =
  !process.versions.bun &&
  prefix &&
  ["bun.lock", "bun.lockb"].some((lock) =>
    existsSync(join(prefix, "install/global", lock)),
  );
const binary = globalBun && bunBinary(prefix);
// Without a known Bun runtime, keep global installs usable under Node.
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
    const env = { ...process.env, PI_HAND_TYPED: typed };
    process.execve(bun, [bun, ...args], env);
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
  const env = { ...process.env, PI_HAND_TYPED: typed };
  const child = spawnSync(bun, args, { stdio: "inherit", env });
  if (child.error) {
    throw child.error;
  }
  process.exit(child.status ?? 1);
}

// Diagnose incomplete installs before importing either Pi peer.
if (process.argv.length === 3 && process.argv[2] === "--doctor") {
  const { doctor } = await import("../tui/doctor.mjs");
  console.log(doctor());
} else if (
  process.argv.length === 3 &&
  process.argv[2].startsWith("--completions")
) {
  const { completions } = await import("../tui/completions.mjs");
  console.log(completions(process.argv[2]));
} else if (process.argv.length === 3 && process.argv[2] === "--setup") {
  const { setup } = await import("../tui/bun-launcher.mjs");
  setup(file);
} else if (process.argv.length === 3 && process.argv[2] === "--setup=herdr") {
  const { setupHerdr } = await import("../tui/herdr.mjs");
  await setupHerdr();
} else if (process.argv.length === 3 && process.argv[2] === "--icon") {
  const { icon } = await import("../tui/herdr.mjs");
  console.log(icon);
} else {
  // Resolve Pi beside this package, never via the caller's cwd.
  const cli = fileURLToPath(
    new URL(
      process.versions.bun ? "./bun/cli.js" : "./bundle/cli.js",
      import.meta.resolve("@earendil-works/pi-coding-agent"),
    ),
  );
  if (!existsSync(cli)) {
    throw Error(
      "Pi CLI missing from the installed @earendil-works/pi-coding-agent package.",
    );
  }
  process.env.PI_HAND_NATIVE_ENTRY = cli;
  if (process.argv[2] === "--self-test") {
    await import("../tests/native-rpc.mjs");
  } else {
    await import("../tui/main.mjs");
  }
}
