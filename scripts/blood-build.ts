// Checks blood/ and builds tui/hand.wasm. Run it inside the devenv shell.
// --check builds the same way but only compares the result with the checkout.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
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
  // Only what draws in the module: the native client's packages are not in it.
  const sources = ["blood/hand", "blood/theme"].flatMap((folder) =>
    readdirSync(join(root, folder))
      .filter((file) => file.endsWith(".blood"))
      .toSorted()
      .map((file) => `${folder}/${file}`),
  );
  for (const file of [...sources, "package.lock", "blood-toolchain.json"]) {
    const text = readFileSync(join(root, file), "utf8");
    hash.update(`${file}\0${text.replaceAll("\r\n", "\n")}\0`);
  }
  return `${hash.update(readFileSync(target)).digest("hex")}\n`;
}

function blood(
  args: Array<string>,
  env: NodeJS.ProcessEnv = {},
  cwd: string = root,
) {
  execFileSync("blood", args, {
    cwd,
    env: { ...process.env, ...env },
    stdio: "inherit",
  });
}
function wasm(entry: string, out: string) {
  // devenv.nix sets it: the shell's own clang cannot target WebAssembly.
  const compiler = process.env.BLOOD_WASM_CC;
  if (!compiler || !process.env.BLOOD_WASM_LD) {
    throw Error("Run this inside `devenv shell`");
  }
  blood(
    `build ${entry} --release --opt z --target wasm32-unknown-unknown --emit cdylib -o`
      .split(" ")
      .concat(out),
    { BLOOD_CC: compiler },
  );
}
function build() {
  const work = mkdtempSync(join(tmpdir(), "hand-wasm-"));
  try {
    const out = join(work, "hand.wasm");
    wasm("hand.hand_wordmark", out);
    return readFileSync(out);
  } finally {
    rmSync(work, { recursive: true });
  }
}
// The terminal for tests has a compiler and a package of its own.
function terminal(out: string) {
  const compiler = process.env.BLOOTTY_CC;
  if (!compiler) {
    throw Error("Run this inside `devenv shell`");
  }
  const cwd = join(root, "blood/blootty");
  const verbs = [["pkg", "fetch"], ["check"], ["lint"], ["test"]];
  for (const verb of [...verbs, ["build", "blootty.main", "-o", out]]) {
    blood(verb, { BLOOD_CC: compiler }, cwd);
  }
}
/** The client as modules for dev/wasm-client.ts: one for each thread. A trial. */
function modules(folder: string) {
  mkdirSync(folder);
  wasm("wasm_client.client_open", join(folder, "client.wasm"));
  wasm("wasm_pictures.pictures_draw", join(folder, "pictures.wasm"));
  wasm("wasm_sessions.scan_open", join(folder, "sessions.wasm"));
}
async function suite(
  test: string,
  client: string,
  env: Record<string, string>,
) {
  const run = Bun.spawn(
    [process.execPath, "--no-env-file", join(root, `tests/${test}.ts`), client],
    {
      cwd: root,
      env: { ...process.env, ...env },
      stdout: "inherit",
      stderr: "inherit",
    },
  );
  if (await run.exited) {
    throw Error(`${test} failed with ${client}`);
  }
}
/** Waits for all: after a failure the programs go, and the others still use them. */
async function together(
  tests: Array<string>,
  client: string,
  env: Record<string, string>,
) {
  const runs = tests.map((test) => suite(test, client, env));
  const failed = (await Promise.allSettled(runs)).flatMap((run) =>
    run.status === "rejected" ? [String(run.reason)] : [],
  );
  if (failed.length) {
    throw Error(failed.join("\n"));
  }
}
/** What the modules can do so far. */
const shared = ["native-client", "native-compact", "native-failures"].concat(
  "native-sessions",
  "native-launch",
  "native-inputs",
  "native-formulas",
  "native-blootty",
  "native-stop",
  "native-copying",
  "native-context",
  "native-links",
);
const natives = shared
  .concat("pi-frames", "native-lists", "native-queue", "native-studio")
  .concat("native-reading", "native-reload", "native-edits")
  .concat("native-checkpoint", "native-latex");
// The native client is not shipped yet. Hold it to the TypeScript client's rules.
async function native() {
  const work = mkdtempSync(join(tmpdir(), "hand-native-"));
  try {
    const client = join(work, "client");
    blood(["build", "native.main", "-o", client]);
    // Read each screen with both emulators, since Windows has only this one.
    const screen = join(work, "screen.wasm");
    wasm("screen.screen_text", screen);
    const blootty = join(work, "blootty");
    terminal(blootty);
    const env = { SCREEN_WASM: screen, BLOOTTY: blootty };
    const folder = join(work, "wasm");
    modules(folder);
    // Each group shares nothing but its program. All of them at once would be so slow that
    // Pi does not start in time.
    await together(natives, client, env);
    await together(shared, `wasm:${folder}`, env);
    await together(shared, `wasm-node:${folder}`, env);
  } finally {
    rmSync(work, { recursive: true });
  }
}
async function main(args: Array<string>) {
  if (args.some((x) => x !== "--check")) {
    throw Error("usage: blood-build.ts [--check]");
  }
  // A new clone has none of the locked packages yet.
  blood(["pkg", "fetch"]);
  blood(["check"]);
  blood(["lint"]);
  blood(["test"]);
  await native();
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
  await main(process.argv.slice(2));
}
