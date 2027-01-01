// Checks blood/ and builds tui/hand.wasm and wasm/. Run it inside the devenv shell. With
// its clang the modules are the same to the byte on macOS and Linux.
// --check builds the same way but only compares the result with the checkout.
// --modules does only that, without tests: the commit hook runs it. --into FOLDER only
// builds the new client's modules there: `bun start --wasm` does.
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
import { dirname, join, resolve } from "node:path";

const root = resolve(import.meta.dir, "..");
type Built = {
  files: Array<string>;
  stamp: string;
  packages: () => Array<string>;
};
/** For today's client: only what draws in it. */
export const drawing: Built = {
  files: ["tui/hand.wasm"],
  stamp: "blood/hand.sha256",
  packages: () => ["blood/hand", "blood/theme"],
};
/** The new client. */
export const modules: Built = {
  files: ["client", "pictures", "sessions"].map((x) => `wasm/${x}.wasm`),
  stamp: "blood/wasm.sha256",
  packages: () =>
    readdirSync(join(root, "blood"), { recursive: true, encoding: "utf8" })
      .map((path) => `blood/${path.replaceAll("\\", "/")}`)
      .filter((path) => path.endsWith("/package.blood"))
      .map((path) => path.slice(0, path.lastIndexOf("/")))
      // Programs of their own.
      .filter(
        (path) =>
          !/^blood\/(?:blootty|native|screen|wasm\/check)\b/u.test(path),
      )
      .toSorted(),
};
const read = (file: string) => readFileSync(join(root, file));

/** Ties committed modules to their sources and compiler, for tests without Blood. */
export function fingerprint({ files, packages }: Built) {
  const hash = createHash("sha256");
  const sources = packages().flatMap((folder) =>
    readdirSync(join(root, folder))
      .filter((file) => file.endsWith(".blood"))
      .toSorted()
      .map((file) => `${folder}/${file}`),
  );
  for (const file of [...sources, "package.lock", "blood-toolchain.json"]) {
    const text = read(file).toString();
    hash.update(`${file}\0${text.replaceAll("\r\n", "\n")}\0`);
  }
  for (const file of files) {
    hash.update(read(file));
  }
  return `${hash.digest("hex")}\n`;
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
function build(folder: string) {
  mkdirSync(join(folder, "tui"), { recursive: true });
  wasm("hand.hand_wordmark", join(folder, "tui/hand.wasm"));
  buildClient(join(folder, "wasm"));
}
/** The client as modules for tui/wasm-client.ts, one for each thread. */
function buildClient(folder: string) {
  mkdirSync(folder);
  wasm("wasm_client.client_open", join(folder, "client.wasm"));
  wasm("wasm_pictures.pictures_draw", join(folder, "pictures.wasm"));
  wasm("wasm_sessions.scan_open", join(folder, "sessions.wasm"));
}
/** The client as a program of its own. Never committed and never shipped. */
function buildNative(out: string) {
  blood(["build", "native.main", "--release", "-o", out]);
  return out;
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
const shared = ["wasm-client", "wasm-compact", "wasm-failures"].concat(
  "wasm-sessions",
  "wasm-launch",
  "wasm-inputs",
  "wasm-formulas",
  "wasm-blootty",
  "wasm-stop",
  "wasm-copying",
  "wasm-context",
  "wasm-links",
);
/** What only the native program does by itself. */
const native = ["native-host", "native-checkpoint", "wasm-reload"];
/** Against today's client, without a terminal. */
const compared = [
  "pi-frames",
  "wasm-lists",
  "wasm-queue",
  "wasm-studio",
  "wasm-reading",
  "wasm-edits",
  "wasm-latex",
];
// The new client is not shipped yet. Hold it to the TypeScript client's rules.
async function test(work: string) {
  // Read each screen with both emulators, since Windows has only this one.
  const screen = join(work, "screen.wasm");
  wasm("screen.screen_text", screen);
  const blootty = join(work, "blootty");
  terminal(blootty);
  const check = join(work, "check.wasm");
  wasm("wasm_check.check_lists", check);
  const env = { SCREEN_WASM: screen, BLOOTTY: blootty, CHECK_WASM: check };
  const folder = join(work, "wasm");
  // Each group shares nothing but its program. All of them at once would be so slow that
  // Pi does not start in time.
  await Promise.all([
    together(compared, folder, env),
    together(shared.concat("wasm-reload"), `wasm:${folder}`, env),
  ]);
  await together(shared, `wasm-node:${folder}`, env);
  const program = buildNative(join(work, "pi-hand-native"));
  await together(shared.concat(native), program, env);
}
/** Compares what was built with the checkout, and puts it there unless told not to. */
function settle(
  work: string,
  { files, stamp, packages }: Built,
  check: boolean,
) {
  for (const file of files) {
    const built = readFileSync(join(work, file));
    const target = join(root, file);
    const current = existsSync(target) && built.equals(readFileSync(target));
    if (check && !current) {
      throw Error(`${file} is stale. Run \`bun run blood:build\`.`);
    }
    if (!check) {
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, built);
    }
    process.stdout.write(
      `${file}: ${built.length} bytes, ${current ? "unchanged" : "updated"}\n`,
    );
  }
  if (!check) {
    writeFileSync(join(root, stamp), fingerprint({ files, stamp, packages }));
  }
}
/** Without the compiler, only whether the build was forgotten. */
function compare() {
  for (const built of [drawing, modules]) {
    if (fingerprint(built) !== read(built.stamp).toString()) {
      throw Error(`${built.stamp} is stale. Run \`bun run blood:build\`.`);
    }
  }
  if (!process.env.BLOOD_WASM_CC) {
    return;
  }
  const work = mkdtempSync(join(tmpdir(), "hand-modules-"));
  try {
    blood(["pkg", "fetch"]);
    build(work);
    settle(work, drawing, true);
    settle(work, modules, true);
  } finally {
    rmSync(work, { recursive: true });
  }
}
async function main(args: Array<string>) {
  const [mode, ...more] = args;
  if (mode === "--modules" && !more.length) {
    return compare();
  }
  if (mode === "--into" && more[0]) {
    return buildClient(resolve(more[0]));
  }
  if (more.length || (mode && mode !== "--check")) {
    throw Error("usage: blood-build.ts [--check | --modules | --into FOLDER]");
  }
  // A new clone has none of the locked packages yet.
  blood(["pkg", "fetch"]);
  blood(["check"]);
  blood(["lint"]);
  blood(["test"]);
  const work = mkdtempSync(join(tmpdir(), "hand-blood-"));
  try {
    build(work);
    await test(work);
    settle(work, drawing, args.length > 0);
    settle(work, modules, args.length > 0);
  } finally {
    rmSync(work, { recursive: true });
  }
}
if (import.meta.main) {
  try {
    await main(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`${String(error)}\n`);
    process.exitCode = 1;
  }
}
