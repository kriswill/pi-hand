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
  const native = process.argv.includes("--native");
  const chosen = await configured();
  const wasm = native || chosen?.wasm;
  // Today's client plays its own demo below.
  const demo = wasm && chosen?.args.includes("--demo");
  if (native && demo) {
    process.stderr.write(
      "The native client has no demo. Use bun start --wasm --demo.\n",
    );
    process.exitCode = 1;
  } else if (chosen && wasm && (demo || !isLocal(chosen.args))) {
    await startWasm(chosen.args, chosen.pin, native);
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
async function startWasm(args: Array<string>, pin?: string, native = false) {
  const { launchWasm } = await import("./tui/wasm-launch.ts");
  try {
    // The demo needs none, and Windows has no live reload yet.
    if (native || (process.platform !== "win32" && !args.includes("--demo"))) {
      return await reloading(args, pin, native);
    }
    await launchWasm(args, pin);
  } catch (error) {
    process.stderr.write(
      `${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 1;
  }
}
async function reloading(
  args: Array<string>,
  pin: string | undefined,
  native: boolean,
) {
  const { develop } = await import("./scripts/dev-wasm.ts");
  const forms = await import("./scripts/dev-builds.ts");
  const { trustQuestion } = await import("./tui/trust.ts");
  await develop(args, {
    form: native ? forms.native : forms.wasm,
    pin,
    ask: trustQuestion(args),
  });
}
async function configured() {
  const { clientFlag, isClientFlag, prepare } =
    await import("./src/config/launch.ts");
  const argv = process.argv.slice(2);
  try {
    const wasm = clientFlag(argv);
    const settled = await prepare(
      argv.filter((arg) => !isClientFlag(arg) && arg !== "--native"),
      {
        launch,
        checkout: root,
        reload: process.env.PI_HAND_RELOAD_ID !== undefined,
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
