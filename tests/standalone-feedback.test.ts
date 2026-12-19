import { test, expect } from "bun:test";
import { initTheme } from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { Conversation, paint } from "../tui/view.ts";
initTheme("dark");
const display = (chat: Conversation, width = 80) => {
  const rows = chat.render(width);
  expect(rows.every((line) => visibleWidth(line) <= width)).toBe(true);
  return rows.map(stripTerminalSequences).join("\n");
};

test("only the failure count is red in folded and expanded shell runs", () => {
  const chat = new Conversation(() => {});
  chat.tool("1", "bash", { command: "true" });
  chat.result("1", "ok", false);
  chat.tool("2", "bash", { command: "false" });
  chat.result("2", "missing file\n\nExit code: 1 · 0.001s", true);
  for (const open of [false, true]) {
    if (open) chat.toggle();
    const rendered = chat.render(100).join("\n");
    expect(rendered).toContain(
      paint("muted", " · ") + paint("error", "1 failed"),
    );
    expect(rendered).toContain(paint("accent", "$ false"));
    expect(rendered).toContain(paint("muted", "missing file"));
    expect(rendered).toContain(paint("muted", "Exit code: 1 · 0.001s"));
  }
});

test("failed tools lead with validation or status, keep the tail, and expand losslessly", () => {
  const chat = new Conversation(() => {});
  chat.tool("1", "bash", { command: "printf one" });
  chat.result(
    "1",
    'Validation failed for tool "bash":\n  - description: max 160\n\nReceived arguments:\n' +
      "a".repeat(999) +
      "END_ARGS",
    true,
  );
  chat.tool("2", "bash", { command: "printf two" });
  chat.result(
    "2",
    "start of output\n" +
      "long ".repeat(500) +
      "last message\n\nExit code: 9 · 0.001s",
    true,
  );
  const folded = display(chat, 40);
  expect(folded).toMatch(
    /max 160[\s\S]*printf one[\s\S]*Exit code: 9[\s\S]*last message[\s\S]*printf two/,
  );
  expect(folded).not.toContain("END_ARGS");
  chat.toggle();
  const open = display(chat);
  expect(open).toContain("END_ARGS");
  expect(open).toContain("start of output");
});

test("fold only Pi-shaped skill expansions, with operator arguments visible", () => {
  const chat = new Conversation(() => {});
  const name = '<skill name="plan" location="/tmp/plan/SKILL.md">';
  chat.user(
    `${name}\nReferences are relative to /tmp/plan.\n\nBODY\n</skill>\n\nmy request`,
  );
  const folded = display(chat);
  expect(folded).toContain("/skill:plan my request");
  expect(folded).not.toContain("BODY");
  chat.toggle();
  expect(display(chat)).toContain("BODY");
  chat.clear();
  chat.user(`${name}\nliteral tag\n</skill>`);
  expect(display(chat)).toContain("literal tag");
});

test("a final Bash status wins over empty output and validation-like shell text", () => {
  for (const text of [
    "",
    'Validation failed for tool "test":\n' + "detail\n".repeat(10) + "\n",
  ]) {
    const chat = new Conversation(() => {});
    chat.tool("x", "bash", { command: "test -f missing" });
    chat.result("x", text + "Exit code: 9 · 0.001s", true);
    expect(display(chat)).toMatch(
      /Exit code: 9 · 0.001s[\s\S]*\$ test -f missing/,
    );
  }
});

test("a failed check stays visible above a long run of passing checks", () => {
  const chat = new Conversation(() => {});
  chat.tool("x", "bash", { command: "verify dashboard" });
  const output = [
    "ok   script 1 parses",
    "FAIL missing palette",
    "ok   no auto state",
    "ok   style tags balanced",
    "ok   fragment 1",
    "ok   fragment 2",
    "ok   fragment 3",
    "ok   no contents rail",
  ];
  chat.result("x", output.join("\n") + "\n\nExit code: 1 · 0.028s", true);
  for (const width of [32, 80]) {
    const folded = display(chat, width);
    expect(folded).toMatch(
      /Exit code: 1 .*\n.*FAIL missing palette[\s\S]*ok {3}no contents rail/,
    );
    expect(folded.match(/FAIL missing palette/g)).toHaveLength(1);
  }
  chat.toggle();
  const expanded = display(chat);
  for (const row of output) expect(expanded).toContain(row);
});

test("prefer the latest explicit diagnostic, without repeating one already in the tail", () => {
  for (const suffix of ["done", "ok\n".repeat(12) + "done"]) {
    const chat = new Conversation(() => {});
    chat.tool("x", "bash", { command: "run checks" });
    chat.result(
      "x",
      `FAIL old\n${"ok\n".repeat(8)}  error: new\n${suffix}\n\nExit code: 2 · 0.123s`,
      true,
    );
    const text = display(chat, 32);
    expect(text.match(/error: new/g)).toHaveLength(1);
    expect(text).not.toContain("FAIL old");
    expect(text).toContain("done");
  }
});

test("a wrapped passing row cannot stand in for the actual diagnostic", () => {
  const chat = new Conversation(() => {});
  chat.tool("x", "bash", { command: "verify" });
  const prefix = "FAIL dashboard palette check";
  chat.result(
    "x",
    `${prefix} unexpected hue\n${"ok pass\n".repeat(8)}ok   ${"x".repeat(24)} ${prefix} example\nok done\n\nExit code: 1 · 0.001s`,
    true,
  );
  for (const width of [32, 33])
    expect(display(chat, width)).toContain("unexpected hue");
});
