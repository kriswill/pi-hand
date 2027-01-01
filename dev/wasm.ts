// Starts the new client in blood/ on this checkout's Pi and extension:
//   bun --no-env-file --config=/dev/null dev/wasm.ts CLIENT [pi-hand options]
// CLIENT is `wasm`, `wasm-node` or `wasm:FOLDER`: see client-program.ts. `bun start --wasm` is
// the usual way. This one also starts it in Node, and never reloads.
// Settings, their trust and commands such as --version stay TypeScript, as in the
// pi-hand script. Everything in the terminal is the client's.
import { join, resolve } from "node:path";
import { prepare } from "../src/config/launch.ts";
import { bunFlags } from "../tui/platform.ts";
import { trustQuestion } from "../tui/trust.ts";
import { words } from "../tui/words.ts";
import { program } from "./client-program.ts";
import { become, clientEnv, shellCommand } from "../tui/client-env.ts";

const root = resolve(import.meta.dir, "..");
const [client, ...typed] = process.argv.slice(2);
const today = (args: Array<string>) =>
  become(
    [process.execPath, ...bunFlags, join(root, "tui/main.ts"), ...args],
    process.env,
  );

async function main() {
  if (!client) {
    throw Error("usage: dev/wasm.ts CLIENT [pi-hand options]");
  }
  let argv: Array<string>;
  try {
    argv = words(typed);
  } catch {
    // It says what is wrong.
    return today(typed);
  }
  const chosen = await prepare(argv, { launch: process.cwd() });
  if (!chosen) {
    return;
  }
  const [first] = chosen.args;
  const other = ["--version", "--doctor", "--setup", "--update", "--demo"];
  if (
    chosen.args.includes("--help") ||
    (chosen.args.length === 1 && first && other.includes(first))
  ) {
    return today(chosen.args);
  }
  await become(
    [...program(client), ...chosen.args],
    clientEnv({
      pin: chosen.pin,
      ask: trustQuestion(chosen.args),
      extension: "src/standalone.ts",
      command: shellCommand(join(import.meta.dir, "wasm.ts"), client),
    }),
  );
}
try {
  await main();
} catch (error) {
  process.stderr.write(
    `${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exitCode = 1;
}
