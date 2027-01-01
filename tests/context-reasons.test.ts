// Why an entry stays as it is comes from the code that decides it.
import { stripTerminalSequences as plain } from "@earendil-works/pi-tui";
import { describe, expect, test } from "bun:test";
import { readSnapshot } from "../src/context/inspector.ts";
import { inLatest } from "../src/context/inventory.ts";
import { snapshot } from "../src/context/picker.ts";
import { readView } from "../src/context/projection.ts";
import { bookmark, InspectorModel } from "../tui/inspector-model.ts";
import { Inspector } from "../tui/inspector.ts";
import {
  assistant,
  call,
  result,
  state,
  stop,
  user,
} from "./context-fixture.ts";
import { context } from "./pi-fixture.ts";
import { pixel } from "./queue-panel-fixture.ts";
import { required } from "./required.ts";
import { fixture } from "./session-fixture.ts";

type Messages = Parameters<typeof state>[0];
const text = { type: "text" as const, text: "Let me look." };
const thinking = { type: "thinking" as const, thinking: "Hm" };
const later = [stop, user, stop];
// As the client receives it, with the command or its result selected.
function open(messages: Messages, find = "Bash") {
  const { entries, ...header } = snapshot(
    context(),
    readView(state(messages)),
    "t",
    undefined,
    true,
  );
  const data = required(
    readSnapshot([header, ...entries].map((e) => JSON.stringify(e))),
  );
  const m = new InspectorModel(data, bookmark("t"));
  m.select(data.entries.findIndex(({ role }) => role === find));
  const sent: Array<string> = [];
  const { ui } = fixture().client;
  const view = new Inspector(ui, m, (value) => sent.push(value));
  const screen = (width = 108) => view.render(width).map(plain).join("\n");
  screen();
  return { m, sent, view, screen };
}
const cases: Array<[string, Messages]> = [
  [inLatest, [user, assistant, result, stop]],
  ["its turn did not finish", [user, assistant, result, user, stop]],
  [
    "the command failed",
    [
      user,
      { ...assistant, content: [thinking, text, call] },
      { ...result, isError: true },
      ...later,
    ],
  ],
  [
    "several calls in one reply",
    [
      user,
      { ...assistant, content: [text, call, { ...call, id: "two" }] },
      result,
      { ...result, toolCallId: "two" },
      ...later,
    ],
  ],
  [
    "the command failed",
    [user, assistant, { ...result, isError: true }, ...later],
  ],
  [
    "its output is not plain text",
    [user, assistant, { ...result, content: [pixel] }, ...later],
  ],
  [
    "an image shown to you",
    [user, assistant, { ...result, details: { piHandShow: 1 } }, ...later],
  ],
];
describe("a command that cannot change says why", () => {
  for (const [reason, messages] of cases) {
    test(reason, () => {
      const word = reason === inLatest ? "Not yet" : "Protected";
      const said = `${word} · ${reason}`;
      const { m, view, screen, sent } = open(messages);
      expect(m.entry?.actions).toBe("");
      for (const width of [108, 80, 56]) {
        expect(screen(width)).toContain(`│ ${said}`);
      }
      expect(screen()).toMatch(new RegExp(`Working: .* ${word} │`, "u"));
      for (const key of ["s", "e", "d", "r"]) {
        m.notice = "";
        view.handleInput(key);
        expect(m.notice).toBe(said);
        screen();
      }
      expect(sent).toEqual([]);
      // The same words over the open preview.
      view.handleInput("\r");
      expect(screen()).toContain(`│ ${said}`);
    });
  }
  test("every result of a reply with several calls has the reason", () => {
    const { m } = open(required(cases[3])[1]);
    const said = m.snapshot.entries.filter((e) => e.role === "Bash");
    expect(said.map((e) => e.reason)).toEqual([
      "several calls in one reply",
      "several calls in one reply",
    ]);
  });
});
test("a command beside text and reasoning can change, and its preview keeps the reply", () => {
  const reply = { ...assistant, content: [thinking, text, call] };
  const { m, screen, view } = open([user, reply, result, ...later]);
  expect(m.entry?.actions).toBe("ed");
  expect(m.entry?.reason).toBeUndefined();
  expect(m.entry?.reply).toBe("[Protected reasoning]\nLet me look.");
  view.handleInput("\r");
  expect(screen()).toContain("── Reply");
  expect(screen()).toContain("Let me look.");
  expect(screen()).not.toContain(thinking.thinking);
  // In the latest turn it stays protected, with the reply as its own entry.
  const latest = open([user, reply, result, stop], "assistant");
  expect(latest.m.snapshot.entries.every((e) => !e.actions)).toBe(true);
});
test("the list names what can change, and leaves conversation without a label", () => {
  const { screen } = open([user, assistant, result, ...later]);
  const list = screen()
    .split("\n")
    .slice(4, 9)
    .map((row) => row.split("│")[1]?.replaceAll(/\s+/gu, " ").trim());
  expect(list).toEqual([
    "Pi FINAL_MARK ~3",
    "You USER_MARK ~3",
    "Pi FINAL_MARK ~3",
    "▌ Bash No Bash description Editable ~7",
    "You USER_MARK ~3",
  ]);
});
test("what can never change says so, and an image names its turn", () => {
  expect(open([user, stop, user, stop], "user").screen()).toContain(
    "Conversation · never edited",
  );
  const picture = { ...user, content: [pixel] };
  const { screen } = open([picture, stop], "Image");
  expect(screen()).toContain("Enlarge  Not yet · in the latest turn");
});
test("a summary that can only be restored answers a key that does not fit", () => {
  const { m, view } = open([user, assistant, result, ...later]);
  Object.assign(required(m.entry), { actions: "r", summary: "Passed" });
  for (const key of ["s", "e", "d"]) {
    view.handleInput(key);
    expect(m.notice).toBe("Restore only · r restores it");
    view.render(108);
  }
});
test("an entry that can change answers a key that does not fit", () => {
  const { m, view, sent } = open([user, assistant, result, ...later]);
  expect(m.entry?.reason).toBeUndefined();
  view.handleInput("r");
  expect(m.notice).toBe("Nothing to restore");
  view.render(108);
  view.handleInput("s");
  expect(m.notice).toBe("No model draft for this entry · e writes a summary");
  view.render(108);
  view.handleInput("d");
  expect(sent).toHaveLength(1);
});
