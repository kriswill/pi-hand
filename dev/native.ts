// Starts the native client in blood/ on this checkout's Pi and extension:
//   bun --no-env-file --config=/dev/null dev/native.ts CLIENT [pi-hand options]
// Settings, their trust and commands such as --version stay TypeScript, as in the
// pi-hand script. Everything in the terminal is the client's.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { prepare } from "../src/config/launch.ts";
import { settleTrust } from "../src/config/trust.ts";
import { bunFlags } from "../tui/platform.ts";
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
  const client = given && resolve(given);
  if (!client || !existsSync(client)) {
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
  const trust = settleTrust(chosen.args, process.cwd());
  if (!trust) {
    return;
  }
  await become(
    [client, ...chosen.args],
    nativeEnv({
      pin: chosen.pin,
      trust,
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
