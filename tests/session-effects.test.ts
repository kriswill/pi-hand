import { interruption } from "../tui/interruption.ts";
import { expect, test } from "bun:test";
import { fixture, state } from "./session-fixture.ts";
test("unexpected switches isolate work until recovery in the original conversation", () => {
  const { sync, session, editor, drafts, submit } = fixture();
  session.state = state.data;
  session.ready = true;
  editor.setText("typing");
  drafts.restore({ text: "rejected" });
  drafts.stagePath("tests/assets/checks.png");
  function switchTo(sessionId: string) {
    sync.refresh(true);
    sync.response({
      ...state,
      id: session.syncing,
      data: { ...state.data, sessionId },
    });
  }
  switchTo("another");
  expect(editor.getText()).toBe("");
  expect(drafts.hasRejected).toBe(false);
  expect(drafts.pictures.count).toBe(0);
  switchTo(state.data.sessionId);
  expect(editor.getText()).toBe("");
  expect(drafts.hasRejected).toBe(true);
  session.ready = true;
  submit("/recover");
  expect(editor.getText()).toBe("typing");
  expect(drafts.pictures.count).toBe(1);
  editor.setText("");
  drafts.detach("");
  submit("/recover");
  expect(editor.getText()).toBe("rejected");
});

test("compaction excludes session replacement until it ends", () => {
  const { sync, session, events, sent } = fixture();
  session.ready = true;
  events.receive({ type: "compaction_start", reason: "manual" });
  expect(sync.replace("clone")).toBe(false);
  expect(sent).toEqual([]);
  events.receive({
    type: "compaction_end",
    reason: "manual",
    result: undefined,
    aborted: true,
    willRetry: false,
  });
  expect(sync.replace("clone")).toBe(true);
});

test("a pending effort write excludes replacement until its own reply", () => {
  const { sync, session, submit, client, sent } = fixture();
  session.ready = true;
  submit("/effort");
  sync.response({
    type: "response",
    command: "get_available_thinking_levels",
    id: "1",
    success: true,
    data: { levels: ["high"] },
  });
  client.menu.handle(
    "\r",
    "",
    () => {},
    () => {},
  );
  expect(sent.at(-1)).toEqual({ type: "set_thinking_level", level: "high" });
  const failed = {
    type: "response",
    command: "set_thinking_level",
    error: "rejected",
    success: false,
  } as const;
  sync.response({ ...failed, id: "stale" });
  expect(sync.replace("new_session")).toBe(false);
  sync.response({ ...failed, id: "2" });
  expect(sync.replace("new_session")).toBe(true);
});

test("read-only settings lookup is cancellable, an issued model change is exclusive", () => {
  const { sync, session, submit, client, sent } = fixture();
  session.ready = true;
  submit("/model");
  sync.response({
    type: "response",
    command: "get_available_models",
    id: "1",
    success: true,
    data: {
      models: [
        {
          provider: "test",
          id: "id",
          name: "fixture",
          api: "openai-completions",
          baseUrl: "http://localhost",
          reasoning: false,
          input: ["text"],
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
          contextWindow: 1000,
          maxTokens: 100,
        },
      ],
    },
  });
  client.menu.handle(
    "\r",
    "",
    () => {},
    () => {},
  );
  expect(sent.at(-1)).toEqual({
    type: "set_model",
    provider: "test",
    modelId: "id",
  });
  expect(sync.replace("new_session")).toBe(false);
  sync.response({
    type: "response",
    command: "set_model",
    id: "2",
    error: "no model",
    success: false,
  });
  submit("/model");
  expect(sync.replace("new_session")).toBe(true);
});

test("text entered after an approved new-session request belongs to the destination", () => {
  const { session, submit, sync, editor } = fixture();
  session.ready = true;
  session.state = state.data;
  submit("/new");
  submit("not submitted");
  sync.response({
    type: "response",
    command: "new_session",
    success: true,
    id: "1",
    data: { cancelled: false },
  });
  sync.response({
    ...state,
    id: "2",
    data: { ...state.data, sessionId: "destination" },
  });
  expect(editor.getText()).toBe("not submitted");
});

test("unsaved conversation work needs an explicit import before restart", () => {
  const { client, session, editor, drafts, submit, sent } = fixture();
  session.ready = true;
  session.state = state.data;
  editor.setText("unsaved");
  drafts.changeSession("other", false);
  session.state = { ...state.data, sessionId: "other" };
  submit("/recover");
  expect(editor.getText()).toBe("");
  expect(drafts.hasParked).toBe(true);
  expect(interruption("reload", client, drafts)).toBe("recover parked work");
  expect(interruption("resume", client, drafts)).toBeUndefined();
  submit("/recover parked");
  expect(editor.getText()).toBe("unsaved");
  expect(drafts.hasParked).toBe(false);
  expect(sent).toEqual([]);
});

test("unacknowledged work warns on import and parked drafts may be discarded without loading them", () => {
  const { session, editor, drafts, submit, client, sent } = fixture();
  session.ready = true;
  session.state = state.data;
  drafts.sent("pending", { text: "check me" });
  drafts.restore({ text: "held" });
  drafts.changeSession("other", false);
  session.state = { ...state.data, sessionId: "other" };
  submit("/recover parked");
  expect(editor.getText()).toBe("held");
  editor.setText("");
  submit("/recover parked");
  expect(client.chat.render(110).join(" ")).toContain(
    "may already have accepted",
  );
  drafts.changeSession("next", false);
  expect(drafts.hasParked).toBe(true);
  submit("/recover discard-all-parked");
  expect(drafts.hasParked).toBe(false);
  expect(editor.getText()).toBe("");
  expect(sent).toEqual([]);
});

test("closing the inspector keeps loading visible until the prompt is acknowledged", () => {
  const { client, session, drafts } = fixture();
  session.state = state.data;
  session.ready = true;
  const screen = () => client.ui.render(100).join("\n");
  drafts.sent("review", { text: "/context" });
  expect(drafts.pending).toBe(true);
  expect(screen()).toContain("Loading session…");
  drafts.acknowledge("review", true);
  expect(screen()).not.toContain("Loading session…");
  drafts.sent("prompt", { text: "Regular prompt" });
  expect(screen()).not.toContain("Loading session…");
});
