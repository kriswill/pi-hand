import { expect, test } from "bun:test";
import { down, enter, esc, up } from "./queue-fixture.ts";
import {
  burst,
  column,
  interrupt,
  pixel,
  sized,
  text,
} from "./queue-panel-fixture.ts";

const lines = (count: number) =>
  Array.from({ length: count }, (_, i) => `line ${i}`).join("\n");
const drafts = [
  { name: "2 lines", text: lines(2), pictures: 0 },
  { name: "3 lines", text: lines(3), pictures: 0 },
  { name: "4 lines", text: lines(4), pictures: 0 },
  { name: "tall", text: lines(12), pictures: 0 },
  { name: "wrapped", text: "wrapped words ".repeat(9).trim(), pictures: 0 },
  { name: "picture", text: "", pictures: 1 },
  { name: "picture and text", text: "line 0", pictures: 1 },
  { name: "picture and tall", text: lines(12), pictures: 1 },
];
const sizes = [
  [32, 14],
  [56, 14],
  [94, 24],
] as const;
const kinds = ["ordinary", "held", "recovered"] as const;
type Case = {
  cols: number;
  rows: number;
  kind: (typeof kinds)[number];
  draft: (typeof drafts)[number];
};
const cases = sizes.flatMap(([cols, rows]) =>
  kinds.flatMap((kind) =>
    drafts.map((draft): Case => ({ cols, rows, kind, draft })),
  ),
);
function start({ cols, rows, kind, draft }: Case) {
  const h = sized(cols, rows);
  h.key("one", enter, "two", enter);
  if (kind !== "ordinary") {
    h.key(up, ...(kind === "recovered" ? [enter, " more"] : []));
    interrupt(h);
  }
  h.editor.setText(draft.text);
  for (let i = 0; i < draft.pictures; i++) {
    h.drafts.pictures.add(pixel, "draft.png");
  }
  h.key("\u001b[D");
  h.frame();
  return h;
}
const around = [-1, 0, 1].flatMap((dy) =>
  [-1, 0, 1].map((dx) => [dx, dy] as const),
);
test("over any draft, repeated opening clicks press nothing", () => {
  for (const c of cases) {
    // One cell under each list button, wherever the label reaches.
    for (const x of c.kind === "ordinary" ? [3, 11] : [3, 11, 20, 27]) {
      using h = start(c);
      const y = h.row("queued here"),
        cursor = h.editor.getCursor(),
        staged = h.drafts.pictures.current;
      burst(h, x, y, 1);
      expect(text(h)).toMatch(
        c.kind === "recovered" ? /\[Save\]/u : /\[Done\]/u,
      );
      // Clear the one-time recovery message, then nothing may change again.
      burst(h, x, y, 1);
      const before = text(h);
      for (const [dx, dy] of around) {
        burst(h, x + dx, y + dy, 1);
      }
      expect(text(h)).toBe(before);
      expect(h.owner.paused).toBe(true);
      expect(h.sent).toEqual([]);
      expect(h.editor.getText()).toBe(c.draft.text);
      expect(h.editor.getCursor()).toEqual(cursor);
      expect(h.drafts.pictures.current).toBe(staged);
    }
  }
});
test("over any draft, a second click before a redraw reaches nothing", () => {
  for (const c of cases) {
    using h = start(c);
    const y = h.row("queued here");
    for (const [dx, dy] of [[0, 0], ...around] as const) {
      h.raw(`\u001b[<0;${12 + dx};${y + dy + 1}M`);
      h.raw(`\u001b[<0;${12 + dx};${y + dy + 1}m`);
    }
    expect(text(h)).not.toMatch(/F6|\[Undo\]/u);
    expect(h.editor.focused).toBe(false);
    expect(h.owner.paused).toBe(true);
    expect(h.sent).toEqual([]);
    expect(h.editor.getText()).toBe(c.draft.text);
  }
});
test("over any draft, deliberate buttons work straight after opening", () => {
  for (const c of cases.filter(({ kind }) => kind === "held")) {
    for (const [label, left] of [
      ["[Done]", ["one", "two"]],
      ["[Remove]", ["two"]],
      ["[Edit]", ["one!", "two"]],
      ["[Stop]", []],
    ] as const) {
      using h = start(c);
      const cursor = h.editor.getCursor();
      burst(h, 20, h.row("queued here"), 1);
      h.click(label);
      if (label === "[Edit]") {
        h.key("!");
        h.click("[Save]");
      }
      if (label !== "[Done]") {
        h.key(esc);
      }
      expect(h.sent).toEqual(label === "[Stop]" ? [{ type: "abort" }] : []);
      const taken = [h.owner.take("steer"), h.owner.take("steer")];
      expect(taken.flatMap((item) => item?.text ?? [])).toEqual([...left]);
      expect(h.editor.focused).toBe(true);
      expect(h.editor.getText()).toBe(c.draft.text);
      expect(h.editor.getCursor()).toEqual(cursor);
      expect(h.drafts.pictures.count).toBe(c.draft.pictures);
    }
  }
});
test("the draft keeps its rows, or the conversation does", () => {
  for (const c of cases.filter(({ kind }) => kind === "ordinary")) {
    using h = start(c);
    const before = h.frame(),
      y = h.row("queued here");
    burst(h, 3, y, 1);
    const after = h.frame();
    expect(after.length).toBe(c.rows);
    if (after.some((row) => row.includes("+11 lines"))) {
      // Summarized: the list starts below the clicked row.
      expect(h.row("Queue paused")).toBeGreaterThan(y);
      expect(after.slice(0, y).join("\n")).toBe(
        before
          .slice(0, y)
          .join("\n")
          .replace(/ · esc.*/u, ""),
      );
    } else {
      expect(h.row("↑↓ select")).toBe(y);
      expect(after[y + 1]).toBe(before[y + 1]);
      expect(h.row("[Done]")).toBeLessThan(y - 1);
    }
  }
});
test("keyboard, drag and wheel stay aligned below a summarized draft", () => {
  using h = sized(56, 14);
  h.key("one", enter, "two", enter, "three", enter);
  h.editor.setText(lines(12));
  h.drafts.pictures.add(pixel, "draft.png");
  h.click("queued here");
  expect(text(h)).toContain("+11 lines · 1 image");
  h.key("j", down);
  expect(text(h)).toContain("› ⠿ #3");
  h.mouse(2, h.row("#3 Steer"), "press");
  h.mouse(2, h.row("#2 Steer"), "drag");
  expect(text(h)).toContain("Drop above #2");
  h.mouse(2, h.row("#2 Steer"), "release");
  expect(h.row("#3 Steer")).toBeLessThan(h.row("#2 Steer"));
  // Only two of the three rows fit here; selecting brings the first into view.
  h.key("k");
  h.click("⠿ #1");
  h.click("[Remove]");
  expect(text(h)).not.toContain("#1 Steer");
  h.click("[Stop]");
  h.click("[Done]");
  expect(h.sent).toEqual([{ type: "abort" }]);
  expect(h.owner.count).toBe(2);
});
test("when neither place fits, one line says how to leave and hides no buttons", () => {
  for (const [cols, rows, count, pictures] of [
    [56, 14, 4, 1],
    [56, 11, 3, 0],
    [32, 10, 2, 0],
  ] as const) {
    using h = sized(cols, rows);
    h.key("one", enter, "two", enter);
    h.editor.setText(lines(count));
    for (let i = 0; i < pictures; i++) {
      h.drafts.pictures.add(pixel, "draft.png");
    }
    h.frame();
    const y = h.row("queued here");
    burst(h, 3, y, 1);
    expect(h.row("Esc done")).toBe(y);
    expect(text(h)).not.toMatch(/\[(?:Edit|Remove|Done|Undo|Stop|Save)\]/u);
    for (let row = 0; row < rows; row++) {
      burst(h, 3, row, 1);
      burst(h, column(h, "Esc done"), row, 1);
    }
    expect(h.owner.paused).toBe(true);
    h.key(esc);
    expect(h.owner.paused).toBe(false);
    expect(h.editor.focused).toBe(true);
    expect(h.editor.getText()).toBe(lines(count));
    expect(h.sent).toEqual([]);
  }
});
