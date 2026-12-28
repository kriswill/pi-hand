import { describe, expect, test } from "bun:test";
import { stripTerminalSequences as plain } from "@earendil-works/pi-tui";
import {
  contextClosed,
  historyClosed,
  historyFailed,
  inspectorTitle,
} from "../src/context/inspector.ts";
import { ctrlQ } from "./keyboard-fixture.ts";
import { altEnter, enter, esc, host, up } from "./queue-fixture.ts";
import { connected } from "./queue-pi.ts";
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
  wrote,
} from "./switch-fixture.ts";
import type { Host } from "./switch-fixture.ts";

describe("while an extension command is unanswered", () => {
  test("the queue cannot be taken back, and no key is promised for it", () => {
    using h = queued("A", "B");
    const id = jump(h);
    const { length } = h.sent;
    expect(h.screen()).toContain("[2 queued]");
    expect(h.screen()).not.toContain("↑ review");
    h.key(up, esc);
    h.editor.setText("");
    h.click("2 queued");
    expect(wrote(h, length)).not.toContain("clear_queue");
    expect(h.screen()).not.toContain(list);
    expect(h.pi.waiting).toEqual(["A", "B"]);
    answer(h, id);
    verify(h);
    expect(h.session.ready).toBe(true);
    expect(h.screen()).toContain("[2 queued] ↑ review");
    h.type(up);
    expect(h.screen()).toContain(list);
  });
  test("a review asked for earlier waits for the answer", () => {
    using h = queued("A", "B");
    h.pi.take();
    h.type(up);
    jump(h);
    // Pi has announced the prompt it took, and nothing else is in the way.
    h.pi.announce();
    h.pi.signal();
    expect(wrote(h, 0)).not.toContain("clear_queue");
    h.pi.handles.add("/jump");
    h.pi.read();
    verify(h);
    h.pi.read();
    expect(h.pi.commands).toEqual([["/jump", "steering", 0], "clear_queue"]);
    expect(h.editor.getText()).toBe("B");
  });
  test("prompts on their way back stop after the one already sent", () => {
    using h = queued("A", "B");
    h.type(up);
    h.pi.commands.length = 0;
    h.key(esc);
    jump(h);
    h.pi.handles.add("/jump");
    h.pi.read(1);
    expect(h.pi.commands).toEqual([later("A")]);
    expect(h.owner.count).toBe(1);
    h.pi.read(1);
    expect(h.session.commandPending).toBe(false);
    verify(h);
    h.pi.read();
    expect(h.pi.waiting).toEqual(["A", "B"]);
  });
  test("a new prompt stays in the editor", () => {
    using h = queued("A");
    jump(h);
    const { length } = h.sent;
    h.key("later", altEnter);
    expect(h.editor.getText()).toBe("later");
    expect(h.sent).toHaveLength(length);
  });
});

describe("a command that opens another session", () => {
  test("every parked draft survives, in an order that makes sense", () => {
    using h = queued("A", "B");
    const id = jump(h);
    h.editor.setText("typed");
    opens(h, "next");
    verify(h, "next");
    expect(h.editor.getText()).toBe("");
    answer(h, id, false);
    h.pi.emit({ type: "agent_settled", aborted: false });
    verify(h, "next");
    expect(h.session.ready).toBe(true);
    // Newest first, then the prompts as they would have been sent.
    expect(recovered(h, 4)).toEqual(["/jump", "typed", "A", "B"]);
    expect(h.drafts.hasParked).toBe(false);
  });
  test("going back and leaving again replaces nothing", () => {
    using h = queued("A");
    const id = jump(h);
    h.editor.setText("typed");
    for (const session of ["next", state.data.sessionId, "next"]) {
      opens(h, session);
      verify(h, session);
    }
    answer(h, id, false);
    h.pi.emit({ type: "agent_settled", aborted: false });
    verify(h, "next");
    expect(recovered(h, 3)).toEqual(["/jump", "typed", "A"]);
  });
  test("a second switch before the history arrives still tells of the drafts", () => {
    using h = queued("A");
    const id = jump(h);
    for (const session of ["next", "third"]) {
      opens(h, session);
      verify(h, session);
    }
    answer(h, id);
    h.pi.emit({ type: "agent_settled", aborted: false });
    verify(h, "third");
    const notes = plain(h.client.chat.render(240).join(" "));
    expect(notes).toContain("use /recover parked");
    expect(recovered(h, 1)).toEqual(["A"]);
  });
});
const heldCommand = "Rejected command held in memory. Use /recover parked.";
test("after a parked command, Ctrl+Q works at once, because nothing came back to the editor", () => {
  using h = queued();
  h.client.menu.followUpKey = "Ctrl+Q";
  const id = jump(h);
  opens(h, "next");
  verify(h, "next");
  // Too early, and perhaps still down when the reply comes.
  h.key(ctrlQ);
  answer(h, id, false);
  expect(h.drafts.hasParked).toBe(true);
  h.editor.setText("next one");
  h.key(ctrlQ);
  expect(h.sent.at(-1)).toMatchObject({ message: "next one" });
});
describe("a command that Pi rejects after it switched", () => {
  test("its note is there once after the history has loaded", () => {
    using h = queued("A");
    const id = jump(h);
    opens(h, "next");
    verify(h, "next");
    answer(h, id, false);
    expect(noted(h, heldCommand)).toBe(1);
    h.pi.emit({ type: "agent_settled", aborted: false });
    verify(h, "next");
    expect(h.session.ready).toBe(true);
    expect(noted(h, heldCommand)).toBe(1);
    // A later refresh of the same session does not repeat it.
    h.sync.refresh(true);
    verify(h, "next");
    expect(noted(h, heldCommand)).toBe(1);
    expect(recovered(h, 1)).toEqual(["/jump"]);
  });
  test("its draft comes back first, though another session was left since", () => {
    using h = queued("A");
    const id = jump(h);
    opens(h, "next");
    verify(h, "next");
    h.editor.setText("typed in next");
    opens(h, "third");
    verify(h, "third");
    answer(h, id, false);
    h.pi.emit({ type: "agent_settled", aborted: false });
    verify(h, "third");
    expect(noted(h, heldCommand)).toBe(1);
    expect(recovered(h, 3)).toEqual(["/jump", "A", "typed in next"]);
  });
  test("no note speaks of a draft that has gone back to its session", () => {
    using h = queued("A");
    const id = jump(h);
    opens(h, "next");
    verify(h, "next");
    answer(h, id, false);
    opens(h, state.data.sessionId);
    h.sync.refresh(true);
    verify(h);
    h.pi.emit({ type: "agent_settled", aborted: false });
    verify(h);
    expect(noted(h, heldCommand)).toBe(0);
    expect(noted(h, "Use /recover for drafts held in this session.")).toBe(1);
  });
  test("recovery refused while loading says why and when it will work", () => {
    using h = queued("A");
    const id = jump(h);
    opens(h, "next");
    verify(h, "next");
    h.submit("/recover parked");
    expect(h.editor.getText()).toBe("/recover parked");
    expect(noted(h, "Pi has not answered your last message yet")).toBe(1);
    answer(h, id, false);
    h.sync.refresh(true);
    h.submit("/recover parked");
    expect(h.editor.getText()).toBe("/recover parked");
    expect(noted(h, "still loading. Press Enter again after sync")).toBe(1);
  });
});
test("a client without a list shows its count and the wait once each", () => {
  using h = host(92, false);
  h.events.receive({
    type: "queue_update",
    steering: ["A"],
    followUp: ["B"],
  });
  const count = (text: string) => h.frame().join("\n").split(text).length - 1;
  for (const [ready, pending, row] of [
    [true, true, "Command pending · Input paused"],
    [false, false, "Waiting for session history"],
  ] as const) {
    h.session.ready = ready;
    h.session.commandPending = pending;
    expect([count(row), count("2 queued")]).toEqual([1, 1]);
  }
});

describe("prompts in the session that a command opened", () => {
  test("the count and the list are the new session's, during and after its run", () => {
    using h = queued("A", "B");
    const id = jump(h);
    opens(h, "next");
    // Before the client has verified the session.
    const update = (...followUp: Array<string>) =>
      h.pi.emit({ type: "queue_update", steering: [], followUp });
    update("X");
    verify(h, "next");
    expect(h.session.commandPending).toBe(true);
    expect(h.screen()).toContain("[1 queued]");
    expect(h.screen()).not.toContain("↑ review");
    update("X", "Y");
    expect(h.screen()).toContain("[2 queued]");
    answer(h, id);
    verify(h, "next");
    // The run goes on and its history is still to come, but input is open.
    expect(h.session.ready).toBe(true);
    expect(h.screen()).toContain("[2 queued] ↑ review");
    h.pi.emit({ type: "agent_settled", aborted: true });
    verify(h, "next");
    expect(h.session.ready).toBe(true);
    expect(h.screen()).toContain("[2 queued] · wait for your next prompt");
    expect(h.screen()).toContain("↑ review");
    expect(recovered(h, 2)).toEqual(["A", "B"]);
  });
  test("a prompt of the new session never removes one of the old", () => {
    using h = queued("A", "B");
    const id = jump(h);
    opens(h, "next");
    h.pi.emit({ type: "queue_update", steering: [], followUp: ["X"] });
    h.pi.emit({ type: "queue_update", steering: [], followUp: [] });
    h.pi.emit({
      type: "message_start",
      message: { role: "user", content: "X", timestamp: 0 },
    });
    verify(h, "next");
    expect(h.screen()).not.toContain("queued]");
    answer(h, id);
    h.pi.emit({ type: "agent_settled", aborted: false });
    verify(h, "next");
    expect(h.queue?.handoff.total).toBe(0);
    expect(recovered(h, 2)).toEqual(["A", "B"]);
  });
  test("nothing from a session left again at once is counted", () => {
    using h = queued("A");
    jump(h);
    opens(h, "next");
    h.pi.emit({ type: "queue_update", steering: [], followUp: ["X", "Y"] });
    opens(h, state.data.sessionId);
    verify(h);
    expect(h.screen()).toContain("[1 queued]");
    opens(h, "next");
    verify(h, "next");
    expect(h.screen()).not.toContain("queued]");
  });
});

const flags = { edit: false, checkpoint: false };
function studio(h: Host, chart = true) {
  const ask = (id: string, ...options: Array<object>) =>
    h.pi.emit({
      type: "extension_ui_request",
      method: "select",
      title: inspectorTitle,
      id,
      options: options.map((o) => JSON.stringify(o)),
    });
  ask(
    "list",
    {
      token: "t",
      history: true,
      proposal: "",
      usage: "",
      percent: null,
      undo: false,
    },
    {
      id: "A",
      role: "user",
      title: "First",
      body: "Note",
      time: 0,
      bytes: 4,
      summary: "",
      command: "",
      actions: "e",
      omitted: false,
    },
  );
  if (!chart) {
    return () => undefined;
  }
  h.key("H");
  ask("chart", {
    page: "history",
    parent: "t",
    token: "f",
    series: {
      pending: flags,
      samples: [{ ...flags, input: 100, link: 1, change: null }],
    },
  });
  return () => ask("again", { page: "resume", token: "t" });
}
test("a working preview is gone before the client has verified the next session", () => {
  using h = queued();
  studio(h);
  h.key(enter);
  h.pi.emit({
    type: "extension_ui_request",
    method: "select",
    title: inspectorTitle,
    id: "working",
    options: [
      JSON.stringify({
        page: "working",
        token: "f",
        preview: {
          title: "Read it",
          working: "PRIVATE_OUTPUT",
          summary: false,
          protected: false,
          tokens: 5,
          original: 5,
        },
      }),
    ],
  });
  expect(h.screen()).toContain("PRIVATE_OUTPUT");
  opens(h, "next");
  expect(h.session.state?.sessionId).toBe(state.data.sessionId);
  expect(h.screen()).not.toContain("PRIVATE_OUTPUT");
  verify(h, "next");
  expect(noted(h, historyClosed)).toBe(1);
});
describe("History says why it closes", () => {
  test("an open page goes with its session, and the note outlives the history", () => {
    using h = queued("A");
    studio(h);
    expect(h.client.dialog.active).toBe(true);
    opens(h, "next");
    h.sync.refresh(true);
    verify(h, "next");
    expect(h.client.dialog.active).toBe(false);
    expect(h.sent).toContainEqual(
      expect.objectContaining({ id: "chart", cancelled: true }),
    );
    expect(noted(h, historyClosed)).toBe(1);
    h.pi.emit({ type: "agent_settled", aborted: false });
    verify(h, "next");
    expect(noted(h, historyClosed)).toBe(1);
  });
  for (const said of [true, false]) {
    test(`the command ends without a page: ${said ? "Pi said why" : "the client says it"}`, () => {
      using h = queued();
      const id = jump(h);
      studio(h);
      h.key(esc);
      if (said) {
        h.pi.emit({
          type: "extension_ui_request",
          method: "notify",
          id: "n",
          message: historyClosed,
          notifyType: "warning",
        });
      }
      answer(h, id);
      expect(noted(h, said ? historyClosed : historyFailed)).toBe(1);
    });
  }
});
describe("the /context list of a session that was left", () => {
  test("closes with one sentence, and no key of it reaches Pi", () => {
    using h = queued("A");
    studio(h, false);
    expect(h.client.dialog.active).toBe(true);
    opens(h, "next");
    // At once: the next session is not even verified.
    expect(h.client.dialog.active).toBe(false);
    expect(h.sent).toContainEqual(
      expect.objectContaining({ id: "list", cancelled: true }),
    );
    const { length } = h.sent;
    h.key("d", "H", enter);
    verify(h, "next");
    h.key("d", "H", enter);
    expect(JSON.stringify(h.sent.slice(length))).not.toContain(
      "extension_ui_response",
    );
    expect(noted(h, contextClosed)).toBe(1);
    h.pi.emit({ type: "agent_settled", aborted: false });
    verify(h, "next");
    expect(noted(h, contextClosed)).toBe(1);
  });
  test("a question of the next session stays open", () => {
    using h = queued();
    opens(h, "next");
    studio(h, false);
    verify(h, "next");
    expect(h.client.dialog.active).toBe(true);
    expect(noted(h, contextClosed)).toBe(0);
  });
});
describe("a confirmation that the /context list opened", () => {
  test("closes when its session is left", () => {
    using h = queued();
    studio(h, false);
    h.key("e");
    expect(h.sent.at(-1)).toMatchObject({ id: "list", value: "e:0" });
    const ask = (id: string, method: "editor" | "confirm") =>
      h.pi.emit({
        type: "extension_ui_request",
        id,
        method,
        title: "Shorten ‹Read it›?",
        message: "Original stays on branch.",
      });
    ask("text", "editor");
    h.key("x", enter);
    ask("save", "confirm");
    expect(h.client.dialog.active).toBe(true);
    opens(h, "next");
    expect(h.client.dialog.active).toBe(false);
    expect(h.sent).toContainEqual(
      expect.objectContaining({ id: "save", cancelled: true }),
    );
    verify(h, "next");
    expect(noted(h, contextClosed)).toBe(1);
  });
  test("leaves another extension's question alone", () => {
    using h = queued();
    const id = jump(h);
    studio(h, false);
    // Answered, and then the command ends without another question.
    h.key("e");
    answer(h, id);
    h.pi.emit({
      type: "extension_ui_request",
      id: "other",
      method: "confirm",
      title: "Deploy?",
      message: "Synthetic",
    });
    opens(h, "next");
    expect(h.client.dialog.active).toBe(true);
  });
});
describe("keys in the Studio", () => {
  test("each Escape closes one level and none reaches the run", () => {
    using h = queued("A", "B");
    const resume = studio(h);
    h.sent.length = 0;
    h.key(esc);
    expect(h.sent).toMatchObject([{ id: "chart", value: "back:f" }]);
    resume();
    h.key(esc);
    expect(h.sent.slice(1)).toMatchObject([{ id: "again", cancelled: true }]);
    expect(h.client.dialog.active).toBe(false);
    expect(h.pi.waiting).toEqual(["A", "B"]);
  });
  test("Ctrl+Q and the arrow that opens the list do nothing there", () => {
    using h = connected(92, "Ctrl+Q");
    h.type("A", ctrlQ, "B", ctrlQ);
    h.editor.setText("draft");
    studio(h);
    h.sent.length = 0;
    h.key(ctrlQ, ctrlQ, up);
    expect(h.sent).toEqual([]);
    expect(h.editor.getText()).toBe("draft");
    expect(h.client.dialog.active).toBe(true);
    expect(h.queue?.open).toBe(false);
  });
});
