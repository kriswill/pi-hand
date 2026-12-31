// `pi-hand --wasm`: the client in blood/ as WebAssembly instead of the one in this folder.
// It gets a process of its own, so nothing that was loaded here stays in memory.
import { copyFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { resumeLauncher } from "./doctor.ts";
import { root } from "./layout.ts";
import { attend, become, nativeEnv } from "./native-env.ts";
import {
  backend,
  beside,
  checkoutLauncher,
  installed,
  launcherCommand,
  ownFlags,
} from "./platform.ts";
import { demo } from "./options.ts";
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
const client = (args: Array<string>) => [
  process.execPath,
  ...ownFlags,
  fileURLToPath(beside("wasm-client")),
  join(root, "wasm"),
  ...args,
];
/** What tells the terminal's abilities and the user's taste. Nothing else of theirs gets
 * into the demo. */
const look =
  /^(?:TERM(?:_.*|INFO.*)?|COLOR.*|NO_COLOR|LANG|LC_.*|TMUX.*|WT_.*|WSL.*|KITTY_.*|GHOSTTY_.*|WEZTERM_.*|HC_.*|SSH_.*|DISPLAY|WAYLAND_DISPLAY|XDG_RUNTIME_DIR|PI_HAND_(?:FAST_DEMO|REDUCED_MOTION))$/u;
/** This process stays: it is the model. */
async function playDemo() {
  const { config, dispose } = await demo();
  try {
    const { cwd, args, env: sandbox, bin, entry } = config;
    for (const name of ["checks.png", "footer.png"]) {
      copyFileSync(join(root, "tests/assets", name), join(cwd, name));
    }
    const own = Object.entries(process.env).filter(([name]) => look.test(name));
    const env = nativeEnv({
      extension: "src/standalone.ts",
      pi: entry ? { bin, entry } : { bin },
      command: "",
      around: { ...Object.fromEntries(own), ...sandbox },
    });
    process.exitCode = await attend(client(args), {
      env: { ...env, PI_HAND_DEMO: "1", PI_HAND_CHECK_UPDATES: "" },
      cwd,
    });
  } finally {
    await dispose();
  }
}
/** `args` are without the flag, and `pin` names the settings files. */
export async function launchWasm(args: Array<string>, pin?: string) {
  if (args.length === 1 && args[0] === "--demo") {
    return playDemo();
  }
  const { bin, entry } = backend();
  const env = nativeEnv({
    pin,
    ask: trustQuestion(args),
    extension: "src/standalone.ts",
    pi: entry ? { bin, entry } : { bin },
    command: again(),
  });
  await become(client(args), env);
}
