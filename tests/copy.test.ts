import { Run } from "../tui/run.ts";
import { assistantMessage } from "./messages.ts";
import { expect, test } from "bun:test";
import { initTheme } from "@earendil-works/pi-coding-agent";
import {
  stripTerminalSequences as plain,
  visibleWidth,
} from "@earendil-works/pi-tui";
import type { TuiMouseEvent } from "@earendil-works/pi-tui";
import { labeledReceipt } from "../src/intent.ts";
import { CopyControls, copyText, copyWhereSeen } from "../tui/copy.ts";
import type { Source } from "../tui/copy.ts";
import { Conversation } from "../tui/view.ts";
import { CommandMenu } from "../tui/commands.ts";
import { required } from "./required.ts";
initTheme("dark");
function sample(simple = true) {
  const writes: Array<Source["value"]> = [];
  const chat = new Conversation(() => {}, false, simple);
  const copy = new CopyControls(
    () => {},
    async (value) => {
      writes.push(value);
    },
  );
  chat.copy = copy;
  const screen = (width = 60) => chat.render(width).map(plain);
  const mouse = (type: TuiMouseEvent["type"], label: string, width = 60) => {
    const rows = screen(width);
    const y = rows.findIndex((row) => row.includes(label));
    const line = required(rows[y]);
    const x = visibleWidth(
      line.slice(0, line.indexOf(label) + label.length - 1),
    );
    return chat.handleMouse({
      x,
      y,
      screenX: x,
      screenY: y,
      type,
      button: "left",
      ctrl: false,
      alt: false,
      shift: false,
      width,
      height: rows.length,
    });
  };
  return { chat, copy, writes, screen, mouse };
}
const table = "| Heading | 金 |\n|---|---|\n| a │ b | 20 |";
const code = "### literal\n\treturn '中'\n" + "x".repeat(92);
const markdown = `### Real heading\n\n${table}\n\n~~~text\n${code}\n~~~\n\nDone.`;
test("rendered headings and text fences hide scaffolding; original copy targets survive wrap and resize", async () => {
  const { chat, copy, writes, screen, mouse } = sample();
  chat.delta(markdown);
  expect(screen().join("\n")).not.toContain("### Real");
  chat.endDelta();
  chat.prose(markdown);
  for (const width of [7, 16, 33, 60, 95]) {
    expect(screen(width).every((row) => visibleWidth(row) <= width)).toBe(true);
  }
  const shown = screen().join("\n");
  expect(shown).not.toMatch(/### Real|```|~~~/u);
  expect(shown).toContain("### literal");
  expect(shown).toContain("┌─");
  for (const type of ["move", "press", "drag", "release"] as const) {
    mouse(type, "code ⧉");
  }
  expect(writes).toEqual([]);
  expect(copy.hint).toBe("Copy code");
  mouse("click", "md ⧉");
  await Promise.resolve();
  expect(copy.hint).toBe("✓ Copied markdown");
  mouse("click", "table ⧉", 33);
  await Promise.resolve();
  mouse("click", "code ⧉", 95);
  await Promise.resolve();
  expect(writes).toEqual([markdown, table, code]);
  chat.clear();
  expect(copy.hint).toBeUndefined();
});
test("a single code block has independent whole reply and raw body actions", async () => {
  const { chat, writes, mouse, screen } = sample();
  const text = "```text\n" + code + "\n```";
  chat.prose(text);
  mouse("click", "code ⧉");
  await Promise.resolve();
  mouse("click", "md ⧉");
  await Promise.resolve();
  expect(writes).toEqual([code, text]);
  chat.prose("\tindented");
  expect(screen().join("")).toContain("indented");
  expect(copyText("\u001b[31mred\u001b[0m\tend\n")).toBe("red\tend\n");
});
test("command and output targets do not collapse the tool or copy verified receipt metadata", async () => {
  for (const simple of [true, false]) {
    const { chat, screen, writes, mouse } = sample(simple);
    const command = "printf abc; echo done";
    chat.tool("id", "bash", { command, description: "Short purpose" });
    const output = "line 1\nline 2\n\nExit code: 0 · 42.0s\n";
    const { body, details } = labeledReceipt(
      output,
      "Short purpose",
      "Exit code: 0 · 0.1s",
      false,
    );
    chat.result("id", body, false, false, details);
    expect(screen().join("")).not.toContain("⧉");
    chat.toggle();
    mouse("click", "⧉");
    await Promise.resolve();
    mouse("click", "⧉");
    await Promise.resolve();
    expect(writes).toEqual([command, output]);
    expect(screen().join("")).toContain("line 2");
  }
});
test("picker cancellation, stale session choices and failed writes never announce success", async () => {
  const { chat, copy, writes, screen, mouse } = sample();
  const menu = new CommandMenu(() => 20);
  chat.prose(markdown);
  screen(8);
  expect(copy.choose(menu)).toBe(true);
  menu.handle(
    "\u001b",
    "",
    () => {},
    () => {},
  );
  expect(writes).toEqual([]);
  copy.choose(menu);
  chat.clear();
  menu.handle(
    "\r",
    "",
    () => {},
    () => {},
  );
  expect(writes).toEqual([]);
  chat.copy = new CopyControls(
    () => {},
    async () => {
      throw Error("private helper error");
    },
  );
  chat.prose("hello");
  mouse("click", "md ⧉");
  await Promise.resolve();
  expect(chat.copy.hint).toBe("Copy failed · Markdown clipboard unavailable");
});

test("collapsing tools dismisses their copy choices and clears the filter", () => {
  const { chat, screen, mouse, copy } = sample();
  const menu = new CommandMenu(() => 20);
  chat.tool("1", "bash", {
    command: "echo hello",
    description: "Read greeting",
  });
  chat.result("1", "hello", false);
  chat.toggle();
  screen();
  let filter = "Output";
  copy.choose(menu, () => {
    filter = "";
  });
  menu.change(filter);
  chat.toggle();
  expect(menu.choosing).toBe(false);
  expect(filter).toBe("");
  chat.toggle();
  screen();
  copy.choose(menu);
  mouse("click", "Read greeting");
  expect(menu.choosing).toBe(false);
});
test("multipart assistant has one Markdown action and individual block actions", () => {
  const { chat, screen, mouse, writes } = sample();
  const block = "```sh\necho hi\n```";
  new Run(chat).message(
    assistantMessage({
      content: [
        { type: "text", text: "Intro" },
        { type: "thinking", thinking: "not included" },
        { type: "text", text: block },
      ],
    }),
  );
  const rows = screen();
  expect(rows.filter((row) => row.includes("md ⧉"))).toHaveLength(1);
  expect(rows.join(" ")).toContain("code ⧉");
  mouse("click", "md ⧉");
  expect(writes).toEqual(["Intro\n\n" + block]);
});

test("a disputed fallback rejects old clicks and suppresses an in-flight copy receipt", async () => {
  const { chat, writes } = sample();
  const pending = Promise.withResolvers<void>();
  const copy = new CopyControls(
    () => {},
    async (value) => {
      writes.push(value);
      await pending.promise;
    },
  );
  chat.copy = copy;
  chat.tool("q", "bash", { command: 'pi-hand:ask {"text":"Proceed?"}' });
  chat.result("q", "FIRST", false);
  chat.toggle();
  const rows = chat.render(80).map(plain);
  const y = rows.findIndex((row) => row.includes("FIRST") && row.includes("⧉"));
  const row = required(rows[y]);
  const x = visibleWidth(row.slice(0, row.indexOf("⧉")));
  const click = () =>
    chat.handleMouse({
      type: "click",
      button: "left",
      x,
      y,
      screenX: x,
      screenY: y,
      width: 80,
      height: rows.length,
      ctrl: false,
      shift: false,
      alt: false,
    });
  click();
  expect(writes).toEqual(["FIRST"]);
  chat.result("q", "SECOND", false);
  pending.resolve();
  await Bun.sleep(0);
  expect(copy.hint).toBeUndefined();
  click();
  expect(writes).toEqual(["FIRST"]);
});
test("in herdr, Pi also sends a copy to whoever looks", async () => {
  const seen: Array<string | undefined> = [];
  for (const env of [
    { HC_TERMINAL_ID: "t1" },
    {},
    { HC_TERMINAL_ID: "t1", PI_CLIPBOARD_OSC52: "0" },
  ]) {
    const vars: NodeJS.ProcessEnv = { ...env };
    const copy = () => {
      seen.push(vars.PI_CLIPBOARD_OSC52);
      return Promise.reject(Error("no clipboard"));
    };
    // Also after a failure nothing of it stays for the programs that start later.
    await expect(copyWhereSeen("text", vars, copy)).rejects.toThrow();
    expect(vars).toEqual(env);
  }
  expect(seen).toEqual(["1", undefined, "0"]);
});
