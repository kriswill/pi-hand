// What `ph help` prints, in both of its forms and with the user's own highlight.
import { expect, test } from "bun:test";
import { symlinkSync } from "node:fs";
import { join, resolve } from "node:path";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { flags, page } from "../tui/help.ts";
import { usage } from "../tui/options.ts";
import { commands } from "../tui/words.ts";
import { tree } from "./config-fixture.ts";

test("the page names every command and fits in 80 columns, with either name", () => {
  for (const called of ["ph", "pi-hand"]) {
    const text = page(called, false);
    const lines = text.split("\n");
    expect(Math.max(...lines.map(visibleWidth))).toBeLessThanOrEqual(80);
    for (const { name, about } of commands) {
      expect(
        lines.filter(
          (line) =>
            line.startsWith(`  ${called} ${name} `) && line.includes(about),
        ),
      ).toHaveLength(1);
    }
  }
  expect(page("ph", false)).toContain(
    "  ph wasm [COMMAND]    Use the next client, for example: ph wasm resume ID\n",
  );
  expect(flags(false)).toBe(
    `${usage}\nType / for commands, /help for controls or ? for shortcuts.`,
  );
});

const root = resolve(import.meta.dir, "..");
const tangerine = "\u001b[38;2;255;149;0m";
/** The real launcher, called ph. */
async function run(
  t: ReturnType<typeof tree>,
  args: Array<string>,
  { terminal = true, env = {} } = {},
) {
  let said = "";
  const child = Bun.spawn([t.at("ph"), ...args], {
    cwd: t.at(),
    env: {
      PATH: process.env.PATH,
      HOME: t.at(),
      PI_CODING_AGENT_DIR: t.at("agent"),
      TERM: "xterm-256color",
      ...env,
    },
    ...(terminal
      ? {
          terminal: {
            cols: 200,
            rows: 50,
            data: (_: unknown, bytes: Uint8Array) =>
              void (said += Buffer.from(bytes).toString()),
          },
        }
      : { stdio: ["ignore", "pipe", "pipe"] }),
  });
  const code = await child.exited;
  if (terminal) {
    child.terminal?.close();
    return { code, text: said.replaceAll("\r\n", "\n") };
  }
  const { stdout, stderr } = child;
  const out = await new Response(stdout).text();
  return { code, text: out + (await new Response(stderr).text()) };
}
test.skipIf(process.platform === "win32")(
  "colors change no word, and follow the saved highlight",
  async () => {
    const t = tree();
    try {
      symlinkSync(join(root, "pi-hand"), t.at("ph"));
      for (const args of [["help"], ["help", "flags"], ["updtae"]]) {
        const plain = await run(t, args, { terminal: false });
        const bare = await run(t, args, { env: { NO_COLOR: "1" } });
        const colored = await run(t, args);
        expect(plain.text).not.toContain("\u001b");
        expect(bare).toEqual(plain);
        expect(stripTerminalSequences(colored.text)).toBe(plain.text);
        expect(colored.text).toContain(tangerine);
        expect(plain.code).toBe(args[0] === "updtae" ? 1 : 0);
      }
      const { text } = await run(t, ["help"], { terminal: false });
      expect(text).toBe(`${page("ph", false)}\n`);
      const wrong = await run(t, ["updtae"]);
      expect(wrong.text).toBe(
        `Unknown command: updtae. Did you mean "${tangerine}update\u001b[39m"?\n`,
      );
      // Readable on dark, as it is. On light, the clients darken it.
      const file = "agent/pi-hand-theme.json";
      t.write(file, '{"mode":"dark","accent":"#b38bff"}');
      const violet = "\u001b[38;2;179;139;255m";
      expect((await run(t, ["help"])).text).toContain(violet);
      expect((await run(t, ["updtae"])).text).toContain(violet);
      expect((await run(t, ["help"], { terminal: false })).text).toBe(text);
      t.write(file, '{"mode":"light","accent":"#b38bff"}');
      const light = (await run(t, ["help"])).text;
      expect(light).not.toContain(violet);
      expect(stripTerminalSequences(light)).toBe(text);
      for (const broken of ["{", '{"accent":7}', "[]"]) {
        t.write(file, broken);
        const said = await run(t, ["help"]);
        expect(said.code).toBe(0);
        expect(said.text).toContain(tangerine);
      }
    } finally {
      t.remove();
    }
  },
  30_000,
);
