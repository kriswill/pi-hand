// What `bun start --wasm` and `--native` build and start: see dev-wasm.ts.
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { program } from "../dev/client-program.ts";
import { fingerprint, modules } from "./blood-build.ts";

const root = resolve(import.meta.dir, "..");
/** Our extension, with what only development has. */
export const extension = "scripts/dev-profile.ts";

/** Runs in the devenv shell, which has the compiler. devenv can also run it from outside. */
function inShell(tool: string, ...command: Array<string>) {
  if (tool) {
    return command;
  }
  if (Bun.which("devenv")) {
    return ["devenv", "shell", "--", ...command];
  }
  throw Error(
    "This needs the Blood compiler. Install devenv, or run it in its shell. See docs/DEVELOPMENT.md.",
  );
}
/** Answers why a command fails, or nothing. */
async function failure(command: Array<string>) {
  const run = Bun.spawn(command, {
    cwd: root,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const [said, errors] = await Promise.all([
    new Response(run.stdout).text(),
    new Response(run.stderr).text(),
  ]);
  // Its first message names the mistake. The rest often follows from it.
  return (await run.exited)
    ? `${errors}${said}`.trim().split("\n").slice(0, 12).join("\n")
    : undefined;
}
/** The same for TypeScript that would only fail once it runs. */
async function broken(...entries: Array<string>) {
  const { success, logs } = await Bun.build({
    entrypoints: entries.map((entry) => join(root, entry)),
    root,
    target: "bun",
    packages: "external",
    throw: false,
  }).catch((error: unknown) => ({ success: false, logs: [error] }));
  return success ? undefined : logs.map(String).join("\n").slice(0, 1200);
}

/** One of the two forms of the client. */
export type Form = {
  flag: string;
  /** What to watch. */
  folders: Array<string>;
  /** Takes the place of the first build, if it is as new as the sources. */
  ready: () => string | undefined;
  /** `blood`: more than TypeScript has changed. Answers what is wrong, or nothing. */
  build: (out: string, blood: boolean) => Promise<string | undefined>;
  command: (built: string) => Array<string>;
};
/** The committed modules, if they are as new as the sources. */
function ready() {
  const stamp = readFileSync(join(root, modules.stamp), "utf8");
  return fingerprint(modules) === stamp ? join(root, "wasm") : undefined;
}
async function build(out: string, blood: boolean) {
  const bun = [process.execPath, "--no-env-file"];
  const script = [...bun, "scripts/blood-build.ts", "--into", out];
  const [client, typescript] = await Promise.all([
    blood
      ? failure(inShell(process.env.BLOOD_WASM_CC ?? "", ...script))
      : undefined,
    broken(
      extension,
      "tui/wasm-client.ts",
      "tui/wasm-draw.ts",
      "tui/wasm-work.ts",
    ),
  ]);
  return client ?? typescript;
}
export const wasm: Form = {
  flag: "--wasm",
  folders: ["blood", "src", "tui", "dev", "scripts"],
  ready,
  build,
  command: (built) => program(`wasm:${built}`),
};
export const native: Form = {
  flag: "--native",
  folders: ["blood", "src", "dev", "scripts"],
  ready: () => undefined,
  async build(out, blood) {
    const compile = ["blood", "build", "native.main", "-o", out];
    const [client, typescript] = await Promise.all([
      blood
        ? failure(inShell(Bun.which("blood") ?? "", ...compile))
        : undefined,
      broken(extension),
    ]);
    return client ?? typescript;
  },
  command: (built) => program(built),
};
