import { expect, test } from "bun:test";
import {
  initTheme,
  SessionManager,
  estimateTokens,
} from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences } from "@earendil-works/pi-tui";
import { Conversation } from "../tui/view.ts";
import { Run } from "../tui/run.ts";
import { CopyControls } from "../tui/copy.ts";
import { CommandMenu } from "../tui/commands.ts";
import { snapshot } from "../src/context/picker.ts";
import { readView } from "../src/context/projection.ts";
import { response } from "./retained-fixture.ts";
import { context } from "./pi-fixture.ts";
import { assistant, call, user, result, stop } from "./context-fixture.ts";
import type { AssistantMessage } from "@earendil-works/pi-ai";
initTheme("dark");
const a = {
  ...call,
  id: "a",
  arguments: { command: "fixture lint", description: "Lint", extra: "EXTRA" },
};
const b = {
  ...call,
  id: "b",
  arguments: { command: "fixture test", description: "Tests" },
};
const answer = (content: AssistantMessage["content"]) => ({
  ...assistant,
  content,
});
const receipt = (toolCallId: string, text: string, toolName = "bash") => ({
  ...result,
  toolCallId,
  toolName,
  content: [{ type: "text" as const, text }],
});
const x = receipt("a", "FIRST"),
  y = receipt("a", "SECOND"),
  z = receipt("b", "GOOD"),
  wrong = receipt("a", "OTHER", "read");
type Message =
  | AssistantMessage
  | typeof user
  | (ReturnType<typeof receipt> & { details?: { piHandQuestion: number } });
function render(messages: Array<Message>) {
  const sm = SessionManager.inMemory();
  const chat = new Conversation(() => {}, false, true);
  const run = new Run(chat);
  for (const m of messages) {
    sm.appendMessage(m);
    run.message(m);
  }
  const show = () => {
    chat.toggle();
    return chat.render(80).map(stripTerminalSequences).join("\n");
  };
  const live = show();
  run.reconcile(messages, true, () => chat.clear());
  expect(show()).toBe(live);
  const view = readView(sm);
  const tokens = view.rows.reduce(
    (sum, r) => sum + estimateTokens(r.message),
    0,
  );
  const modes = [true, false].map((simple) => {
    const { entries } = snapshot(context(), view, "test", undefined, simple);
    expect(entries.reduce((n, e) => n + (e.tokens ?? 0), 0)).toBe(tokens);
    return entries;
  });
  return { live, modes };
}
function disputed(messages: Array<Message>) {
  const { live, modes } = render([user, ...messages, stop, user]);
  expect(live).not.toMatch(/FIRST|SECOND|OTHER|✓ Lint/);
  for (const entries of modes) {
    for (const text of ["FIRST", "SECOND", "OTHER"]) {
      if (
        messages.some(
          (m) => m.role === "toolResult" && m.content[0]?.text === text,
        )
      ) {
        const entry = entries.find((e) => e.body === text);
        expect(entry).toMatchObject({
          command: "",
          actions: "",
          role: "toolResult",
        });
        expect(entry?.outcome).toBeUndefined();
      }
    }
  }
  return { live, modes };
}
test("a second receipt retracts the attribution in both orders without exposing additional arguments", () => {
  for (const results of [
    [x, y],
    [y, x],
  ]) {
    const { live, modes } = disputed([answer([a]), ...results]);
    expect(
      modes[0]?.filter((e) => e.title === "Unmatched Bash result"),
    ).toHaveLength(2);
    expect(live).toContain("Ambiguous ID");
    for (const entries of modes) {
      expect(JSON.stringify(entries)).not.toContain("EXTRA");
      expect(entries.some((e) => e.body.includes("fixture lint"))).toBe(true);
    }
  }
});
test("mixed prose and a valid parallel sibling survive a dispute", () => {
  const { live, modes } = disputed([
    answer([{ type: "text", text: "Checking" }, a, b]),
    x,
    z,
    y,
  ]);
  expect(live).toMatch(/Checking[\s\S]*✓ Tests[\s\S]*GOOD/);
  expect(modes[0]?.find((e) => e.body === "GOOD")?.command).toBe(
    "fixture test",
  );
});
test("empty, duplicate, conflicting tools and response breaks cannot attach results", () => {
  disputed([answer([a, a]), x]);
  const empty = disputed([answer([{ ...a, id: "" }]), receipt("", "FIRST")]);
  expect(JSON.stringify(empty.modes[0])).not.toContain("Lint");
  for (const tail of [[wrong], [wrong, x], [x, wrong], [user, x], [stop, x]]) {
    disputed([answer([a]), ...tail]);
  }
  const other = { ...a, name: "read" };
  disputed([answer([other]), answer([a]), x, wrong]);
  for (const parts of [[a, other], [other, a], [other]]) {
    disputed([answer(parts), x]);
  }
});
test("a missing result does not taint another response or consume a valid sibling", () => {
  const { live, modes } = render([
    user,
    answer([a, b]),
    z,
    answer([a]),
    x,
    answer([a]),
    y,
    stop,
  ]);
  expect(live).toMatch(
    /No completed result[\s\S]*GOOD[\s\S]*FIRST[\s\S]*SECOND/,
  );
  for (const entries of modes) {
    expect(entries.filter((e) => e.command === "fixture lint")).toHaveLength(2);
  }
});
test("known conflict retires folded summary and expanded output copy before redraw", () => {
  const chat = new Conversation(() => {}, false, true);
  const copy = new CopyControls(
    () => {},
    async () => {
      throw Error("unexpected copy");
    },
  );
  chat.copy = copy;
  const run = new Run(chat);
  run.message({ ...answer([a]), usage: response(60).usage });
  run.message(x);
  chat.toggle();
  const screen = () => chat.render(80).map(stripTerminalSequences).join("\n");
  expect(screen()).toContain("FIRST");
  const menu = new CommandMenu(() => 20);
  expect(copy.choose(menu)).toBe(true);
  run.message(y);
  expect(run.turnTokens).toEqual({
    fresh: 60,
    cached: 30,
    written: 10,
    output: 5,
  });
  expect(menu.choosing).toBe(false);
  expect(copy.choose(menu)).toBe(true);
  expect(menu.render(80).join(" ")).not.toContain("FIRST");
  expect(menu.render(80).join(" ")).toContain("fixture lint");
  expect(screen()).not.toContain("FIRST");
  chat.toggle();
  expect(screen()).toContain("Ambiguous ID");
  expect(screen()).not.toContain("✓ Lint");
});
test("distinct wrong-tool collision leaves a real read sibling and question alone", () => {
  const q = {
    ...call,
    id: "q",
    arguments: { command: 'pi-hand:ask {"text":"Choose?"}' },
  };
  const { live } = render([
    user,
    answer([a, { ...b, name: "read" }, q]),
    x,
    wrong,
    receipt("b", "READ_OK", "read"),
    { ...receipt("q", "User answer: Yes"), details: { piHandQuestion: 1 } },
    stop,
  ]);
  expect(live).toContain("Ambiguous ID");
  expect(live).not.toMatch(/FIRST|OTHER/);
  expect(live).toContain("READ_OK");
  expect(live).toContain("You: Yes");
});
test("a replayed success cannot survive a subsequent conflicting live result", () => {
  const chat = new Conversation(() => {}, false, true);
  const run = new Run(chat);
  run.reconcile([user, answer([a]), x], true, () => chat.clear());
  chat.toggle();
  expect(chat.render(80).join("")).toContain("FIRST");
  run.message(y);
  const after = chat.render(80).map(stripTerminalSequences).join("\n");
  expect(after).toContain("Ambiguous ID");
  expect(after).not.toMatch(/FIRST|SECOND|✓ Lint/);
});

const question = {
  ...call,
  id: "q",
  arguments: { command: 'pi-hand:ask {"text":"Proceed?"}' },
};
const marked = (text: string) => ({
  ...receipt("q", text),
  details: { piHandQuestion: 1 },
});
test("conflicting questions withdraw both claims, preserving unrelated and reused IDs", () => {
  const blue = marked("User answer: Blue"),
    green = marked("User answer: Green"),
    plain = receipt("q", "PLAIN");
  for (const claims of [
    [blue, green],
    [green, blue],
    [blue, blue],
    [plain, blue],
    [green, plain],
    [plain, receipt("q", "OTHER")],
    [receipt("q", "OTHER"), plain],
  ]) {
    const { live } = render([
      user,
      answer([question]),
      marked("User answer: Earlier"),
      answer([question, b]),
      ...claims,
      z,
      answer([question]),
      marked("User answer: Later"),
      stop,
    ]);
    expect(live).not.toMatch(/Blue|Green|PLAIN|OTHER|Running|failed/);
    expect(live).toMatch(/You: Earlier[\s\S]*GOOD[\s\S]*You: Later/);
    expect(live).toContain("Unmatched tool result");
    if (claims[0] && !("details" in claims[0])) {
      expect(live).toContain("Ambiguous ID");
    }
  }
});
test("undisputed skips and ordinary unmarked question-shaped results retain their display", () => {
  const { live } = render([
    user,
    answer([question]),
    marked("Question skipped. No answer provided."),
    answer([question]),
    receipt("q", "PLAIN"),
    stop,
  ]);
  expect(live).toContain("Question skipped. No answer provided.");
  expect(live).toContain("PLAIN");
  expect(live).not.toContain("You:");
});
