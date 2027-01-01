// A home, a project and a profile of their own, and both clients started in them. For
// wasm-launch.ts and its scenes.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bunFlags, isolatedEnv } from "../tui/platform.ts";
import { nativeTerminal } from "./wasm-terminal.ts";

/** `client` is what dev/wasm.ts takes. */
export function sandbox(client: string) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "hand-launch-")));
  const cwd = join(home, "project");
  const agent = join(home, "agent");
  mkdirSync(join(cwd, ".pi-hand"), { recursive: true });
  mkdirSync(join(agent, "extensions"), { recursive: true });
  const env = { ...isolatedEnv(home, agent), LANG: "C.UTF-8" };
  const command = [
    process.execPath,
    ...bunFlags,
    join(import.meta.dir, "../dev/wasm.ts"),
    client,
  ];
  const today = [
    process.execPath,
    ...bunFlags,
    join(import.meta.dir, "../tui/main.ts"),
  ];
  const size = { cols: 130, rows: 40 };
  return {
    home,
    cwd,
    agent,
    env,
    project: join(cwd, ".pi-hand/config.toml"),
    start: (args: Array<string>, more: NodeJS.ProcessEnv = {}) =>
      nativeTerminal([...command, ...args], cwd, { ...env, ...more }, size),
    /** Today's client asks the same before it starts. */
    startToday: (args: Array<string>) =>
      nativeTerminal([...today, ...args], cwd, env, size),
    /** Without a terminal: what it says and how it ends. */
    async refuse(args: Array<string>) {
      const run = Bun.spawn([...command, ...args], {
        cwd,
        env,
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
      });
      const said = await Promise.all([
        new Response(run.stdout).text(),
        new Response(run.stderr).text(),
      ]);
      return { code: await run.exited, said: said.join("") };
    },
  };
}
export type Box = ReturnType<typeof sandbox>;
export const bothClients = ({ start, startToday }: Box) =>
  process.platform === "win32" ? [start] : [start, startToday];
export type Running = Awaited<ReturnType<Box["start"]>>;
/** Runs `scene` in a client that is gone afterwards. */
export async function during(
  terminal: Running,
  scene: (terminal: Running) => Promise<void>,
) {
  try {
    await scene(terminal);
  } catch (error) {
    const screen =
      terminal.screen().trim() ||
      `Nothing. Written: ${JSON.stringify(terminal.raw().slice(-3000))}`;
    throw Error(`${String(error)}\n${screen}`, { cause: error });
  } finally {
    await terminal.close();
  }
}
export async function quit(terminal: Running) {
  terminal.keys("/quit");
  await terminal.waitFor("/quit");
  terminal.keys("Enter");
  assert.equal(await terminal.exit(8000), 0);
}
