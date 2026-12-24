import { expect, test } from "bun:test";
import { down, enter, esc, up } from "./queue-fixture.ts";
import { burst, interrupt, sized, text } from "./queue-panel-fixture.ts";

function interrupted(cols: number) {
  const h = sized(cols, 14);
  h.key("one", enter, "two", enter, up);
  return interrupt(h);
}
function ordinary(cols: number) {
  const h = sized(cols, 14);
  h.key("one", enter, "two", enter);
  return h;
}
const around = [-1, 0, 1].flatMap((dy) =>
  [-1, 0, 1].map((dx) => [dx, dy] as const),
);
for (const [name, start] of [
  ["ordinary", ordinary],
  ["held", interrupted],
] as const) {
  test(`opening clicks repeated within one cell press nothing: ${name}`, () => {
    for (const cols of [32, 38, 56, 94]) {
      const width = name === "held" ? Math.min(cols, 33) : 16;
      for (let x = 0; x < width; x++) {
        using h = start(cols);
        const y = h.row("queued here");
        burst(h, x, y, 1);
        expect(text(h)).toContain("Queue paused");
        const before = text(h);
        for (const [dx, dy] of around) {
          burst(h, Math.max(0, x + dx), y + dy, 1);
        }
        // Not stopped, resumed, edited, removed or even reselected.
        expect(text(h)).toBe(before);
        expect(h.owner.paused).toBe(true);
        expect(h.sent).toEqual([]);
      }
    }
  });
}
test("deliberate buttons work straight after opening a held list", () => {
  for (const cols of [32, 38, 56, 94]) {
    for (const [label, sent, left] of [
      ["[Done]", [], ["one", "two"]],
      ["[Remove]", [], ["two"]],
      ["[Edit]", [], ["one!", "two"]],
      ["[Stop]", [{ type: "abort" }], []],
    ] as const) {
      using h = interrupted(cols);
      burst(h, Math.min(cols, 33) - 2, h.row("queued here"), 1);
      h.click(label);
      if (label === "[Edit]") {
        h.key("!");
        h.click("[Save]");
      }
      if (label !== "[Done]") {
        h.click("[Done]");
      }
      expect(h.sent).toEqual([...sent]);
      const taken = [h.owner.take("steer"), h.owner.take("steer")];
      expect(taken.flatMap((item) => item?.text ?? [])).toEqual([...left]);
    }
  }
});
test("recovered typing reopens in the editor clear of the opening click", () => {
  for (const cols of [32, 38, 56, 94]) {
    using h = sized(cols, 14);
    h.key("one", enter, "two", enter, up, enter, " draft");
    h.events.receive({
      type: "extension_ui_request",
      id: "question",
      method: "confirm",
      title: "Check?",
      message: "Choose",
    });
    h.frame();
    h.key("\u001b[17~", esc);
    h.sent.length = 0;
    const y = h.row("queued here");
    burst(h, 3, y, 1);
    expect(text(h)).toContain("Recovered");
    // Any later input replaces that one-time message with the usual keys.
    burst(h, 0, y, 1);
    const before = text(h);
    expect(before).toContain("one draft");
    for (let x = 0; x < Math.min(cols, 33); x++) {
      burst(h, x, y - 1, 1);
      burst(h, x, y, 1);
    }
    expect(text(h)).toBe(before);
    expect(h.sent).toEqual([]);
    h.click("[Save]");
    h.click("[Done]");
    expect(h.owner.take("steer")?.text).toBe("one draft");
  }
});
const undrawn = [32, 38, 56, 94].flatMap((cols) =>
  [ordinary, interrupted].flatMap((start) =>
    around.map(([dx, dy]) => ({ cols, start, dx, dy })),
  ),
);
test("a second click before the next redraw cannot reach the old frame", () => {
  for (const { cols, start, dx, dy } of undrawn) {
    using h = start(cols);
    const y = h.row("queued here");
    const click = (x: number, row: number) => {
      h.raw(`\u001b[<0;${x + 1};${row + 1}M`);
      h.raw(`\u001b[<0;${x + 1};${row + 1}m`);
    };
    click(10, y);
    click(10 + dx, y + dy);
    h.key(down);
    expect(text(h)).toContain("› ⠿ #2");
    expect(text(h)).not.toMatch(/F6|\[Undo\]|Editing/u);
    expect(h.editor.focused).toBe(false);
    expect(h.owner.paused).toBe(true);
    expect(h.sent).toEqual([]);
  }
});
test("two prompts stay visible at the smallest full layout", () => {
  using h = sized(32, 10);
  h.key("check the build", enter, "summarize the results", enter, up);
  expect(text(h)).toContain("#1 Steer");
  expect(text(h)).toContain("#2 Steer");
  expect(text(h)).toContain("[Done]");
});
