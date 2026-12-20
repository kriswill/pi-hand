import { required } from "./required.ts";
import { Attachments } from "../tui/attachments.ts";
import { initTheme } from "@earendil-works/pi-coding-agent";
import { inlineMarker, makeEditor, maxImageBytes } from "../tui/input.ts";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { TuiAltScreen, ProcessTerminal } from "@earendil-works/pi-tui";
import { expect, test } from "bun:test";
import { localImageLinks } from "../tui/artifacts.ts";
import { pasteChoice } from "../tui/paste.ts";

const reject = () => {
  throw Error("unexpected attachment or text");
};

test("local preview finds image links, not remote URLs, HTML, code or unrelated links", () => {
  const text = [
    "![chart](one%20chart.png)",
    "![same](./one%20chart.png)",
    "![external](https://example.org/a.png)",
    "![data](data:image/png,foo.png)",
    "![encoded](%2F%2Fexample.test/x.png)",
    "[file](other.png)",
    '<img src="pic.png">',
    "![bad](a%0Ab.png)",
    "![malformed](a%b.png)",
    "![bad](a.svg)",
    "```md\n![example](private.png)\n```",
    "![other](/tmp/other.jpg)",
  ].join("\n\n");
  expect(localImageLinks(text, "/work")).toEqual([
    "/work/one chart.png",
    "/tmp/other.jpg",
  ]);
});

test("local preview never accepts attach keys, requires full review and is single-use", () => {
  const screen = { columns: 36, rows: 1 };
  const ui = pasteChoice(() => screen);
  const opened: Array<string> = [];

  const key = (key: string) => ui.handle(key, reject, reject);
  expect(ui.preview("/tmp/chart.png", (f) => opened.push(f))).toBe(true);
  ui.panel.render(36);
  key("\u0010");
  screen.rows = 10;
  key("\u0010");
  ui.panel.render(36);
  key("\u0001");
  key("\u0014");
  key("\r");
  expect(opened).toEqual([]);
  key("\u0010");
  key("\u0010");
  expect(opened).toEqual(["/tmp/chart.png"]);
});

test("ordered, bounded attachment snapshots survive removal and recovery", () => {
  const editor = { marker: "" };
  const tray = new Attachments(editor);
  const pic = { type: "image" as const, data: "YWJj", mimeType: "image/png" };
  for (const name of ["a", "b", "c", "d"]) {
    tray.add(pic, name);
  }
  expect(() => tray.add(pic, "extra")).toThrow("Four");
  const snapshot = tray.current;
  expect(tray.remove(3)).toBe(true);
  expect(tray.remove(3)).toBe(false);
  expect(editor.marker).toBe("[Image #1] [Image #2] [Image #4]");
  expect(() =>
    tray.add(
      { ...pic, data: Buffer.alloc(maxImageBytes).toString("base64") },
      "big",
    ),
  ).toThrow("10 MiB");
  tray.show();
  expect(editor.marker).toBe("");
  tray.show(snapshot);
  expect(tray.current.map((item) => item.name)).toEqual(["a", "b", "c", "d"]);
});

test("narrow panes keep all image IDs visible and reserve typing space", () => {
  const editor = { marker: "" };
  const tray = new Attachments(editor);
  for (let i = 0; i < 4; i++) {
    tray.add(
      { type: "image", data: "YWJj", mimeType: "image/png" },
      "file.png",
    );
  }
  for (const width of [12, 20, 32, 52, 80, 106, 132]) {
    expect(inlineMarker(width, editor.marker)).toBe(false);
    const rows = tray.panel.render(width);
    expect(rows.every((line) => visibleWidth(line) <= width)).toBe(true);
    expect(rows.map(stripTerminalSequences).join(" ")).toMatch(
      /#1\s+#2\s+#3\s+#4/,
    );
  }
});

test("pending reload fits the top rule without displacing scroll counts or the draft", () => {
  initTheme("dark");
  let pending = "";
  const editor = makeEditor(
    new TuiAltScreen(new TestTerminal()),
    () => "",
    () => (pending ? { reason: pending } : undefined),
  );
  pending = "Source changed";
  for (const width of [8, 12, 24, 48]) {
    const top = required(editor.render(width)[0]);
    expect(visibleWidth(top)).toBe(width);
    expect(stripTerminalSequences(top)).toContain(width < 12 ? "↻" : "reload");
  }
  editor.setText("a\n".repeat(12) + "end");
  for (const width of [14, 25, 36, 52, 80, 115]) {
    pending = "";
    const before = editor.render(width);
    pending = "Source changed";
    const [top, ...rest] = editor.render(width);
    expect(rest).toEqual(before.slice(1));
    expect(visibleWidth(required(top))).toBe(width);
    const plain = stripTerminalSequences(required(top));
    expect(plain).toContain("↑ 8 more");
    if (width >= 25) {
      expect(plain).toContain("reload");
    }
    if (width >= 80) {
      expect(plain).toEndWith("Source changed · reload pending until idle ──");
    }
  }
});

class TestTerminal extends ProcessTerminal {
  override get rows() {
    return 15;
  }
}
