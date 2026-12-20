import { test, expect } from "bun:test";
import { stripTerminalSequences } from "@earendil-works/pi-tui";
import { pastedImage, pasteChoice, windowsPaste } from "../tui/paste.ts";
import { imageBytes, maxImageBytes } from "../tui/input.ts";

const bracket = (text: string) => `\u001b[200~${text}\u001b[201~`;
test("recognize standalone bracketed paths, not typed text, commands or snippets", () => {
  for (const [raw, path] of [
    ["/tmp/a.png", "/tmp/a.png"],
    ["'./a b.jpg' ", "./a b.jpg"],
    [String.raw`../a\ b.webp`, "../a b.webp"],
    ["file:///tmp/shot%20one.PNG", "/tmp/shot one.PNG"],
  ] as const) {
    expect(pastedImage(bracket(raw))).toEqual({ raw, path });
    expect(pastedImage(raw)).toBeUndefined();
  }
  for (const text of [
    "x /tmp/a.png",
    "/image pixel.png",
    "/image /tmp/a.png",
    "/tmp/a.png /tmp/b.png",
    "/tmp/a.png\n/tmp/b.png",
    "/tmp/\u001b[31ma.png",
    "file:///tmp/%0aa.png",
    "https://example.test/a.jpg",
    "file:///tmp/a?fake.png",
    "/tmp/a.txt",
    "/tmp/a.png is an example",
  ]) {
    expect(pastedImage(bracket(text))).toBeUndefined();
  }
});

test("only a reviewed, unclipped selection can read a path, and only once", () => {
  const size = { columns: 30, rows: 2 };
  const chooser = pasteChoice(() => size);
  const selected: Array<string> = [];
  const handle = (key: string) =>
    chooser.handle(
      key,
      (p) => selected.push(p),
      () => {
        throw Error("unexpected insertion");
      },
    );
  const path = "/tmp/a long screenshot name.png";
  chooser.offer(bracket(path));
  handle("\u0001");
  chooser.panel.render(30);
  handle("\u0001");
  size.rows = 10;
  chooser.panel.render(30);
  handle("\r");
  handle(bracket("\u0001"));
  size.rows = 9;
  handle("\u0001");
  expect(selected).toEqual([]);
  chooser.panel.render(30);
  handle("\u0001");
  handle("\u0001");
  expect(selected).toEqual([path]);
});

test("clipboard bytes use the same type and size bounds as local images", () => {
  expect(() => imageBytes(Buffer.from("not an image"))).toThrow();
  expect(() => imageBytes(new Uint8Array(maxImageBytes + 1))).toThrow();
});

test("at 30×4 every approved filename is losslessly visible, including repeated spaces", () => {
  const size = { columns: 30, rows: 4 };
  const chooser = pasteChoice(() => size);
  const selected: Array<string> = [];
  const approve = () =>
    chooser.handle(
      "\u0001",
      (path) => selected.push(path),
      () => {
        throw Error();
      },
    );
  for (const separator of [" ", "    ", "%20", "\\", "界"]) {
    const path = `/tmp/a${separator}b.png`;
    expect(chooser.offer(bracket(path))).toBe(true);
    const lines = chooser.panel.render(30).map(stripTerminalSequences);
    expect(lines[1]).toBe(encodeURI(path));
    approve();
    expect(selected.pop()).toBe(path);
  }
  const long = `/tmp/a${" ".repeat(85)}b.png`;
  chooser.offer(bracket(long));
  expect(
    chooser.panel.render(30).map(stripTerminalSequences).join(""),
  ).toContain("Resize");
  approve();
  expect(selected).toEqual([]);
  size.rows = 18;
  const expanded = chooser.panel.render(30).map(stripTerminalSequences);
  expect(decodeURI(expanded.slice(1, -2).join(""))).toBe(long);
  approve();
  expect(selected).toEqual([long]);
});

test("Windows Terminal empty paste must pair with a fresh, adjacent Ctrl+V release", () => {
  const release = "\u001b[118;5:3u";
  const pair = windowsPaste(true);
  expect(pair(release, true, 0)).toBe(false);
  expect(pair(bracket(""), true, 1)).toBe(false);
  expect(pair(release, true, 2)).toBe(true);
  expect(pair(release, true, 3)).toBe(false);
  for (const data of ["caption", "/tmp/a.png"]) {
    expect(pair(bracket(data), true, 4)).toBe(false);
    expect(pair(release, true, 5)).toBe(false);
  }
  for (const args of [
    [false, true, 5],
    [true, false, 5],
    [true, true, 600],
  ] as const) {
    pair(bracket(""), args[0], 4);
    expect(pair(release, args[1], args[2])).toBe(false);
  }
  pair(bracket(""), true, 8);
  pair("x", true, 9);
  expect(pair(release, true, 10)).toBe(false);
  const other = windowsPaste(false);
  other(bracket(""), true, 11);
  expect(other(release, true, 12)).toBe(false);
});
