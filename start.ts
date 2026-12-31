// The checkout entry is also the execve target after a live reload. No setup,
// build output, PATH shim or shared mutable pointer to another checkout.
import { resolve } from "node:path";
import { existsSync } from "node:fs";
import { pinFlag } from "./src/config/source.ts";

const root = import.meta.dir;
const launch = process.cwd();
process.chdir(root);
if (
  !existsSync(
    resolve(
      root,
      "node_modules/@earendil-works/pi-coding-agent/dist/bun/cli.js",
    ),
  )
) {
  process.stderr.write(
    "Install checkout dependencies first: bun install --frozen-lockfile --ignore-scripts\n",
  );
  process.exit(1);
}
Reflect.set(globalThis, Symbol.for("pi-hand.dev.source"), import.meta.path);
if (process.argv.length === 3 && process.argv[2] === "--self-test") {
  await import("./tests/native-rpc.ts");
} else {
  const native = took("--native");
  const wasm = took("--wasm");
  const chosen = await configured();
  // Today's client plays its own demo below.
  const demo = wasm && chosen?.args.includes("--demo");
  if (chosen && (native || wasm) && (demo || !isLocal(chosen.args))) {
    await (native ? startNative : startWasm)(chosen.args, chosen.pin);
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
/** Whether this option of ours was there. Nobody after us knows it. */
function took(flag: string) {
  const { argv } = process;
  const found = argv.includes(flag);
  argv.splice(0, argv.length, ...argv.filter((arg) => arg !== flag));
  return found;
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
      return await startNative(args, pin, "wasm");
    }
    await launchWasm(args, pin);
  } catch (error) {
    process.stderr.write(
      `${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 1;
  }
}
async function startNative(
  args: Array<string>,
  pin?: string,
  form: "native" | "wasm" = "native",
) {
  const { develop } = await import("./scripts/dev-native.ts");
  const forms = await import("./scripts/dev-builds.ts");
  const { trustQuestion } = await import("./tui/trust.ts");
  try {
    await develop(forms[form], args, { pin, ask: trustQuestion(args) });
  } catch (error) {
    process.stderr.write(
      `${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 1;
  }
}
async function configured() {
  const { prepare } = await import("./src/config/launch.ts");
  try {
    return await prepare(process.argv.slice(2), {
      launch,
      checkout: root,
      reload: process.env.PI_HAND_RELOAD_ID !== undefined,
    });
  } catch (error) {
    process.stderr.write(
      `${error instanceof Error ? error.message : "Configuration failed."}\n`,
    );
    process.exitCode = 1;
    return undefined;
  }
}
