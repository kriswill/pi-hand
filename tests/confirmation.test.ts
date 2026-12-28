import { expect, test } from "bun:test";
import {
  stripTerminalSequences as plain,
  visibleWidth,
} from "@earendil-works/pi-tui";
import { Confirmation } from "../tui/confirmation.ts";
import { fixture } from "./session-fixture.ts";
import { required } from "./required.ts";

const question = {
  type: "extension_ui_request",
  method: "confirm",
  id: "image",
  title: "Omit image in future requests?",
  message:
    "User message 48358725, part 2.\nReplace only this image with a text marker.\nOriginal history stays saved.",
} as const;
function setup() {
  const { client, sent } = fixture();
  const { ui, dialog } = client;
  dialog.ask(question);
  const focus = () => required(ui.getFocusedComponent());
  const key = (data: string) => focus().handleInput?.(data);
  const draw = () => dialog.panel.render(ui.terminal.columns).map(plain);
  return { ui, dialog, sent, key, draw, focus };
}
test("confirm starts on No every time and ignores typed or pasted approval", () => {
  const { sent, key, draw, focus, dialog } = setup();
  const old = focus();
  key("\r");
  expect(sent).toEqual([]);
  expect(draw().join("\n")).toContain("[ No ]");
  for (const data of ["y", "e", "s", "\u001b[200~yes\u001b[201~", "\r"]) {
    key(data);
  }
  expect(sent).toEqual([
    { type: "extension_ui_response", id: "image", confirmed: false },
  ]);
  dialog.ask({ ...question, id: "second" });
  draw();
  old.handleInput?.("\u001b[C");
  old.handleInput?.("\r");
  expect(sent.length).toBe(1);
  key("\t");
  expect(draw().join("\n")).toContain("[ Yes ]");
  key("\u001b[D");
  key("\u001b[C");
  key("\r");
  expect(sent.at(-1)).toEqual({
    type: "extension_ui_response",
    id: "second",
    confirmed: true,
  });
  dialog.ask({ ...question, id: "third" });
  expect(draw().join("\n")).toContain("[ No ]");
  dialog.cancel();
  expect(sent.at(-1)).toMatchObject({ id: "third", cancelled: true });
});
test("a sentence typed while a question opens does not approve it", () => {
  for (const text of ["tell me", "hello world", "all good "]) {
    const { sent, key, draw } = setup();
    draw();
    Array.from(text).forEach(key);
    expect(sent).toEqual([]);
    expect(draw().join("\n")).toContain("[ No ]");
    key("\t");
    Array.from(text).forEach(key);
    key("\r");
    expect(sent).toEqual([
      { type: "extension_ui_response", id: "image", confirmed: false },
    ]);
  }
});
test("only visible left-button hits activate a choice; clipped prompts are inert", () => {
  const { ui, dialog, draw, sent, key } = setup();
  const width = ui.terminal.columns,
    height = ui.terminal.rows;
  const rows = draw();
  const y = rows.findIndex((r) => r.includes("[ No ]"));
  const x = required(rows[y]).indexOf("Yes");
  const click = {
    type: "click" as const,
    button: "left" as const,
    x,
    y,
    screenX: x,
    screenY: y,
    height,
    width,
    ctrl: false,
    shift: false,
    alt: false,
  };
  const mouse = dialog.panel.handleMouse?.bind(dialog.panel);
  mouse?.({ ...click, button: "right" });
  mouse?.({ ...click, x: x - 4 });
  mouse?.({ ...click, y: y - 1 });
  mouse?.({ ...click, width: width - 1 });
  dialog.panel.invalidate();
  mouse?.(click);
  key("\u001b[C");
  key("\r");
  expect(sent).toEqual([]);
  expect(dialog.panel.render(28).map(plain).join("\n")).toContain("Resize");
  expect(dialog.readable()).toBe(false);
  key("\u001b[C");
  key("\r");
  expect(sent).toEqual([]);
  draw();
  mouse?.(click);
  expect(sent).toEqual([
    { type: "extension_ui_response", id: "image", confirmed: true },
  ]);
});
test("compact 34×14 confirmation keeps the entire message and both buttons visible", () => {
  const { client } = fixture();
  const ui = client.ui;
  Object.defineProperty(ui.terminal, "rows", { value: 14, configurable: true });
  const answers: Array<boolean> = [];
  const modal = new Confirmation(ui, question.title, question.message, (yes) =>
    answers.push(yes),
  );
  const rows = modal.render(34).map(plain);
  expect(rows.length).toBe(14);
  expect(rows.every((row) => visibleWidth(row) === 34)).toBe(true);
  const text = rows.join("").replaceAll(/[│\s]/gu, "");
  expect(text).toContain(question.message.replaceAll(/\s/gu, ""));
  const y = rows.findIndex((row) => row.includes("[ No ]"));
  const x = required(rows[y]).indexOf("No");
  modal.handleMouse({
    type: "click",
    button: "left",
    x,
    y,
    screenX: x,
    screenY: y,
    width: 34,
    height: 14,
    alt: false,
    shift: false,
    ctrl: false,
  });
  expect(answers).toEqual([false]);
});

test("a long preview uses the available width before blocking a short terminal", () => {
  const {
    client: { ui },
  } = fixture();
  Object.defineProperty(ui.terminal, "rows", { value: 14, configurable: true });
  const message = `Synthetic command\n${"sample ".repeat(71).trim()}\nOriginal history stays saved.`;
  const modal = new Confirmation(
    ui,
    "Summarize command output?",
    message,
    () => {},
  );
  const rows = modal.render(120).map(plain);
  expect(rows).toHaveLength(14);
  expect(rows.join("").replaceAll(/[│\s]/gu, "")).toContain(
    message.replaceAll(/\s/gu, ""),
  );
  expect(rows.join("\n")).toMatch(/\[ No \].+Yes/);
});

test("blocked confirmation puts cancellation first only from eight columns", () => {
  const { client, keys, sent } = fixture();
  const { ui, dialog } = client;
  let width = 80,
    height = 24;
  Object.defineProperty(ui.terminal, "columns", { get: () => width });
  Object.defineProperty(ui.terminal, "rows", { get: () => height });
  dialog.ask(question);
  const draw = () => dialog.panel.render(width).map(plain);
  const full = draw();
  expect(full.join("\n")).toContain("[ No ]");
  ui.getFocusedComponent()?.handleInput?.("\t");
  expect(draw().join("\n")).toContain("[ Yes ]");
  width = 32;
  height = 10;
  const hint = "Esc cancels · Needs 32×11";
  expect(draw()).toEqual([hint, "Input blocked. Resize to review."]);
  height = 1;
  expect(draw()).toEqual([hint]);
  width = 7;
  expect(draw()).toEqual(["Resize"]);
  width = 8;
  expect(required(draw()[0])).toStartWith("Esc");
  expect(dialog.readable()).toBe(false);
  for (const key of ["\t", "\r"]) {
    expect(keys.handle(key)?.consume).toBe(true);
  }
  expect(sent).toEqual([]);
  width = 80;
  height = 24;
  expect(draw()).toEqual(full);
  width = 32;
  height = 10;
  draw();
  keys.handle("\u001b");
  expect(sent).toEqual([
    { type: "extension_ui_response", id: "image", cancelled: true },
  ]);
});
