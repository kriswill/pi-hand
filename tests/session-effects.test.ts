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
