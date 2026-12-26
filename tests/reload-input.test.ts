import { testModel } from "./pi-fixture.ts";
import { expect, test } from "bun:test";
import { fixture, state } from "./session-fixture.ts";
import { ReloadDraft } from "../tui/reload.ts";
import { field } from "../src/values.ts";
for (const input of ["   ", "  test  ", " λ\n雪  ", "/quit", "yes"]) {
  test("raw captured input stays private when editor is occupied", () => {
    const draft = new ReloadDraft();
    draft.capture(`\u001b[200~${input}\u001b[201~`);
    draft.capture("\r");
    const { restart, editor, session, submit, sent, drafts } = fixture(
      "synthetic",
      false,
      draft,
    );
    try {
      session.state = state.data;
      session.ready = true;
      restart.boot.incoming = "old";
      editor.setText("later");
      restart.restoreInput();
      expect(restart.boot.incoming).toBeUndefined();
      expect(editor.getText()).toBe("later");
      expect(drafts.hasRejected).toBe(true);
      editor.setText("");
      submit("/recover");
      expect(editor.getExpandedText() === input).toBe(true);
      editor.setText("");
      restart.restoreInput();
      expect(sent.some((c) => field(c, "type") === "prompt")).toBe(false);
    } finally {
      restart.reload?.close();
    }
  });
}
for (const follow of [true, false]) {
  test("missing ID preserves text and image without replacing newer work", () => {
    const { client, session, editor, submit, drafts } = fixture();
    session.ready = true;
    session.state = {
      ...state.data,
      model: testModel({ input: ["text", "image"] }),
    };
    drafts.stagePath("tests/assets/checks.png");
    const staged = drafts.pictures.current;
    expect(staged.length).toBe(1);
    let calls = 0;
    client.api.send = (command) => {
      calls++;
      expect(field(command, "streamingBehavior")).toBe(
        follow ? "followUp" : "steer",
      );
      editor.setText("later");
      return undefined;
    };
    submit("  original  ", follow);
    expect(editor.getText()).toBe("later");
    expect(drafts.pending).toBe(false);
    expect(drafts.hasRejected).toBe(true);
    editor.setText("");
    submit("/recover");
    expect(editor.getText() === "  original  ").toBe(true);
    expect(drafts.pictures.current === staged).toBe(true);
    expect(calls).toBe(1);
    const screen = client.chat.render(120).join(" ");
    expect(screen).toContain("Not sent: the connection to Pi was closing.");
    expect(screen).not.toContain("may already have accepted");
  });
}
for (const windows of [true, false]) {
  for (const text of ["   ", "held text"]) {
    test(`restored draft guidance and idle Ctrl+C: windows=${windows}, length=${text.length}`, () => {
      const draft = new ReloadDraft();
      draft.capture(text, windows);
      const { client, session, restart, keys, editor, sent } = fixture(
        "synthetic",
        windows,
        draft,
      );
      try {
        session.state = state.data;
        session.ready = true;
        session.firstSync = false;
        restart.restoreInput();
        const screen = client.chat.render(140).join(" ");
        expect(screen).toContain(
          "Unsent draft: review or edit before sending.",
        );
        expect(screen).not.toContain("Ctrl+C");
        expect(editor.getExpandedText()).toBe(text);
        keys.handle("\u0003");
        expect(editor.getExpandedText()).toBe(windows ? text : "");
        expect(
          sent.some((command) => field(command, "type") === "prompt"),
        ).toBe(false);
      } finally {
        restart.reload?.close();
      }
    });
  }
}
