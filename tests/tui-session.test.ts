import { expect, test } from "bun:test";
import { wire, type Reply } from "../tui/client.ts";
function fixture() {
  const sent: unknown[] = [];
  const { client, drafts, sync, submit } = wire(
    { args: ["--no-session"], cwd: process.cwd(), env: {}, bin: "unused" },
    {
      send(command) {
        return String(sent.push(command));
      },
      close() {},
      async run() {},
    },
    {
      scripted: false,
      boot: { reloadStarted: 0, reloadId: undefined, incoming: undefined },
    },
  );
  client.ui.requestRender = () => {};
  client.status = () => {};
  return {
    sent,
    sync,
    submit,
    drafts,
    editor: client.editor,
    session: client.session,
  };
}

const state: Reply<"get_state"> = {
  type: "response",
  command: "get_state",
  success: true,
  id: "1",
  data: {
    sessionId: "synthetic",
    thinkingLevel: "off",
    steeringMode: "all",
    followUpMode: "all",
    messageCount: 0,
    pendingMessageCount: 0,
    isStreaming: false,
    isCompacting: false,
    autoCompactionEnabled: false,
  },
};

test("only the current state reply starts sync; both commands and messages gate input", () => {
  const { sent, sync, submit, editor, session } = fixture();
  sync.refresh(true);
  sync.response({ ...state, id: "old" });
  expect(sent).toEqual([{ type: "get_state" }]);
  sync.response(state);
  sync.response({
    type: "response",
    command: "get_commands",
    success: true,
    data: { commands: [] },
  });
  expect(session.ready).toBe(false);
  submit("not yet");
  expect(editor.getText()).toBe("not yet");
  sync.response({
    type: "response",
    command: "get_messages",
    success: true,
    data: { messages: [] },
  });
  expect(session.ready).toBe(true);
  expect(sent).toEqual([
    { type: "get_state" },
    { type: "get_session_stats" },
    { type: "get_messages" },
    { type: "get_commands" },
  ]);
});

test("a rejected prompt cannot overwrite a later draft or be recovered by an unrelated reply", () => {
  const { sent, sync, submit, drafts, editor, session } = fixture();
  session.ready = true;
  submit("first", true);
  editor.setText("second");
  const rejected = {
    type: "response",
    command: "prompt",
    success: false,
    error: "rejected",
  } as const;
  sync.response({ ...rejected, id: "unrelated" });
  expect(drafts.pending).toBe(true);
  sync.response({ ...rejected, id: "1" });
  expect(editor.getText()).toBe("second");
  expect(drafts.hasRejected).toBe(true);
  editor.setText("");
  submit("/recover");
  expect(editor.getText()).toBe("first");
  expect(drafts.hasRejected).toBe(false);
  expect(sent).toEqual([
    { type: "prompt", message: "first", streamingBehavior: "followUp" },
  ]);
});
