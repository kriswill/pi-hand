import { expect, test } from "bun:test";
import { setKittyProtocolActive, visibleWidth } from "@earendil-works/pi-tui";
import { up, down, enter, altEnter, esc, del } from "./queue-fixture.ts";
import {
  burst,
  column,
  pixel,
  resize,
  sized,
  text,
} from "./queue-panel-fixture.ts";
import type { Host } from "./queue-panel-fixture.ts";

const long =
  "Compare the export with the dashboard for each region, then list every row that differs, its source, the filter that caused it and the smallest safe fix. Do not change stored data.";
function wheel(h: Host, y: number, direction: 1 | -1) {
  h.key(`\u001b[<${direction < 0 ? 64 : 65};6;${y + 1}M`);
}
for (const [cols, rows] of [
  [94, 24],
  [56, 14],
] as const) {
  test(`two short prompts keep the conversation, busy line and prompt ${cols}x${rows}`, () => {
    using h = sized(cols, rows);
    h.key("check the build", enter, "summarize the results", enter, up);
    const frame = h.frame(),
      view = frame.join("\n");
    expect(frame.length).toBe(rows);
    for (const part of [
      "Latest question",
      "Thinking…",
      "Queue paused · agent still working",
      "Close the queue to write",
      "Esc done, resumes · Enter edit · Del remove",
    ]) {
      expect(view).toContain(part);
    }
    // Heading, two prompts, actions and two rows of keys: nothing repeated.
    expect(h.row("Close the queue") - h.row("Queue paused")).toBe(7);
    expect(view.split("check the build").length).toBe(2);
    expect(view.split("›  ").length + view.split("› ⠿").length).toBe(3);
    // Escape closes the list, so nothing may claim that it interrupts.
    expect(view).not.toContain("esc to interrupt");
    expect(view).not.toContain("enter queues");
    h.key(esc);
    expect(text(h)).not.toContain("Queue paused");
    expect(text(h)).not.toContain("esc to interrupt");
    h.key("x");
    expect(text(h)).toContain("esc");
    expect(h.sent).toEqual([]);
  });
}
test("long and multiline prompts show details that scroll without moving the list", () => {
  using h = sized(56, 14);
  h.owner.append({ text: long, lane: "steer", pictures: [] });
  h.owner.append({ text: "one\ntwo\nthree", lane: "steer", pictures: [] });
  h.owner.append({ text: "short", lane: "followUp", pictures: [] });
  h.click("queued");
  const first = h.row("#1 Steer");
  const detail = h.row("│ Compare the export");
  expect(text(h)).toContain("↓");
  wheel(h, detail, 1);
  expect(text(h)).toContain("↑1");
  expect(h.row("› ⠿ #1")).toBe(first);
  wheel(h, first, 1);
  expect(h.row("› ⠿ #2")).toBe(first + 1);
  expect(text(h)).toContain("│ one");
  h.key(down);
  expect(h.row("› ⠿ #3")).toBeGreaterThan(first);
  expect(h.owner.paused).toBe(true);
});
test("clicks on the paused draft reach neither it nor the list", () => {
  using h = sized(56, 24);
  h.key("one", enter, "two", enter, "private draft", "\u001b[D");
  const at = h.editor.getCursor();
  h.click("queued");
  h.click("private draft");
  h.key("typed", " ");
  expect(h.editor.getText()).toBe("private draft");
  expect(h.editor.focused).toBe(false);
  expect(text(h)).toContain("Queue paused");
  h.key(del);
  h.click("[Done]");
  expect(h.editor.focused).toBe(true);
  expect(h.editor.getCursor()).toEqual(at);
  h.key("!");
  expect(h.editor.getText()).toBe("private draf!t");
  expect(h.owner.take("steer")?.text).toBe("two");
  expect(h.sent).toEqual([]);
});
test("a staged picture and tall draft are summarized, then return unchanged", () => {
  using h = sized(56, 14);
  h.owner.append({ text: "one", lane: "steer", pictures: [] });
  h.owner.append({
    text: "two",
    lane: "steer",
    pictures: [{ picture: pixel, id: 1, name: "/private/dir/first.png" }],
  });
  h.click("queued");
  h.key(down);
  expect(text(h)).toContain("Images: first.png");
  expect(text(h)).not.toContain("private/dir");
  h.key(esc);
  h.drafts.pictures.add(pixel, "draft.png");
  const staged = h.drafts.pictures.current;
  h.editor.setText("a\nb\nc\nd\ne");
  h.click("queued");
  expect(text(h)).toContain("› a · +4 lines · 1 image");
  h.key(esc);
  expect(h.drafts.pictures.current).toBe(staged);
  expect(h.editor.getText()).toBe("a\nb\nc\nd\ne");
  h.owner.take("steer");
  expect(h.owner.take("steer")?.pictures[0]?.name).toContain("first.png");
});
const nearby = [32, 36, 37, 94].flatMap((cols) =>
  ["[Save]", "[Cancel]"].flatMap((label) =>
    [-1, 0, 1].flatMap((dy) =>
      Array.from({ length: label.length + 2 }, (_, i) => ({
        cols,
        label,
        dx: i - 1,
        dy,
      })),
    ),
  ),
);
test("no burst or drift near Save or Cancel finishes the list or drops a prompt", () => {
  for (const { cols, label, dx, dy } of nearby) {
    using h = sized(cols, 14);
    // An earlier saved edit gives narrow lists their second row of buttons.
    h.key("one", enter, "two", enter, up, down, enter, "!", enter, down, enter);
    const x = column(h, label),
      y = h.row(label);
    burst(h, x + 1, y, 1);
    burst(h, Math.max(0, x + dx), y + dy, 4);
    expect(h.owner.paused).toBe(true);
    expect(text(h)).toMatch(/Queue paused|Editing/u);
    h.key("\u001b[27u", "\u001b[27u");
    expect(text(h)).not.toMatch(/Queue paused|Editing/u);
    expect(h.owner.count).toBe(2);
    expect(h.sent).toEqual([]);
  }
});
test("buttons keep their columns while others come and go", () => {
  for (const cols of [32, 36, 37, 94]) {
    using h = sized(cols, 14);
    h.key("one", enter, "two", enter, up);
    const at = ["[Edit]", "[Remove]", "[Done]", "[Stop]"].map((label) =>
      column(h, label),
    );
    const stop = h.row("[Stop]");
    h.click("[Edit]");
    expect([column(h, "[Stop]"), h.row("[Stop]")]).toEqual([cols - 6, stop]);
    h.key(esc);
    h.click("[Remove]");
    expect(
      ["[Edit]", "[Remove]", "[Done]", "[Stop]"].map((label) =>
        column(h, label),
      ),
    ).toEqual(at);
    expect(h.row("[Stop]")).toBe(stop);
    const undo = column(h, "[Undo]") + 1,
      y = h.row("[Undo]");
    burst(h, undo, y, 1);
    expect(text(h)).not.toContain("[Undo]");
    burst(h, undo, y, 3);
    h.key(esc, "\u001b[27u");
    expect(h.sent).toEqual([]);
    h.click("queued");
    h.key(del, del);
    expect(text(h)).toContain("No prompts left");
    expect(text(h)).not.toContain("[Edit]");
    expect(column(h, "[Done]")).toBe(at[2] ?? -1);
    h.click("[Done]");
    expect(h.owner.count).toBe(0);
  }
});
test("repeated clicks that open the list never act inside it", () => {
  using h = sized(94, 24);
  h.key("one", enter, "two", enter, up, esc, esc);
  // The second Escape leaves a notice beside the count.
  expect(text(h)).toContain("Ctrl+C stops the job");
  const y = h.row("queued");
  for (let x = 1; x < 15; x += 3) {
    burst(h, x, y, 4);
    expect(text(h)).toContain("Queue paused");
    expect(h.owner.paused).toBe(true);
    h.key(down, esc);
  }
  expect(h.sent).toEqual([]);
});
test("clicks that arrive before a redraw cannot press the previous frame's buttons", () => {
  for (const count of [2, 3, 4]) {
    using h = sized(94, 24);
    h.key("one", enter, "two", enter, up, enter, "!");
    const x = column(h, "[Save]") + 1,
      y = h.row("[Save]");
    const { ui } = h.client,
      draw = ui.renderNow.bind(ui);
    ui.renderNow = () => {};
    burst(h, x, y, count);
    ui.renderNow = draw;
    expect(text(h)).toContain("[Done]");
    expect(text(h)).toContain("#1 Steer  one!");
    expect(h.owner.paused).toBe(true);
  }
});
const letters = {
  plain: { j: "j", k: "k", altJ: "\u001bj", altK: "\u001bk" },
  enhanced: {
    j: "\u001b[106u",
    k: "\u001b[107u",
    altJ: "\u001b[106;3u",
    altK: "\u001b[107;3u",
  },
  repeat: {
    j: "\u001b[106;1:2u",
    k: "\u001b[107;1:2u",
    altJ: "\u001b[106;3:2u",
    altK: "\u001b[107;3:2u",
  },
};
for (const [mode, { j, k, altJ, altK }] of Object.entries(letters)) {
  test(`j and k select, only Alt reorders: ${mode}`, () => {
    setKittyProtocolActive(mode !== "plain");
    try {
      using h = sized(94, 24);
      h.key("one", enter, "two", enter, "three", enter, up);
      const order = () =>
        h
          .frame()
          .flatMap((row) => /⠿ #(\d)/u.exec(row)?.[1] ?? [])
          .join("");
      const chosen = () => /› ⠿ #(\d)/u.exec(text(h))?.[1];
      const steps = [j, j, j, k, k, k, down, up].map((key) => {
        h.key(key);
        return chosen();
      });
      expect(steps).toEqual(["2", "3", "3", "2", "1", "1", "2", "1"]);
      // Selecting changes nothing that could be undone, sent or resumed.
      expect(order()).toBe("123");
      expect(text(h)).not.toMatch(/\d edits?/u);
      expect(text(h)).not.toContain("[Undo]");
      expect(h.owner.paused).toBe(true);
      h.key(altJ);
      expect([order(), chosen()]).toEqual(["213", "1"]);
      h.key(altK);
      expect([order(), chosen()]).toEqual(["123", "1"]);
      expect(text(h)).toContain("2 edits");
      h.key(esc);
      expect(h.editor.getText()).toBe("");
      expect(h.owner.take("steer")?.text).toBe("one");
      expect(h.sent).toEqual([]);
    } finally {
      setKittyProtocolActive(false);
    }
  });
  test(`j and k stay literal in text: ${mode}`, () => {
    setKittyProtocolActive(mode !== "plain");
    try {
      using h = sized(94, 24);
      h.key("one", enter, "two", enter);
      // The prompt itself has no new shortcuts.
      h.key(j, k);
      expect(h.editor.getText()).toBe("jk");
      h.click("queued");
      h.key(j, enter, j, k, "J", "K");
      expect(text(h)).toContain("Editing #2");
      expect(text(h)).toContain("twojkJK");
      h.key(enter, esc);
      expect(h.editor.getText()).toBe("jk");
      expect(h.owner.take("steer")?.text).toBe("one");
      expect(h.owner.take("steer")?.text).toBe("twojkJK");
      expect(h.sent).toEqual([]);
    } finally {
      setKittyProtocolActive(false);
    }
  });
}
test("hints separate selecting from reordering and keep whole phrases", () => {
  for (const [cols, first, second] of [
    [
      94,
      "Esc done, resumes · Enter edit · Del remove",
      "↑↓ select · Alt+↑↓ reorder · drag ⠿",
    ],
    [
      56,
      "Esc done, resumes · Enter edit · Del remove",
      "↑↓ select · Alt+↑↓ reorder · drag ⠿",
    ],
    [
      36,
      "Esc done, resumes · Enter edit",
      "↑↓ select · Alt+↑↓ reorder · drag ⠿",
    ],
    [32, "Esc done, resumes · Enter edit", "↑↓ select · Alt+↑↓ reorder"],
  ] as const) {
    using h = sized(cols, 14);
    h.key("one", enter, "two", enter, up);
    const at = h.row("Esc done");
    const lines = h.frame().slice(at, at + 2);
    expect(lines.map((line) => line.trim())).toEqual([first, second]);
    // The letter keys work too, but the hints name only the arrows.
    expect(lines.join(" ")).not.toMatch(/j\/?k/iu);
    // One prompt cannot be selected against or reordered.
    h.key(del);
    expect(text(h)).not.toMatch(/select|reorder/u);
  }
});
const search = "\u001b[102;6u";
for (const inline of [false, true]) {
  test(`search waits for the list to close, inline=${inline}`, () => {
    using h = sized(94, 24);
    h.key("one", enter, "two", enter, up, down, del);
    if (inline) {
      h.key(enter, " extra");
    }
    h.key(search, "\u001b[102;6:3u");
    expect(text(h)).not.toContain("Find in transcript");
    expect(text(h)).toContain("Close the queue to search");
    h.key(...(inline ? ["!", enter] : []), esc);
    expect(text(h)).not.toContain("F6");
    // Control: once closed, search opens and hands typing back to the prompt.
    h.key(search);
    expect(text(h)).toContain("Find in transcript");
    h.key("q", search, "x");
    expect(h.editor.getText()).toBe("x");
    expect(h.owner.take("steer")?.text).toBe(inline ? "one extra!" : "one");
    expect(h.owner.take("steer")).toBeUndefined();
    expect(h.sent).toEqual([]);
  });
}
test("a layer opened over the list never returns the keyboard to it once closed", () => {
  using h = sized(94, 24);
  h.key("one", enter, "two", enter, up);
  const layer = { invalidate() {}, render: () => ["Synthetic layer"] };
  const handle = h.client.ui.showOverlay(layer);
  h.events.receive({ type: "queue_update", steering: [], followUp: [] });
  expect(text(h)).toContain("F6");
  handle.hide();
  h.key("\u001b[17~", "x");
  expect(h.editor.getText()).toBe("x");
  expect(h.owner.paused).toBe(true);
  expect(h.sent).toEqual([]);
});
for (const enhanced of [false, true]) {
  test(`inline newline and save keys, enhanced=${enhanced}`, () => {
    setKittyProtocolActive(enhanced);
    try {
      const newlines = ["\n", "\u001b[13;2u"].concat(
        enhanced ? ["\u001b[106;5u", "\u001b\r"] : ["\u001b[27;2;13~"],
      );
      for (const newline of newlines) {
        using h = sized(94, 24);
        h.key("one", enter, "two", enter, up, enter, newline, "next");
        expect(text(h)).toContain("[Save]");
        h.key(enter);
        expect(text(h)).toContain("[Done]");
        h.key(esc);
        expect(h.owner.take("steer")?.text).toBe("one\nnext");
        expect(h.editor.getText()).toBe("");
        expect(h.sent).toEqual([]);
      }
    } finally {
      setKittyProtocolActive(false);
    }
  });
}
test("the busy line and footer drop hints the open list has taken", () => {
  using h = sized(94, 24);
  h.key("one", enter, "two", enter);
  expect(text(h)).toContain("esc to interrupt");
  expect(text(h)).toContain("enter queues a message");
  h.key(up);
  expect(text(h)).not.toContain("esc to interrupt");
  expect(text(h)).not.toContain("enter queues a message");
  h.key("\u0003");
  expect(h.sent).toEqual([{ type: "abort" }]);
});
test("hidden edit text is reported in the direction it is hidden", () => {
  using h = sized(56, 14);
  h.owner.append({ text: "short", lane: "steer", pictures: [] });
  h.owner.append({ text: `${long} ${long}`, lane: "steer", pictures: [] });
  h.click("queued");
  h.key(enter);
  expect(text(h)).not.toContain("more");
  h.key(esc, down, enter);
  expect(text(h)).toContain("↑ more");
  expect(text(h)).not.toContain("↓ more");
  h.key(...Array.from({ length: 12 }, () => up));
  expect(text(h)).toContain("↓ more");
  expect(text(h)).not.toContain("↑ more");
  expect(text(h)).not.toContain("rows hidden");
});
test("rows moved by a live redraw cancel the drag, not the list", () => {
  using h = sized(94, 24);
  h.key("one", enter, "two", enter, "three", enter, up);
  const y = h.row("#3 Steer");
  h.mouse(2, y, "press");
  h.mouse(2, h.row("#1 Steer"), "drag");
  expect(text(h)).toContain("Drop above #1");
  h.events.receive({
    type: "extension_ui_request",
    id: "status",
    method: "setStatus",
    statusKey: "synthetic",
    statusText: "New status row",
  });
  h.frame();
  h.mouse(2, y - 2, "release");
  expect(text(h)).not.toContain("Drop above");
  expect(h.row("#1 Steer")).toBeLessThan(h.row("#3 Steer"));
  expect(h.owner.paused).toBe(true);
});
test("every size shows a way out; visible buttons sit where they are drawn", () => {
  for (const cols of [24, 28, 32, 36, 56, 94]) {
    for (const rows of [6, 8, 9, 10, 12, 14, 24]) {
      using h = sized(cols, rows);
      h.key("one", enter, long, altEnter, up);
      const frame = h.frame();
      expect(frame.length).toBe(rows);
      expect(frame.every((row) => visibleWidth(row) <= cols)).toBe(true);
      expect(frame.join("\n")).toContain("Esc done");
      const compact = cols >= 32 && rows >= 10;
      expect(frame.join("\n").includes("[Remove]")).toBe(compact);
      if (!compact) {
        h.key(del, enter);
        expect(h.owner.paused).toBe(true);
        resize(h, 56, 14);
        expect(text(h)).toContain("› ⠿ #1");
      }
      h.click("[Remove]");
      h.click("[Done]");
      expect(h.owner.count).toBe(1);
      expect(h.owner.take("followUp")?.text).toBe(long);
      expect(h.sent).toEqual([]);
    }
  }
});
test("a long inline edit keeps its cursor visible and survives resizing", () => {
  using h = sized(56, 24);
  h.owner.append({ text: long, lane: "steer", pictures: [] });
  h.click("queued");
  h.key(enter, " END");
  for (const [cols, rows] of [
    [56, 14],
    [36, 10],
    [28, 10],
    [94, 24],
  ] as const) {
    const view = resize(h, cols, rows).join("\n");
    expect(view).toContain(cols < 32 ? "Esc close, keep" : "END");
  }
  // A deliberate Done straight after Save works without waiting.
  h.click("[Save]");
  h.click("[Done]");
  expect(h.owner.take("steer")?.text).toBe(long + " END");
});
test("the conversation still scrolls while the list keeps the keyboard", () => {
  using h = sized(56, 14);
  for (let i = 0; i < 12; i++) {
    h.client.chat.user(`Older message ${i}`);
  }
  h.key("one", enter, "two", enter, up);
  const before = text(h);
  wheel(h, 0, -1);
  expect(text(h)).not.toBe(before);
  expect(text(h)).toContain("› ⠿ #1");
  h.key(down);
  expect(text(h)).toContain("› ⠿ #2");
  h.click("[Stop]");
  expect(h.sent).toEqual([{ type: "abort" }]);
  expect(text(h)).toContain("Queue held · waits for your next prompt");
  expect(text(h)).not.toContain("[Stop]");
});
