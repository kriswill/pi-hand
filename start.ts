// The checkout entry is also the execve target after a live reload. No setup,
// build output, PATH shim or shared mutable pointer to another checkout.
import { resolve } from "node:path";
import { existsSync, readFileSync } from "node:fs";
import { pinFlag } from "./src/config/source.ts";
import { field, objectJSON } from "./src/values.ts";
import { settleWords } from "./tui/words.ts";

const root = import.meta.dir;
const launch = process.cwd();
process.chdir(root);
if (process.platform !== "win32") {
  // What this starts may go by it instead of asking the system.
  process.env.PWD = root;
}
// A live reload of today's client starts this file again. The other clients stay in theirs.
const reload = process.env.PI_HAND_RELOAD_ID !== undefined;
const install = "bun install --frozen-lockfile --ignore-scripts";
if (
  !existsSync(
    resolve(
      root,
      "node_modules/@earendil-works/pi-coding-agent/dist/bun/cli.js",
    ),
  )
) {
  process.stderr.write(`Install checkout dependencies first: ${install}\n`);
  process.exit(1);
}
// Only when somebody starts it: a pull must not end a session that is open.
const old = reload ? [] : outdated();
if (old.length) {
  process.stderr.write(
    `Update checkout dependencies first: ${install}\npackage.json needs ${old.join(", ")}.\n`,
  );
  process.exit(1);
}
Reflect.set(globalThis, Symbol.for("pi-hand.dev.source"), import.meta.path);
if (!settleWords()) {
  // It says what is wrong.
  await import("./tui/main.ts");
} else if (process.argv.length === 3 && process.argv[2] === "--self-test") {
  await import("./tests/native-rpc.ts");
} else {
  const chosen = await configured();
  const wasm = chosen?.wasm;
  // Today's client plays its own demo below.
  const demo = wasm && chosen?.args.includes("--demo");
  if (chosen && wasm && (demo || !isLocal(chosen.args))) {
    await startWasm(chosen.args, chosen.pin);
  } else if (chosen) {
    const { args, pin } = chosen;
    if (pin) {
      args.push(pinFlag, pin);
    }
    process.argv.splice(2, process.argv.length, ...args);
    await (process.platform === "win32"
      ? import("./scripts/dev-windows.ts")
      : import("./tui/main.ts"));
  }
}
function manifest(folder: string) {
  return objectJSON(readFileSync(resolve(folder, "package.json"), "utf8"));
}
function installed(name: string) {
  try {
    return field(manifest(resolve(root, "node_modules", name)), "version");
  } catch {
    return undefined;
  }
}
// The direct dependencies that are not installed as package.json pins them.
function outdated() {
  const { dependencies, devDependencies } = manifest(root);
  return [dependencies, devDependencies]
    .flatMap((pins) => Object.entries(pins ?? {}))
    .flatMap(([name, version]) =>
      installed(name) === version ? [] : [`${name} ${String(version)}`],
    );
}
// These answer and end, without a client.
function isLocal(args: Array<string>) {
  const [first, ...more] = args;
  if (args.includes("--help")) {
    return true;
  }
  return (
    !more.length &&
    ["--version", "--doctor", "--setup", "--update", "--demo"].includes(
      first ?? "",
    )
  );
}
async function startWasm(args: Array<string>, pin?: string) {
  const { launchWasm } = await import("./tui/wasm-launch.ts");
  try {
    // The demo needs none, and Windows has no live reload yet.
    if (process.platform !== "win32" && !args.includes("--demo")) {
      return await reloading(args, pin);
    }
    await launchWasm(args, pin);
  } catch (error) {
    process.stderr.write(
      `${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 1;
  }
}
async function reloading(args: Array<string>, pin?: string) {
  const { develop } = await import("./scripts/dev-wasm.ts");
  const { trustQuestion } = await import("./tui/trust.ts");
  await develop(args, { pin, ask: trustQuestion(args) });
}
async function configured() {
  const { clientFlag, isClientFlag, prepare } =
    await import("./src/config/launch.ts");
  const argv = process.argv.slice(2);
  try {
    const wasm = clientFlag(argv);
    const settled = await prepare(
      argv.filter((arg) => !isClientFlag(arg)),
      {
        launch,
        checkout: root,
        reload,
      },
    );
    // Only the option counts here, because it also builds that client.
    return settled && { ...settled, wasm };
  } catch (error) {
    process.stderr.write(
      `${error instanceof Error ? error.message : "Configuration failed."}\n`,
    );
    process.exitCode = 1;
    return undefined;
  }
}
