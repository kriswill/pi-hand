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
import { Screen } from "./terminal-screen.ts";
import { fixture } from "./session-fixture.ts";

const fill = (text: string) => text.repeat(500).slice(0, 499) + "x";
const samples = {
  Latin: fill("lorem ipsum dolor sit amet "),
  "one long word": "x".repeat(500),
  Chinese: "漢".repeat(500),
  Korean: fill("안녕을 오늘은 "),
  mixed: fill("build 成功 with 警告 "),
  "single wide characters": "漢 ".repeat(249) + "漢x",
  "ordinary emoji": fill("done 🚀 and ✅ "),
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
// What the terminal draws, not what Pi calculates. Each row has its place, so
// what runs over the edge is overwritten.
function grid(rows: Array<string>, cluster: boolean) {
  const screen = new Screen(80, 24, () => {});
  screen.vt.vtWrite(
    Buffer.from(
      `\u001b[?2027${cluster ? "h" : "l"}` +
        rows.map((row, y) => `\u001b[${y + 1};1H\u001b[2K${row}`).join(""),
    ),
  );
  return screen.text();
}
const decode = (shown: string) =>
  shown
    .replaceAll(/⟦|⟧/gu, "")
    .replaceAll(/⟨U\+([0-9A-F]+)⟩/gu, (_, hex: string) =>
      String.fromCodePoint(Number.parseInt(hex, 16)),
    );
for (const [name, text] of Object.entries({
  "skin tones": "👍🏽".repeat(12) + "HIDDEN" + "漢".repeat(300),
  flags: "🇩🇪".repeat(8) + "HIDDEN" + "漢".repeat(200),
  families: "👨‍👩‍👧".repeat(8) + "HIDDEN" + "漢".repeat(200),
  hearts: "❤️".repeat(12) + "HIDDEN" + "漢".repeat(200),
  keycaps: "1️⃣".repeat(8) + "HIDDEN" + "漢".repeat(200),
  dashes: "\u2E3B".repeat(12) + "HIDDEN" + "漢".repeat(200),
})) {
  for (const cluster of [false, true]) {
    test(`the terminal shows all that is saved: ${name}, clusters ${cluster ? "on" : "off"}`, () => {
      const { draw, dialog } = ask(text, "Run checks");
      const rows = draw();
      expect(dialog.readable()).toBe(true);
      const seen = grid(rows, cluster).split("\n");
      expect(decode(joined(seen))).toContain(text);
      // No row lost or moved its frame.
      const framed = rows.filter((r) => r.includes("│")).length;
      expect(seen.filter((r) => /^ *│.*│$/u.test(r))).toHaveLength(framed);
    });
  }
}
test("a name in the title keeps no emoji of uncertain width", () => {
  expect(quoted("Run 👍🏽 ❤️ 🇩🇪 checks")).toBe("‹Run 👍 ❤  checks›");
});
test("join marks stand only around a word that can break", () => {
  const { message } = ask("漢 한 漢字 plain", "Run checks");
  expect(message).toContain("漢 한 ⟦漢字⟧ plain");
});
test("the size that is needed is never cut off", () => {
  const { draw, dialog } = ask(samples.Chinese, "Run checks");
  for (let width = 8; width < 80; width++) {
    const notice = draw(width, 3).join("\n");
    const [, columns = "", rows = ""] = /(\d+)×(\d+)(?!\d)/u.exec(notice) ?? [];
    expect(notice).not.toContain("…");
    draw(Number(columns), Number(rows));
    expect(dialog.readable()).toBe(true);
  }
});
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
