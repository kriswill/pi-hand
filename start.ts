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
  const chosen = await configured();
  if (chosen) {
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
