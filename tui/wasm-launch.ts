// `pi-hand --wasm`: the client in blood/ as WebAssembly instead of the one in this folder.
// It gets a process of its own, so nothing that was loaded here stays in memory.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { resumeLauncher } from "./doctor.ts";
import { root, usesBun } from "./layout.ts";
import { become, nativeEnv } from "./native-env.ts";
import {
  backend,
  beside,
  bunFlags,
  checkoutLauncher,
  installed,
  launcherCommand,
} from "./platform.ts";
import { trustQuestion } from "./trust.ts";

export const wasmFlag = "--wasm";
const npm = installed && existsSync(join(root, "bin/pi-hand.mjs"));

/** What the user types to get this client again, or nothing if a shell could misread it. */
function again() {
  const command = checkoutLauncher
    ? "bun start"
    : (resumeLauncher(npm ? "npm" : "source", process.cwd(), true) ??
      launcherCommand(npm));
  return command && `${command} ${wasmFlag}`;
}
/** `args` are without the flag, and `pin` names the settings files. */
export async function launchWasm(args: Array<string>, pin?: string) {
  if (args.includes("--demo")) {
    throw Error(`--demo does not work with ${wasmFlag} yet.`);
  }
  if (installed && !npm) {
    // It borrows Pi's libraries in a way that ends with this process.
    throw Error(
      `The Windows ZIP has no ${wasmFlag} yet. The npm package has it.`,
    );
  }
  const { bin, entry } = backend();
  const env = nativeEnv({
    pin,
    ask: trustQuestion(args),
    extension: "src/standalone.ts",
    pi: entry ? { bin, entry } : { bin },
    command: again(),
  });
  const host = fileURLToPath(beside("wasm-client"));
  const flags = usesBun ? bunFlags : [];
  await become(
    [process.execPath, ...flags, host, join(root, "wasm"), ...args],
    env,
  );
}
