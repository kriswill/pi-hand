// Checks blood/ and builds tui/hand.wasm. Run it inside the devenv shell.
// --check builds the same way but only compares the result with the checkout.
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dir, "..");
const target = join(root, "tui/hand.wasm");
// Any export names the whole package: a cdylib holds every one of them.
const entry = "hand.hand_echo";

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
const args = process.argv.slice(2);
if (args.some((x) => x !== "--check")) {
  throw Error("usage: blood-build.ts [--check]");
}
blood(["check"]);
blood(["lint"]);
blood(["test"]);
const built = build();
const current = existsSync(target) && built.equals(readFileSync(target));
if (args.length && !current) {
  throw Error("tui/hand.wasm is stale. Run `bun run blood:build`.");
}
if (!current) {
  writeFileSync(target, built);
}
process.stdout.write(
  `tui/hand.wasm: ${built.length} bytes, ${current ? "unchanged" : "updated"}\n`,
);
