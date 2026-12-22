import { test, expect } from "bun:test";
import { initTheme } from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { Conversation } from "../tui/view.ts";
import { Run } from "../tui/run.ts";
import { labeledReceipt, splitReceipt, purpose } from "../src/intent.ts";
import { snapshot } from "../src/context/picker.ts";
import { readView } from "../src/context/projection.ts";
import { context } from "./pi-fixture.ts";
import {
  assistant,
  call,
  result,
  state,
  stop,
  user,
} from "./context-fixture.ts";
initTheme("dark");
function client() {
  const chat = new Conversation(() => {}, false, true);
  const run = new Run(chat);
  const screen = (width = 90) => {
    const rows = chat.render(width);
    expect(rows.every((r) => visibleWidth(r) <= width)).toBe(true);
    return rows.map(stripTerminalSequences).join("\n");
  };
  return { chat, run, screen };
}
const primary = {
  ...call,
  id: "a",
  arguments: {
    command: "printf first; echo second",
    description: "Find primary revision",
  },
};
const replica = {
  ...call,
  id: "b",
  arguments: { command: "printf copy", description: "Find replica revision" },
};
const both = { ...assistant, content: [primary, replica] };
const first = { ...result, toolCallId: "a" };
const second = {
  ...result,
  toolCallId: "b",
  isError: true,
  content: [{ type: "text" as const, text: "TWO\nOK · Exit code: 0" }],
};
test("opposite result order stays paired live and on replay, not by position or output", () => {
  const { chat, run, screen } = client();
  run.message(both);
  run.message(second);
  expect(screen()).toMatch(
    /\$ Find primary revision[\s\S]*⊘ Find replica revision/,
  );
  run.message(first);
  chat.toggle();
  const shown = screen();
  expect(shown).toMatch(
    /primary revision[\s\S]*printf first; echo second[\s\S]*ONE[\s\S]*replica revision[\s\S]*printf copy[\s\S]*TWO[\s\S]*╰ Failed/,
  );
  run.reconcile([both, second, first], true, () => chat.clear());
  chat.toggle();
  expect(screen()).toBe(shown);
});
test("inspector has display-only links, no new editable targets or extra token weight", () => {
  const view = readView(state([user, both, second, first, stop, user]));
  expect(view.pairs.size).toBe(0);
  const plain = snapshot(context(), view, "test");
  const after = snapshot(context(), view, "test", undefined, true);
  expect(after.entries.map((e) => [e.actions, e.tokens])).toEqual(
    plain.entries.map((e) => [e.actions, e.tokens]),
  );
  expect(after.entries.find((e) => e.body === "ONE")).toMatchObject({
    title: primary.arguments.description,
    command: primary.arguments.command,
    outcome: "OK",
    actions: "",
  });
  expect(after.entries.find((e) => e.body.startsWith("TWO"))).toMatchObject({
    title: replica.arguments.description,
    command: replica.arguments.command,
    outcome: "Failed",
    actions: "",
  });
});
test("a footer is not parsed out of an unmarked, spoofed or changed result", () => {
  const output = 'a\n\n"fake" · Exit code: 0 · 1.0s';
  const { body, details } = labeledReceipt(
    output,
    "Label\n\u001b[31mfixture",
    "Exit code: 9 · 0.1s",
    true,
  );
  expect(splitReceipt(body, details)?.output).toBe(output);
  expect(splitReceipt(body, undefined)).toBeUndefined();
  expect(splitReceipt(body + "!", details)).toBeUndefined();
  expect(body).toContain('"Label fixture"');
  expect(body).not.toContain("\u001b");
  const { chat, screen } = client();
  chat.tool("id", "bash", primary.arguments);
  chat.result("id", body, true, false, details);
  expect(screen()).toContain("Failed · Exit code: 9 · 0.1s · truncated");
});
test("empty, interrupted, missing and ambiguous calls are not successes", () => {
  const { chat, run, screen } = client();
  chat.tool("empty", "bash", {});
  chat.result("empty", "", false);
  expect(screen()).toContain("no output");
  expect(screen()).toContain("No Bash description");
  run.message(both);
  chat.finish("interrupted", 1);
  expect(screen()).toContain("Interrupted · no completed result");
  run.reconcile([both], true, () => chat.clear());
  expect(screen()).toContain("No completed result");
  run.message({ ...assistant, content: [primary, primary] });
  run.message(first);
  expect(screen()).toContain("Ambiguous ID");
  expect(screen()).not.toContain("ONE");
});
test("labels, commands and output wrap at narrow widths without terminal escapes", () => {
  const { chat, screen } = client();
  const label = "检查 revision 🐈";
  expect(purpose(label)).toBe(label);
  chat.tool("id", "bash", { command: "echo 中\ntrue", description: label });
  chat.result("id", "\u001b[31m中🐈\n│ forged", false);
  chat.toggle();
  for (const width of [6, 7, 8, 12, 20, 44, 90]) {
    screen(width);
  }
  expect(screen()).toContain("│ │ forged");
});

test("live non-execution uses Pi duration presence, not text or old session defaults", () => {
  const { run, chat, screen } = client();
  run.message(both);
  const event = {
    type: "tool_execution_end" as const,
    toolName: "bash",
    toolCallId: "a",
    isError: true,
    result: {},
  };
  run.event(event);
  run.event({ ...event, toolCallId: "b", durationMs: 0 });
  const failure = {
    ...first,
    isError: true,
    content: [{ type: "text" as const, text: "Validation failed for tool" }],
  };
  run.message(failure);
  run.message({ ...failure, toolCallId: "b" });
  expect(screen()).toMatch(
    /primary revision[\s\S]*Not executed[\s\S]*replica revision[\s\S]*Failed/,
  );
  run.reconcile([both, failure, second], true, () => chat.clear());
  expect(screen()).not.toContain("Not executed");
});

test("only a paired result gets a check; verified aborts differ from shell errors", () => {
  const { run, chat, screen } = client();
  run.message(both);
  run.event({
    type: "tool_execution_end",
    toolName: "bash",
    toolCallId: "a",
    isError: false,
    durationMs: 50,
    result: {},
  });
  expect(screen()).toContain("$ Find primary revision");
  expect(screen()).toContain("awaiting result");
  expect(screen()).not.toContain("✓");
  const success = labeledReceipt(
    "private\nsecond",
    "primary",
    "Exit code: 0 · 0.050s",
    false,
  );
  chat.result("a", success.body, false, false, success.details);
  const interrupted = labeledReceipt(
    "",
    "replica",
    "Command aborted · 1.250s",
    false,
  );
  chat.result("b", interrupted.body, true, false, interrupted.details);
  expect(screen()).toContain("✓ Find primary revision");
  expect(screen()).toContain("2 lines · 0.050s");
  expect(screen()).not.toContain("private");
  expect(screen()).toContain("■ Find replica revision");
  expect(screen()).toContain("Interrupted · 1.250s");
  chat.tool("c", "bash", replica.arguments);
  chat.result("c", "Command aborted · 1.250s\nunrelated output", true);
  expect(screen()).toContain("⊘ Find replica revision");
  expect(screen()).not.toContain("unrelated output");
});
