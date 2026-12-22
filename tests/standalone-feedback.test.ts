import { monochrome } from "../tui/activity.ts";
import { assistantMessage, tokens } from "./messages.ts";
import { test, expect } from "bun:test";
import { initTheme } from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { continuation } from "../tui/dev-handoff.ts";
import { ModelReceipt } from "../tui/edit-stage.ts";
import { Run } from "../tui/run.ts";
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
    if (open) {
      chat.toggle();
    }
    const rendered = chat.render(100).join("\n");
    expect(rendered).toContain(
      paint("muted", " · ") + paint("error", "1 failed"),
    );
    expect(rendered).toContain(paint("accent", open ? "$ " : "$ false"));
    expect(stripTerminalSequences(rendered)).toContain("$ false");
    expect(rendered).toContain(paint("muted", "missing file"));
    expect(rendered).toContain(paint("muted", "Exit code: 1 · 0.001s"));
  }
});

test("a divider separates an expanded command from output, not from running or folded rows", () => {
  const chat = new Conversation(() => {});
  chat.tool("1", "bash", { command: "echo hello" });
  chat.toggle();
  expect(display(chat)).not.toContain("──");
  new Run(chat).message({
    role: "toolResult",
    toolName: "bash",
    toolCallId: "1",
    timestamp: 1,
    isError: false,
    details: { piHandSeparator: "hello\n\n\nworld\n".length },
    content: [
      { type: "text", text: "hello\n\n\nworld\n\n\nExit code: 0 · 0.003s" },
    ],
  });
  const rows = display(chat)
    .split("\n")
    .map((line) => line.trimEnd());
  expect(rows.slice(2)).toEqual([
    " │  $ echo hello",
    " │  " + "─".repeat(24),
    " │  hello",
    " │",
    " │",
    " │  world",
    " │",
    " │  Exit code: 0 · 0.003s",
  ]);
  expect(display(chat, 16)).toContain(" │  " + "─".repeat(12));
  chat.toggle();
  expect(display(chat)).not.toContain("──");
});

test("status lookalikes in unmarked Bash output retain every blank row", () => {
  for (const details of [
    undefined,
    { piHandSeparator: -1 },
    { piHandSeparator: 100 },
  ]) {
    const chat = new Conversation(() => {});
    chat.tool("1", "bash", { command: "printf sample" });
    chat.toggle();
    new Run(chat).message({
      role: "toolResult",
      toolName: "bash",
      toolCallId: "1",
      timestamp: 1,
      isError: false,
      details,
      content: [{ type: "text", text: "one\n\n\nExit code: 0 · 0.001s" }],
    });
    expect(
      display(chat)
        .split("\n")
        .slice(-4)
        .map((row) => row.trimEnd()),
    ).toEqual([" │  one", " │", " │", " │  Exit code: 0 · 0.001s"]);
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
  for (const row of output) {
    expect(expanded).toContain(row);
  }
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
  for (const width of [32, 33]) {
    expect(display(chat, width)).toContain("unexpected hue");
  }
});

test("attachments start directly below the caption without adding prompt rows", () => {
  const image = { type: "image", mimeType: "image/png", data: "AA==" } as const;
  for (const caption of ["looking good!", "first\nsecond"]) {
    const chat = new Conversation(() => {});
    const run = new Run(chat);
    run.message({
      role: "user",
      timestamp: 1,
      content: [{ type: "text", text: caption }, image, image],
    });
    const rows = display(chat)
      .split("\n")
      .map((row) => row.trimEnd());
    expect(rows.slice(0, -2)).toEqual([
      "",
      ...caption.split("\n").map((line, i) => (i ? "   " : " › ") + line),
    ]);
    for (const row of rows.slice(-2)) {
      expect(row).toContain("image/png");
    }
  }
});

test("reload receipt has blank lines around it and retains timing at narrow widths", () => {
  const chat = new Conversation(() => {});
  chat.finish("completed", 1);
  chat.reloaded(true, 854);
  expect(display(chat)).toEndWith(" ╰─ ♻️ Session restored in 0.9s\n");
  chat.user("open a PR");
  chat.user("next prompt");
  expect(
    display(chat)
      .split("\n")
      .map((line) => line.trimEnd())
      .slice(-5),
  ).toEqual([
    " ╰─ ♻️ Session restored in 0.9s",
    "",
    " › open a PR",
    "",
    " › next prompt",
  ]);
  chat.reloaded(false, Number.NaN);
  const rows = chat.render(80);
  expect(rows.at(-2)).toContain(paint("success", "♻️"));
  expect(display(chat)).toContain(
    " ╰─ ✓ Worked for 1.0s\n │\n ╰─ ♻️ Session restored in 0.9s\n\n › open a PR",
  );
  expect(display(chat, 26)).toContain("♻️ Restored in 0.9s");
  expect(display(chat)).not.toContain("NaN");
});

test("only the dev continuation following a marked reply gets a self-prompt label", () => {
  const reply = assistantMessage({
    role: "assistant",
    stopReason: "stop",
    errorMessage: undefined,
    usage: tokens(1),
    content: [
      { type: "text", text: "Handoff after reload: check the result." },
    ],
  });
  const prompt = { role: "user", content: continuation, timestamp: 1 } as const;
  for (const dev of [false, true]) {
    const chat = new Conversation(() => {});
    const run = new Run(chat, dev);
    run.message(prompt);
    run.message(reply);
    run.message({ role: "system", content: "update", timestamp: 1 });
    run.message(prompt);
    expect(display(chat).split("[Self-prompt]").length - 1).toBe(dev ? 1 : 0);
    expect(display(chat)).toContain("› [pi-hand dev reload]");
    if (dev) {
      const lines = chat.render(40);
      const start = lines.findIndex((line) => line.includes("[Self-prompt]"));
      expect(start).toBeGreaterThan(0);
      for (const line of lines.slice(start)) {
        const plain = stripTerminalSequences(line).trimEnd();
        expect(line).toContain(paint("handoff", plain));
      }
    }
  }
});

function meteredMessage() {
  return {
    role: "assistant",
    api: "openai-completions",
    model: "synthetic",
    provider: "fixture",
    timestamp: 1,
    content: [{ type: "text", text: "previous response" }],
    stopReason: "stop",
    usage: {
      input: 31,
      output: 13,
      cacheRead: 70,
      cacheWrite: 5,
      totalTokens: 119,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
  } satisfies Parameters<Run["message"]>[0];
}
test("history can redraw a live response without counting it or settling from an old error", () => {
  const chat = new Conversation(() => {});
  const run = new Run(chat);
  const message = meteredMessage();
  run.event({ type: "agent_start" });
  const update = (input: number, output: number) =>
    run.event({
      type: "message_update",
      usage: { ...message.usage, input, output },
      assistantMessageEvent: { type: "start" },
    });
  update(24, 1);
  update(29, 3);
  expect(run.turnTokens).toEqual({
    fresh: 29,
    cached: 70,
    written: 5,
    output: 3,
  });
  run.message(message);
  run.reconcile([message], true, () => chat.clear());
  expect(run.turnTokens).toEqual({
    fresh: 31,
    cached: 70,
    written: 5,
    output: 13,
  });
  update(11, 2);
  expect(run.turnTokens).toEqual({
    fresh: 42,
    cached: 140,
    written: 10,
    output: 15,
  });
  run.message(message);
  expect(run.turnTokens).toEqual({
    fresh: 62,
    cached: 140,
    written: 10,
    output: 26,
  });
  run.reconcile([{ ...message, stopReason: "error" }], false, () =>
    chat.clear(),
  );
  expect(display(chat)).toContain("previous response");
  expect(run.event({ type: "agent_settled", aborted: false })).toBe(
    "completed",
  );
  run.event({ type: "agent_start" });
  expect(run.turnTokens).toEqual({
    fresh: 0,
    cached: 0,
    written: 0,
    output: 0,
  });
});

test("model edits share one rail branch with the wrapped undo notice", () => {
  const chat = new Conversation(() => {});
  const screen = (width = 80) =>
    display(chat, width)
      .split("\n")
      .map((line) => line.trimEnd())
      .join("\n");
  let moving = true;
  const notice =
    "Model context saved: exclude a12 (automatic) · /hand context undo";
  chat.prose("Before");
  chat.modelEdit(
    new ModelReceipt(
      { actor: "model", before: 72_000, after: 39_000, window: 100_000 },
      () => moving,
    ),
  );
  chat.modelSaved(notice);
  chat.prose("After");
  expect(screen()).toContain(` ├─ Before\n │\n ├─ ${notice}\n │\n ├─ After`);
  moving = false;
  expect(screen(106)).toContain(
    ` ├─ Before\n │\n ├─ ◆ The model edited its own context · ~72.0K → ~39.0K message tokens\n │  ${notice}\n │\n ├─ After`,
  );
  const narrow = display(chat, 32).split("\n");
  expect(narrow).toContain(" ├─ ◆ Context edited");
  expect(narrow.slice(4, -2).every((line) => line.startsWith(" │  "))).toBe(
    true,
  );
  chat.modelSaved(notice);
  expect(screen()).toEndWith(` ├─ After\n │\n ├─ ${notice}`);
});

test("provider and retry errors stay on the rail and count adjacent repeats only", () => {
  const chat = new Conversation(() => {});
  const run = new Run(chat);
  const errorMessage = "Codex error: Overloaded.\nTry again later.";
  const failed = assistantMessage({ stopReason: "error", errorMessage });
  run.message(failed);
  run.message(failed);
  const mark = monochrome ? "! " : "";
  run.event({
    type: "auto_retry_end",
    attempt: 1,
    success: false,
    finalError: errorMessage,
  });
  expect(display(chat)).toBe(
    ` │\n ├─ ${mark}Codex error: Overloaded.\n │  Try again later. · ×2`,
  );
  expect(display(chat, monochrome ? 18 : 16)).toStartWith(
    ` │\n ├─ ${mark}Codex error:\n │  Overloaded.\n │  Try again`,
  );
  chat.note("Status");
  run.message(failed);
  expect(display(chat)).toEndWith(
    ` Status\n │\n ├─ ${mark}Codex error: Overloaded.\n │  Try again later.`,
  );
  chat.clear();
  run.message(failed);
  expect(display(chat)).toBe(
    ` │\n ├─ ${mark}Codex error: Overloaded.\n │  Try again later.`,
  );
});
