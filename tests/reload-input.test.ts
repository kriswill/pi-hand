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
