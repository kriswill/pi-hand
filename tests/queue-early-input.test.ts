// After a switch to a busy session, input opens before the history has loaded.
import { describe, expect, test } from "bun:test";
import { showKey } from "../src/show-image.ts";
import { catalog } from "../tui/commands.ts";
import { stop } from "./context-fixture.ts";
import { altEnter, enter, esc, up } from "./queue-fixture.ts";
import { pixel } from "./queue-panel-fixture.ts";
import { required } from "./required.ts";
import { state } from "./session-fixture.ts";
import {
  answer,
  jump,
  later,
  list,
  noted,
  opens,
  queued,
  recovered,
  verify,
} from "./switch-fixture.ts";
import type { Host } from "./switch-fixture.ts";

const home = state.data.sessionId;

function moved() {
  const h = queued("A");
  jump(h);
  h.pi.handles.add("/jump");
  opens(h, "next");
  expect(h.session.ready).toBe(false);
  verify(h, "next");
  h.key("early", enter);
  expect(h.editor.getText()).toBe("early");
  h.editor.setText("");
  h.pi.read();
  verify(h, "next");
  h.pi.signal();
  h.pi.commands.length = 0;
  expect(h.session.awaitingHistory).toBe(true);
  return h;
}
test("a prompt steers or queues there like any other", () => {
  using h = moved();
  expect(h.screen()).toContain("Earlier messages load when the run ends");
  expect(h.screen()).toContain("Drafts held in memory · /recover parked");
  expect(h.screen()).not.toContain("Input paused");
  h.type("now", enter, "after", altEnter);
  expect(h.pi.commands).toEqual([["now", "steering", 0], later("after")]);
  expect(h.screen()).toContain("[2 queued] ↑ review");
  h.type(up);
  expect(h.screen()).toContain(list);
  h.key(esc);
  h.pi.read();
  expect(h.pi.waiting).toEqual(["now", "after"]);
  // The old session's prompt never came along.
  expect(recovered(h, 1)).toEqual(["A"]);
});
const ends = (h: Host) => h.pi.emit({ type: "agent_settled", aborted: false });
test("while the history loads, a draft stays and nothing goes to Pi", () => {
  using h = moved();
  h.editor.setText("half a tho");
  ends(h);
  expect(h.session.ready).toBe(false);
  expect(h.screen()).toContain("Loading earlier messages…");
  expect(h.screen()).not.toContain("when the run ends");
  h.key("ught");
  const { length } = h.sent;
  h.key(enter);
  h.submit("/rename ONLY_SECOND");
  h.editor.setText("half a thought");
  expect(noted(h, "Press Enter again when ready.")).toBe(3);
  expect(h.sent.slice(length)).toEqual([]);
  verify(h, "next");
  expect(h.session.awaitingHistory).toBe(false);
  expect(h.editor.getText()).toBe("half a thought");
  expect(h.screen()).not.toMatch(/[Ee]arlier messages/u);
  h.key(enter);
  expect(h.sent.at(-1)).toMatchObject({ message: "half a thought" });
});
test("a session that opens meanwhile gets nothing that was typed for this one", () => {
  using h = moved();
  ends(h);
  const { length } = h.sent;
  h.key("FOR_SECOND_ONLY", enter);
  // A timer of an extension.
  opens(h, "third");
  verify(h, "third");
  expect(JSON.stringify(h.sent.slice(length))).not.toContain("prompt");
  expect(h.editor.getText()).toBe("");
  // Undo cannot bring back what is a draft of the other session now.
  h.key("\u001f");
  expect(h.editor.getText()).toBe("");
  expect(recovered(h, 1)).toEqual(["FOR_SECOND_ONLY"]);
});
test("prompts held here wait for the history too", () => {
  using h = moved();
  h.type("B", altEnter, "C", altEnter);
  h.type(up);
  expect(h.screen()).toContain(list);
  ends(h);
  h.pi.commands.length = 0;
  h.key(esc);
  expect(h.pi.commands).toEqual([]);
  verify(h, "next");
  h.pi.read();
  expect(h.pi.commands).toEqual([later("B"), later("C")]);
});
test("a pasted path that waits for a choice survives the history", () => {
  using h = moved();
  h.key("\u001b[200~/tmp/pump.png\u001b[201~");
  expect(h.drafts.paste.active).toBe(true);
  ends(h);
  verify(h, "next");
  expect(h.drafts.paste.active).toBe(true);
});
test("a history that fails to load closes input until /sync", () => {
  using h = moved();
  h.pi.emit({ type: "agent_settled", aborted: false });
  h.pi.emit({
    type: "response",
    command: "get_state",
    success: false,
    id: required(h.session.syncing),
    error: "Synthetic failure",
  });
  expect(h.session.ready).toBe(false);
  h.submit("/sync");
  verify(h, "next");
  expect(h.session.ready).toBe(true);
  expect(h.session.awaitingHistory).toBe(false);
});
for (const last of ["get_messages", "get_commands"]) {
  test(`messages that fail to load keep input closed, with ${last} answered last`, () => {
    using h = moved();
    ends(h);
    h.pi.emit({
      ...state,
      id: required(h.session.syncing),
      data: { ...state.data, sessionId: "next" },
    });
    const id = h.sent.length;
    const replies: Array<() => void> = [
      () =>
        h.pi.emit({
          type: "response",
          command: "get_commands",
          success: true,
          id: String(id),
          data: { commands: [] },
        }),
      () =>
        h.pi.emit({
          type: "response",
          command: "get_messages",
          success: false,
          id: String(id - 1),
          error: "Synthetic failure",
        }),
    ];
    for (const reply of last === "get_messages" ? replies : replies.reverse()) {
      reply();
    }
    expect(h.session.ready).toBe(false);
    const { length } = h.sent;
    h.key("too early", enter);
    expect(h.sent).toHaveLength(length);
    h.submit("/sync");
    verify(h, "next");
    expect(h.session.ready).toBe(true);
    expect(h.session.awaitingHistory).toBe(false);
  });
}
const accepted = "Pi may already have accepted this submission.";
test("the warning about a possible second send outlives the history", () => {
  using h = moved();
  h.drafts.restore({ text: "sent?", uncertain: true });
  h.key("!");
  ends(h);
  // Refused, so it is still the same draft.
  h.key(enter);
  expect(noted(h, accepted)).toBe(1);
  verify(h, "next");
  expect(noted(h, accepted)).toBe(1);
});
for (const [how, change] of [
  [
    "cleared",
    (h: Host) => h.key(...Array.from("sent?", () => "\u007f"), "new unrelated"),
  ],
  ["replaced from history", (h: Host) => h.key("\u001b[H", up)],
] as const) {
  test(`and goes with a draft that was ${how}`, () => {
    using h = moved();
    h.editor.addToHistory("an older prompt");
    h.drafts.restore({ text: "sent?", uncertain: true });
    change(h);
    expect(h.editor.getText()).not.toContain("sent?");
    ends(h);
    verify(h, "next");
    expect(noted(h, accepted)).toBe(0);
  });
}
describe("the note about held drafts", () => {
  const here = "Use /recover for drafts held in this session.";
  const parked = "Drafts held in memory. Return to that session";
  test("names a draft that was refused in this session", () => {
    using h = moved();
    recovered(h, 1);
    h.client.menu.items = catalog([{ name: "jump", source: "extension" }]);
    const id = jump(h);
    h.key("second");
    answer(h, id, false);
    expect(h.drafts.hasRejected).toBe(true);
    ends(h);
    verify(h, "next");
    expect([noted(h, here), noted(h, parked)]).toEqual([1, 0]);
  });
  test("does not name one that was recovered meanwhile", () => {
    using h = moved();
    h.editor.setText("next typed");
    opens(h, home);
    verify(h);
    // Back where A waits. The other session's draft is imported.
    expect(recovered(h, 1)).toEqual(["next typed"]);
    ends(h);
    verify(h);
    expect([noted(h, here), noted(h, parked)]).toEqual([1, 0]);
  });
});
test("nothing of an earlier result is drawn or copied before the history", () => {
  using h = moved();
  h.pi.emit({
    type: "message_end",
    message: {
      role: "toolResult",
      toolCallId: "before",
      toolName: "bash",
      content: [{ type: "text", text: "EARLY_OUTPUT" }, pixel],
      isError: false,
      timestamp: 0,
    },
  });
  const shown = h.screen();
  expect(shown).toContain("Result of an earlier call · history not loaded yet");
  expect(shown).not.toMatch(/EARLY_OUTPUT|image ⧉|\[Image/u);
  h.submit("/copy");
  expect(noted(h, "Nothing to copy yet.")).toBe(1);
});
test("a picture of the next run shows before its first reply", () => {
  using h = moved();
  ends(h);
  verify(h, "next");
  h.pi.emit({ type: "agent_start" });
  h.pi.emit({
    type: "extension_ui_request",
    id: "picture",
    method: "setStatus",
    statusKey: showKey,
    statusText: JSON.stringify({ id: "next", data: pixel.data }),
  });
  expect(h.screen()).toMatch(/\[Image|image ⧉/u);
});
test("the warning about a full context waits until it can be seen", () => {
  using h = moved();
  const full = (percent: number) => {
    const at = h.sent.findLastIndex(
      (x) => JSON.stringify(x) === '{"type":"get_session_stats"}',
    );
    h.pi.emit({
      type: "response",
      command: "get_session_stats",
      success: true,
      id: String(at + 1),
      data: {
        sessionId: "next",
        sessionFile: undefined,
        userMessages: 1,
        assistantMessages: 1,
        toolCalls: 0,
        toolResults: 0,
        totalMessages: 2,
        tokens: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, total: 2 },
        cost: 0,
        contextUsage: { tokens: 1, contextWindow: 2, percent },
      },
    });
  };
  h.pi.emit({ type: "message_end", message: stop });
  ends(h);
  h.pi.emit({
    ...state,
    id: required(h.session.syncing),
    data: { ...state.data, sessionId: "next" },
  });
  full(86);
  h.sync.refresh(true);
  verify(h, "next");
  expect(noted(h, "The context is")).toBe(0);
  h.pi.emit({ type: "agent_start" });
  h.pi.emit({ type: "message_end", message: stop });
  ends(h);
  verify(h, "next");
  full(88);
  expect(noted(h, "The context is 88% full")).toBe(1);
});
test("a first sync still waits for its history", () => {
  using h = queued();
  h.session.firstSync = true;
  h.sync.refresh(true);
  opens(h, "next");
  h.sync.refresh(true);
  verify(h, "next");
  expect(h.session.ready).toBe(false);
  expect(h.screen()).toContain("Waiting for session history");
});
