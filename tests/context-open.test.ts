// The Studio opens from a half-written prompt, and the prompt stays.
import { describe, expect, test } from "bun:test";
import { inspectorTitle } from "../src/context/inspector.ts";
import { catalog } from "../tui/commands.ts";
import { esc, host, up } from "./queue-fixture.ts";
import { pixel } from "./queue-panel-fixture.ts";
import { answer, noted, queued } from "./switch-fixture.ts";
import type { Host } from "./switch-fixture.ts";

const f7 = "\u001b[18~",
  left = "\u001b[D";
const review = { message: "/hand context review" };
// Idle, with a draft of two lines and a picture. The cursor is inside it.
function writing() {
  const h = queued();
  h.client.menu.items = catalog([{ name: "hand", source: "extension" }]);
  h.pi.settle();
  h.drafts.pictures.add(pixel, "one");
  h.key("check the pump", "\n", "and the valve", left, left);
  h.sent.length = 0;
  return h;
}
const draft = (h: Host) => [
  h.editor.getText(),
  h.editor.getCursor(),
  h.drafts.pictures.count,
];
for (const [name, open] of [
  ["F7", (h: Host) => h.key(f7)],
  ["a click on the context meter", (h: Host) => h.click("context ")],
] as const) {
  test(`${name} opens the Studio and leaves the draft as it is`, () => {
    using h = writing();
    const before = draft(h);
    expect(before).toEqual([
      "check the pump\nand the valve",
      { line: 1, col: 11 },
      1,
    ]);
    open(h);
    expect(h.sent).toMatchObject([review]);
    h.pi.emit({
      type: "extension_ui_request",
      id: "list",
      method: "select",
      title: inspectorTitle,
      options: [
        JSON.stringify({ token: "t", usage: "~1 / 9 tokens", proposal: "" }),
      ],
    });
    expect(h.screen()).toContain("◈ Context");
    h.key(esc);
    answer(h, "1");
    expect(h.client.dialog.active).toBe(false);
    expect(draft(h)).toEqual(before);
    h.key("X");
    expect(h.editor.getText()).toBe("check the pump\nand the valXve");
  });
}
describe("when the Studio cannot open", () => {
  test("a refusal leaves the draft and makes no second one", () => {
    using h = writing();
    const before = draft(h);
    h.key(f7);
    answer(h, "1", false);
    expect(draft(h)).toEqual(before);
    expect(h.drafts.hasRejected).toBe(false);
    expect(h.drafts.pending).toBe(false);
  });
  test("a sentence says why, and nothing is sent", () => {
    using h = writing();
    h.session.ready = false;
    h.key(f7);
    expect(noted(h, "Try again when ready.")).toBe(1);
    h.session.ready = true;
    h.client.menu.items = catalog([]);
    h.key(f7);
    expect(h.sent).toEqual([]);
    expect(draft(h)[0]).toContain("check the pump");
  });
});
test("the shortcut list names the key", () => {
  using h = queued();
  h.pi.settle();
  h.key("?");
  expect(h.screen()).toMatch(/f7 +context/u);
});
test("a draft cleared with Ctrl+C comes back with ↑, a private command does not", () => {
  using h = host();
  h.client.run.event({ type: "agent_settled", aborted: false });
  h.key("half a prompt", "\u0003");
  expect(h.editor.getText()).toBe("");
  h.key(up);
  expect(h.editor.getText()).toBe("half a prompt");
  h.key("\u0003", "!!secret", "\u0003", up);
  expect(h.editor.getText()).toBe("half a prompt");
});
test("the screen shows at once that Ctrl+C cleared the draft", () => {
  using h = host();
  h.client.run.event({ type: "agent_settled", aborted: false });
  h.key("half a prompt");
  let drawn = 0;
  h.client.redraw = () => {
    drawn += h.editor.getText() ? 0 : 1;
  };
  h.key("\u0003");
  expect(drawn).toBe(1);
});
