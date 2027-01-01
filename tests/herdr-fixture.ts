// Runs `pi-hand setup herdr` in a temporary home, as a user types it. Nothing here starts the
// herdr app or looks at the real one's folder.
import { expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tree } from "./config-fixture.ts";

export const root = resolve(import.meta.dir, "..");
export const unix = test.skipIf(process.platform === "win32");
// Permission bits do not stop root.
export const user = test.skipIf(
  process.platform === "win32" || process.getuid?.() === 0,
);
export const png = join(root, "media/pi-hand-icon-256.png");
export const image = readFileSync(png);
export type Run = {
  /** What to type at the question. Without it there is no terminal. */
  answer?: string;
  /** What happens while the question is open. */
  during?: () => void;
  env?: Record<string, string>;
  /** What starts it, instead of the script of this checkout. */
  start?: Array<string>;
  /** What to type once more, as soon as this is on the screen. */
  then?: { at: string; type: string };
};
export type Tree = ReturnType<typeof tree>;
export async function run(
  t: Tree,
  args: Array<string>,
  { answer, during, env = {}, start = [join(root, "pi-hand")], then }: Run = {},
) {
  let said = "";
  let asked = 0;
  let more = then;
  const child = Bun.spawn([...start, ...args], {
    cwd: t.at(),
    env: {
      PATH: process.env.PATH,
      HOME: t.at(),
      PI_CODING_AGENT_DIR: t.at("agent"),
      TERM: "xterm-256color",
      ...env,
    },
    ...(answer === undefined
      ? { stdio: ["ignore", "pipe", "pipe"] }
      : {
          terminal: {
            cols: 400,
            rows: 50,
            data(terminal: Bun.Terminal, bytes: Uint8Array) {
              said += Buffer.from(bytes).toString();
              if (!asked && said.includes("Type yes")) {
                asked++;
                during?.();
                terminal.write(answer);
              }
              if (more && said.includes(more.at)) {
                terminal.write(more.type);
                more = undefined;
              }
            },
          },
        }),
  });
  const code = await child.exited;
  if (answer !== undefined) {
    child.terminal?.close();
    return { code, asked, text: said.replaceAll("\r\n", "\n") };
  }
  const { stdout, stderr } = child;
  const out = await new Response(stdout).text();
  return { code, asked, text: out + (await new Response(stderr).text()) };
}
export const setup = (t: Tree, more: Run = { answer: "yes\r" }) =>
  run(t, ["setup", "herdr"], more);
export const app = ".config/herdr-app";
export const file = `${app}/programs.json`;
export const picture = `${app}/my-icons/pi-hand.png`;
/** With the folder of the app, and with this programs.json in it. */
export async function home(
  text: string | undefined,
  check: (t: Tree) => Promise<void>,
) {
  const t = tree();
  try {
    t.dir(app);
    if (text !== undefined) {
      t.write(file, text);
    }
    await check(t);
  } finally {
    t.remove();
  }
}
export const read = (t: Tree, path = file) => readFileSync(t.at(path), "utf8");
/** Neither the file nor the folder has anything new. */
export function untouched(t: Tree, text: string | undefined) {
  expect(existsSync(t.at(file)) ? read(t) : undefined).toBe(text);
  expect(readdirSync(t.at(app))).toEqual(
    text === undefined ? [] : ["programs.json"],
  );
}
