// Checks blood/ and builds tui/hand.wasm. Run it inside the devenv shell.
// --check builds the same way but only compares the result with the checkout.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dir, "..");
const target = join(root, "tui/hand.wasm");
export const stamp = join(root, "blood/hand.sha256");

/** Ties the committed module to its sources and compiler, for tests without Blood. */
export function fingerprint() {
  const hash = createHash("sha256");
  // Only what the module is built from: the native client's packages are not in it.
  const sources = readdirSync(join(root, "blood/hand"))
    .filter((file) => file.endsWith(".blood"))
    .toSorted()
    .map((file) => `blood/hand/${file}`);
  for (const file of [
    ...sources,
    "blood/package.lock",
    "blood-toolchain.json",
  ]) {
    const text = readFileSync(join(root, file), "utf8");
    hash.update(`${file}\0${text.replaceAll("\r\n", "\n")}\0`);
  }
  return `${hash.update(readFileSync(target)).digest("hex")}\n`;
}
// Any export names the whole package: a cdylib holds every one of them.
const entry = "hand.hand_wordmark";

function blood(args: Array<string>, env: NodeJS.ProcessEnv = {}) {
  execFileSync("blood", args, {
    cwd: join(root, "blood"),
    env: { ...process.env, ...env },
    stdio: "inherit",
  });
}
function build() {
  // devenv.nix sets it: the shell's own clang cannot target WebAssembly.
  const compiler = process.env.BLOOD_WASM_CC;
  if (!compiler || !process.env.BLOOD_WASM_LD) {
    throw Error("Run this inside `devenv shell`");
  }
  const work = mkdtempSync(join(tmpdir(), "hand-wasm-"));
  try {
    const out = join(work, "hand.wasm");
    blood(
      `build ${entry} --release --opt z --target wasm32-unknown-unknown --emit cdylib -o`
        .split(" ")
        .concat(out),
      { BLOOD_CC: compiler },
    );
    return readFileSync(out);
  } finally {
    rmSync(work, { recursive: true });
  }
}
// The native client is not shipped yet. Hold it to the TypeScript client's rules.
function native() {
  const work = mkdtempSync(join(tmpdir(), "hand-native-"));
  try {
    const client = join(work, "client");
    blood(["build", "client.main", "-o", client]);
    // The pinned Pi, not one that happens to be on PATH.
    const env = {
      ...process.env,
      PI_HAND_TEST_BIN: join(root, "scripts/bun-bin/pi"),
    };
    for (const test of ["tests/pi-frames.ts", "tests/native-client.ts"]) {
      execFileSync(
        process.execPath,
        ["--no-env-file", join(root, test), client],
        { cwd: root, env, stdio: "inherit" },
      );
    }
  } finally {
    rmSync(work, { recursive: true });
  }
}
function main(args: Array<string>) {
  if (args.some((x) => x !== "--check")) {
    throw Error("usage: blood-build.ts [--check]");
  }
  blood(["check"]);
  blood(["lint"]);
  blood(["test"]);
  native();
  const built = build();
  const current = existsSync(target) && built.equals(readFileSync(target));
  if (args.length && !current) {
    throw Error("tui/hand.wasm is stale. Run `bun run blood:build`.");
  }
  if (!args.length) {
    writeFileSync(target, built);
    writeFileSync(stamp, fingerprint());
  }
  process.stdout.write(
    `tui/hand.wasm: ${built.length} bytes, ${current ? "unchanged" : "updated"}\n`,
  );
}
if (import.meta.main) {
  main(process.argv.slice(2));
}
