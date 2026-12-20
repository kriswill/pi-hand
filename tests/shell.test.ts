import { expect, test } from "bun:test";
import { fixture, state } from "./session-fixture.ts";
import { interruption } from "../tui/interruption.ts";

test("operator Bash preserves quoting, skips private history and never submits staged pictures", () => {
  const { submit, sent, session, editor, drafts } = fixture();
  session.ready = true;
  const history: Array<string> = [];
  editor.addToHistory = (text) => {
    history.push(text);
  };
  drafts.pictures.add(
    { type: "image", mimeType: "image/png", data: "AA==" },
    "staged.png",
  );
  submit(`!!  printf '%s' 'a b'`, true);
  expect(sent).toEqual([
    { type: "bash", command: `printf '%s' 'a b'`, excludeFromContext: true },
  ]);
  expect(drafts.pictures.count).toBe(1);
  expect(history).toEqual([]);
});
test("empty prefixes and busy sessions cannot execute commands or turn them into prompts", () => {
  const { submit, sent, session, client, editor } = fixture();
  session.ready = true;
  submit("!");
  submit("!!  ");
  client.run.started = 1;
  submit("!!pwd");
  expect(editor.getText()).toBe("!!pwd");
  expect(sent).toEqual([]);
});
test("only the matching Bash result releases input and session switches", () => {
  const { submit, sent, session, client, events, drafts, editor } = fixture();
  session.ready = true;
  submit("! pwd");
  expect(interruption("resume", client, drafts)).toBe("wait for Bash");
  const failure = {
    type: "response",
    command: "bash",
    success: false,
    error: "fixture error",
  } as const;
  events.receive({ ...failure, id: "stale" });
  events.receive({
    type: "response",
    command: "abort_bash",
    success: true,
    id: "2",
  });
  submit("/new");
  submit("!!other");
  submit("next draft");
  expect(sent).toHaveLength(1);
  expect(editor.getText()).toBe("next draft");
  events.receive({ ...failure, id: "1" });
  expect(session.shell.running).toBe(false);
  submit("!pwd");
  expect(sent).toHaveLength(2);
});

test("completed Bash counts as session activity even without a user prompt", () => {
  const { submit, events, session } = fixture();
  session.ready = true;
  session.state = state.data;
  submit("!!pwd");
  events.receive({
    type: "response",
    command: "bash",
    id: "1",
    success: true,
    data: { output: "/test", exitCode: 0, cancelled: false, truncated: false },
  });
  expect(session.observedSession).toBe(state.data.sessionId);
});

test("manual compaction blocks shell execution without consuming the draft", () => {
  const { submit, events, session, editor, sent } = fixture();
  session.ready = true;
  events.receive({ type: "compaction_start", reason: "manual" });
  submit("!pwd");
  expect(editor.getText()).toBe("!pwd");
  expect(sent).toEqual([]);
});
