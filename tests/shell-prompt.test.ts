import { expect, test } from "bun:test";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { fixture } from "./session-fixture.ts";
import { makeDialogEditor } from "../tui/input.ts";
import { shellFooter, shellInk } from "../tui/shell-prompt.ts";

test("shell prefix replaces the prompt without editing the draft or cursor", () => {
  const { editor, client } = fixture();
  for (const text of ["!", "!!", "!!zsh: echo 猫"]) {
    editor.setText(text);
    const cursor = editor.getCursor();
    const [top, row, bottom] = editor.render(48);
    expect(top).toBe(shellInk("─".repeat(48)));
    expect(bottom).toBe(top);
    expect(row).toStartWith(shellInk(text.startsWith("!!") ? "!!" : "!"));
    expect(stripTerminalSequences(row ?? "").trimEnd()).toBe(text);
    expect(editor.getText()).toBe(text);
    expect(editor.getCursor()).toEqual(cursor);
  }
  editor.setText("ordinary!");
  expect(editor.shellMode).toBeUndefined();
  expect(stripTerminalSequences(editor.render(48)[1] ?? "")).toStartWith(
    "› ordinary!",
  );
  const dialog = makeDialogEditor(client.ui, () => "");
  dialog.setText("!!example");
  expect(dialog.shellMode).toBeUndefined();
  expect(stripTerminalSequences(dialog.render(48)[1] ?? "")).toStartWith(
    "› !!example",
  );
});

test("shell disclosure follows whitespace and expanded paste markers", () => {
  const { editor } = fixture();
  editor.handleInput("\u001b[200~  !!sh: " + "x".repeat(3000) + "\u001b[201~");
  expect(editor.getText()).toContain("[paste");
  expect(editor.shellMode).toBe("!!");
});

test("shell footer prioritizes privacy and fits narrow and wide terminals", () => {
  for (const prefix of ["!", "!!"] as const) {
    for (const width of [1, 2, 5, 10, 14, 25, 40, 58, 76, 100, 114, 130]) {
      const row = shellFooter(width, "猫".repeat(10), 36, prefix);
      const plain = stripTerminalSequences(row);
      expect(visibleWidth(row)).toBeLessThanOrEqual(width);
      if (width >= 10) {
        expect(plain).toContain(prefix === "!" ? "! " : "!! ");
      }
      if (width >= 114) {
        expect(plain).toContain("猫".repeat(10));
        expect(plain).toContain("context ");
        expect(plain).toEndWith("36%");
      }
    }
  }
});
