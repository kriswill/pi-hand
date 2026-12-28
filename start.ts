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
  const native = process.argv.indexOf("--native");
  if (native >= 0) {
    process.argv.splice(native, 1);
  }
  const chosen = await configured();
  if (chosen && !(await allowed(chosen.args))) {
    process.exit();
  }
  if (chosen && native >= 0 && !isLocal(chosen.args)) {
    await startNative(chosen.args, chosen.pin);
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
function isLocal([first, ...more]: Array<string>) {
  return (
    !more.length &&
    [
      "--version",
      "--doctor",
      "--setup",
      "--update",
      "--demo",
      "--help",
    ].includes(first ?? "")
  );
}
async function startNative(args: Array<string>, pin?: string) {
  const { devNative } = await import("./scripts/dev-native.ts");
  try {
    await devNative(args, pin);
  } catch (error) {
    process.stderr.write(
      `${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.exitCode = 1;
  }
}
async function allowed(args: Array<string>) {
  // A live reload goes on with what the user answered.
  if (process.env.PI_HAND_RELOAD_ID !== undefined) {
    return true;
  }
  const { mayStart } = await import("./tui/trust.ts");
  return mayStart(args);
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
