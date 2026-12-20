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
