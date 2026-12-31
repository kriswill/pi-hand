// Starts the native client in blood/ on this checkout's Pi and extension:
//   bun --no-env-file --config=/dev/null dev/native.ts CLIENT [pi-hand options]
// CLIENT is the program, or wasm:FOLDER with the modules for dev/wasm-client.ts.
// Settings, their trust and commands such as --version stay TypeScript, as in the
// pi-hand script. Everything in the terminal is the client's.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { prepare } from "../src/config/launch.ts";
import { bunFlags } from "../tui/platform.ts";
import { trustQuestion } from "../tui/trust.ts";
import { program } from "./client-program.ts";
import { nativeEnv, shellCommand } from "./native-env.ts";

const root = resolve(import.meta.dir, "..");
const windows = process.platform === "win32";
const [given, ...argv] = process.argv.slice(2);

/** Hands over the terminal. Only a Windows console keeps this process waiting. */
async function become(command: Array<string>, env: NodeJS.ProcessEnv) {
  const [program = "", ...args] = command;
  if (!windows && process.execve) {
    process.execve(program, command, env);
  }
  // A console interrupt reaches both processes. It is the client's to act on.
  process.on("SIGINT", () => {});
  const child = spawn(program, args, { stdio: "inherit", env });
  process.exitCode = await new Promise<number>((done) => {
    child.once("error", () => done(1));
    child.once("exit", (code) => done(code ?? 1));
  });
}

async function main() {
  const own = given && !/^wasm(?:-node)?:/u.test(given);
  const client = own ? resolve(given) : given;
  if (!client || !existsSync(client.replace(/^wasm(?:-node)?:/u, ""))) {
    throw Error("usage: dev/native.ts CLIENT [pi-hand options]");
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
    const entry = join(root, "tui/main.ts");
    await become(
      [process.execPath, ...bunFlags, entry, ...chosen.args],
      process.env,
    );
    return;
  }
  await become(
    [...program(client), ...chosen.args],
    nativeEnv({
      pin: chosen.pin,
      ask: trustQuestion(chosen.args),
      extension: "src/standalone.ts",
      command: shellCommand(join(import.meta.dir, "native.ts"), client),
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
