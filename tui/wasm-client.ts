// The client in blood/ as WebAssembly, in Bun or Node. tui/wasm-launch.ts or dev/wasm.ts
// starts it, and says in the environment what it needs:
//   tui/wasm-client.ts FOLDER [pi-hand options]
// FOLDER holds client.wasm, pictures.wasm and sessions.wasm. The modules decide and draw.
// This program has the terminal, Pi, the files and the clock.
import { spawnSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { readChanged } from "../src/config/flags.ts";
import { reopening } from "../src/config/source.ts";
import { repeated } from "../src/config/trusted.ts";
import { agentFolder } from "./wasm-asks.ts";
import { cleanEnv, given, piCommand } from "./wasm-env.ts";
import { again, options } from "./wasm-face.ts";
import { message, run } from "./wasm-run.ts";
import type { Goodbye } from "./wasm-run.ts";
import { start } from "./wasm-start.ts";
import { isStopped } from "./wasm-stop.ts";
import type { Round } from "./wasm-start.ts";
import { tmuxForwards } from "./wasm-tmux.ts";

const oneLine = (text: string) =>
  text.replaceAll(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ").trim();

/** Exiting gives the terminal back. Being killed by a signal would not. */
function heedSignals() {
  // It reaches us once the terminal is the shell's again, and Pi still has to end, or
  // signs in: then it is for Pi.
  process.on("SIGINT", () => {});
  for (const [name, code] of [
    ["SIGHUP", 129],
    ["SIGQUIT", 131],
    ["SIGTERM", 143],
  ] as const) {
    process.on(name, () => {
      // The shell has the terminal, and Bun or Node would touch it as they end: then the
      // system stops them again. After all others, so that Pi has ended.
      if (isStopped()) {
        process.on("exit", () => process.kill(process.pid, "SIGKILL"));
      }
      process.exit(code);
    });
  }
}
/** Pi has the terminal to itself. */
function signIn({ said, args }: Goodbye) {
  process.stdout.write(
    `Pi sign-in · ${oneLine(said)} · Ctrl+C to cancel. Wait for Pi’s new prompt below before entering anything.\n`,
  );
  const [program = "", ...own] = piCommand("auth", "login", ...args);
  const { status, error } = spawnSync(program, own, {
    env: cleanEnv(),
    stdio: "inherit",
  });
  if (error) {
    process.stderr.write("Could not start Pi.\n");
  }
  return status === 0;
}
const stop = () => process.exit(130);
/** Another copy of pi-hand is in the way. Leaving out every extension also leaves out
 * safeguards, so only a typed yes does. */
async function withoutExtensions(line: string) {
  process.stderr.write(`${oneLine(line)}
Duplicate --hand flags. Check \`pi list\` and Pi extension directories for multiple pi-hand copies.
Retry with pi-hand only? --no-extensions disables other extensions, including MCP and extension-based safeguards, for this run.
`);
  const lines = createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal: false,
  });
  // Nothing else runs now, so this ends us as in any program.
  process.once("SIGINT", stop);
  const closed = new Promise<string>((done) => {
    lines.once("close", () => done(""));
  });
  const typed = await Promise.race([
    lines.question("Type yes to retry, or Enter to cancel: "),
    closed,
  ]);
  process.off("SIGINT", stop);
  lines.close();
  return typed.trim() === "yes";
}
/** Prints the command that opens the session again. */
function offerResume(
  folder: string,
  sessions: string,
  { file, id }: Goodbye,
  args: Array<string>,
) {
  const path = resolve(file);
  if (!given("COMMAND") || !id || !existsSync(path) || !statSync(path).size) {
    return;
  }
  // As resumeFlags in launch.ts.
  const pin = given("SETTINGS");
  const settings = pin && reopening(pin);
  if (settings === undefined) {
    return;
  }
  const { added, typed } = readChanged(pin);
  const command = again(
    folder,
    sessions,
    { file: path, id },
    {
      command: given("COMMAND"),
      settings,
      windows: process.platform === "win32",
      args: args.filter((arg) => !added.includes(arg)),
    },
  );
  if (command) {
    process.stdout.write(`${[command, ...typed].join(" ")}\n`);
  }
}
/** What the next client starts with, or nothing if there is none. */
async function next(round: Round, bye: Goodbye): Promise<Round | undefined> {
  const { trust, why } = bye;
  // Pi has not saved it if it did not start.
  const latest = trust || round.trust;
  const kept = {
    ...round,
    ask: trust ? "" : round.ask,
    trust: latest && why !== "conflict" ? repeated(latest) : latest,
  };
  if (why === "sign-in") {
    // `login` has done its work.
    const argv = round.argv.filter((arg) => !arg.startsWith("--open="));
    return { ...kept, argv, signedIn: signIn(bye) };
  }
  if (why === "conflict") {
    if (round.argv.includes("--no-extensions")) {
      throw Error(oneLine(bye.said));
    }
    if (await withoutExtensions(bye.said)) {
      const argv = [...round.argv, "--no-extensions"];
      return { ...kept, argv, signedIn: undefined };
    }
    process.exitCode = 1;
    return;
  }
  // The parent hears it there, and starts the next one: see scripts/dev-wasm.ts.
  if (why === "reload") {
    process.stderr.write(`${bye.said}\n`);
    process.exitCode = 75;
  }
  return;
}
async function main() {
  const [folder, ...argv] = process.argv.slice(2);
  if (!folder || !given("EXTENSION")) {
    throw Error("usage: tui/wasm-client.ts FOLDER [pi-hand options]");
  }
  const first = { argv, ask: given("ASK_TRUST"), trust: given("TRUST") };
  const { sessions, resumed } = options(folder, start(first, agentFolder()));
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw Error("pi-hand requires an interactive terminal.");
  }
  heedSignals();
  let round: Round | undefined = { ...first, resumed, links: tmuxForwards() };
  while (round) {
    const bye: Goodbye = await run(folder, round);
    if (bye.why === "quit") {
      return offerResume(folder, sessions, bye, round.argv);
    }
    round = await next(round, bye);
  }
}
// Node opens it on first use, and on a terminal that has gone that never returns.
process.stderr.on("error", () => {});
try {
  await main();
} catch (error) {
  // In development, `bun start` goes on after that.
  const failed = given("DEV") ? 70 : 1;
  // Something could still hold us here, and it may be that nobody can read this.
  setTimeout(() => process.exit(failed), 500);
  process.stderr.write(`${message(error)}\n`, () => process.exit(failed));
}
