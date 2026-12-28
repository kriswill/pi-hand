import { expect, test } from "bun:test";
import { catalog } from "../tui/commands.ts";
import { ReloadDraft } from "../tui/reload.ts";
import { fixture, state } from "./session-fixture.ts";

const copy = "\u0003",
  eof = "\u0004",
  cut = "\u0018",
  escape = "\u001b";
const copies = [copy, "\u001b[99;5u", "\u001b[99;5:2u", "\u001b[99;5:3u", copy];
const emptyKeys = [
  ...copies,
  eof,
  "\u001b[100;5u",
  "\u001b[100;5:2u",
  eof,
  cut,
  "\u001b[120;5u",
  cut,
];

test("Windows consumes empty EOF and preserves normal and slash drafts with attachments", () => {
  const { press, client, drafts, session, sent, editor } = fixture(
    undefined,
    true,
  );
  session.ready = true;
  client.menu.items = catalog([]);
  drafts.pictures.add(
    { type: "image", mimeType: "image/png", data: "AA==" },
    "test.png",
  );
  for (const data of emptyKeys) {
    const result = press(data);
    if (data === eof || data.includes("100;5")) {
      expect(result?.consume).toBe(true);
    }
    if (!result?.consume) {
      editor.handleInput(data);
    }
  }
  expect(editor.getText()).toBe("");
  for (const text of ["unsent", "/qu"]) {
    editor.setText(text);
    for (const data of copies) {
      expect(press(data)?.consume).toBe(true);
    }
    expect(editor.getText()).toBe(text);
    expect(press(eof)).toBeUndefined();
  }
  expect(drafts.pictures.count).toBe(1);
  expect(session.closing).toBe(false);
  expect(sent).toEqual([]);
});

test("Windows cancels work and dialogs with Escape, without turning repeats into quit", () => {
  const { client, press, session, editor, sent, submit } = fixture(
    undefined,
    true,
  );
  session.ready = true;
  submit("!!echo test");
  press(copy);
  expect(sent.at(-1)).not.toEqual({ type: "abort_bash" });
  press(escape);
  expect(sent.at(-1)).toEqual({ type: "abort_bash" });
  const busy = fixture(undefined, true);
  busy.client.run.started = 1;
  busy.editor.setText("queued draft");
  for (const data of [eof, cut, eof, cut]) {
    busy.press(data);
  }
  expect(busy.session.closing).toBe(false);
  busy.press(copy);
  expect(busy.sent).toEqual([]);
  busy.press(escape);
  expect(busy.sent).toEqual([{ type: "abort" }]);
  expect(busy.editor.getText()).toBe("queued draft");
  busy.editor.setText("");
  busy.client.run.started = undefined;
  for (const data of emptyKeys) {
    busy.press(data);
  }
  expect(busy.session.closing).toBe(false);
  editor.setText("pending");
  client.dialog.ask({
    type: "extension_ui_request",
    method: "input",
    id: "question",
    title: "test",
  });
  press(copy);
  expect(client.dialog.active).toBe(true);
  press(escape);
  expect(client.dialog.active).toBe(false);
  expect(editor.getText()).toBe("pending");
  expect(session.closing).toBe(false);
});

test("Windows held keys neither clear text nor cancel the restart", () => {
  const held = new ReloadDraft();
  const { press, session, restart } = fixture(undefined, true, held);
  for (const data of emptyKeys) {
    press(data);
  }
  press("keep\u0003me");
  for (const data of emptyKeys) {
    press(data);
  }
  expect(held.text).toBe("keepme");
  expect(session.closing).toBe(false);
  session.closing = true;
  restart.restarting = state.data;
  for (const data of emptyKeys) {
    press(data);
  }
  expect(restart.restarting).toBe(state.data);
  press("late");
  press(copy);
  expect(restart.late.text).toBe("late");
});

test("explicit quits work on both platforms, other platforms retain shortcuts", () => {
  for (const windows of [true, false]) {
    for (const command of ["/quit", "/exit"]) {
      const app = fixture(undefined, windows);
      app.submit(command);
      expect(app.session.closing).toBe(true);
    }
  }
  for (const data of [copy, eof]) {
    const { keys, session, editor } = fixture(undefined, false);
    editor.setText("unsent");
    keys.handle(copy);
    expect(editor.getText()).toBe("");
    expect(session.closing).toBe(false);
    keys.handle(data);
    expect(session.closing).toBe(true);
  }
});
