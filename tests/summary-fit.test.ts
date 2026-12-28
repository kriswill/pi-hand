import { expect, test } from "bun:test";
import { stripTerminalSequences as plain } from "@earendil-works/pi-tui";
import { editDetail, quoted } from "../src/context/impact.ts";
import { readView } from "../src/context/projection.ts";
import {
  assistant,
  call,
  result,
  state,
  stop,
  user,
} from "./context-fixture.ts";
import { required } from "./required.ts";
import { fixture } from "./session-fixture.ts";

const fill = (text: string) => text.repeat(500).slice(0, 499) + "x";
const samples = {
  Latin: fill("lorem ipsum dolor sit amet "),
  "one long word": "x".repeat(500),
  Chinese: "漢".repeat(500),
  Korean: fill("안녕을 오늘은 "),
  mixed: fill("build 成功 with 警告 "),
};
function ask(text: string, description: string) {
  const manager = state([
    user,
    {
      ...assistant,
      content: [{ ...call, arguments: { command: "x", description } }],
    },
    result,
    stop,
    user,
  ]);
  const view = readView(manager);
  const pair = required(view.pairs.get("id-1"));
  const { id, digest } = pair;
  const message = editDetail(
    view,
    pair,
    { v: 1, id, digest, action: "summary", text },
    true,
  );
  const { client, sent, keys } = fixture();
  const { ui, dialog } = client;
  let columns = 80,
    rows = 24;
  Object.defineProperty(ui.terminal, "columns", { get: () => columns });
  Object.defineProperty(ui.terminal, "rows", { get: () => rows });
  dialog.ask({
    type: "extension_ui_request",
    method: "confirm",
    id: "save",
    title: `Undo: Shorten ${quoted("漢".repeat(40))}?`,
    message,
  });
  const draw = (width = columns, height = rows) => {
    [columns, rows] = [width, height];
    return dialog.panel.render(columns).map(plain);
  };
  return { draw, dialog, sent, keys, message };
}
const joined = (rows: Array<string>) => rows.join("").replaceAll(/[│\s]/gu, "");

for (const [name, text] of Object.entries(samples)) {
  test(`500 characters fit whole at 80×24: ${name}`, () => {
    const { draw, dialog, sent, keys, message } = ask(text, "漢".repeat(160));
    const rows = draw();
    expect(rows).toHaveLength(24);
    expect(dialog.readable()).toBe(true);
    // The whole message: the replacement, its marks, its effect and the rest.
    expect(joined(rows)).toContain(message.replaceAll(/\s/gu, ""));
    expect(message).toContain("Original stays on branch.");
    // Both answers are reachable, with the mouse where they are drawn.
    const y = rows.findIndex((row) => row.includes("[ No ]"));
    const x = required(rows[y]).indexOf("Yes");
    dialog.panel.handleMouse?.({
      type: "click",
      button: "left",
      x,
      y,
      screenX: x,
      screenY: y,
      width: 80,
      height: 24,
      ctrl: false,
      shift: false,
      alt: false,
    });
    expect(sent).toEqual([
      { type: "extension_ui_response", id: "save", confirmed: true },
    ]);
    expect(keys.handle("\r")?.consume).not.toBe(true);
  });
}
test("a terminal that is too small is told the size that works", () => {
  const { draw, dialog, sent, keys } = ask(samples.Chinese, "Run checks");
  for (const width of [32, 60, 80]) {
    const [notice = ""] = draw(width, 12);
    const [, columns = "", rows = ""] =
      /^Esc cancels · Needs (\d+)×(\d+)$/u.exec(notice) ?? [];
    expect(Number(columns)).toBe(width);
    expect(dialog.readable()).toBe(false);
    expect(keys.handle("\r")?.consume).toBe(true);
    draw(width, Number(rows) - 1);
    expect(dialog.readable()).toBe(false);
    draw(width, Number(rows));
    expect(dialog.readable()).toBe(true);
  }
  // Below the narrowest card, the width is what is missing.
  expect(draw(28, 60)[0]).toMatch(/Needs 32×\d+/u);
  expect(sent).toEqual([]);
});
