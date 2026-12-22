import { required } from "./required.ts";
import { expect, test } from "bun:test";
import { getMarkdownTheme, initTheme } from "@earendil-works/pi-coding-agent";
import {
  Markdown,
  stripTerminalSequences,
  visibleWidth,
} from "@earendil-works/pi-tui";
import { Conversation, paint } from "../tui/view.ts";
import { monochrome } from "../tui/activity.ts";

initTheme("dark");
const source =
  "| left | right |\n|---|---|\n| 界 │ 中 | `a│b` |\n| long wrapped words | **second** |";
const plain = (s: string) => stripTerminalSequences(s);
const grid = (s: string) => paint("dim", s);

test("streaming and settled tables dim only the grid at real column boundaries", () => {
  const view = new Conversation(() => {});
  const native = new Markdown(source, 0, 0, getMarkdownTheme());
  view.delta(source.slice(0, 15));
  view.render(64);
  view.delta(source.slice(15));
  const live = view.render(64).slice();
  view.endDelta();
  view.prose(source);
  expect(view.render(64)).toEqual(live);
  for (const width of [64, 23, 10, 64]) {
    const reference = native.render(width - 4);
    const body = view.render(width).slice(1);
    expect(body.map((line) => plain(line).slice(4))).toEqual(
      reference.map(plain),
    );
    if (monochrome) {
      expect(body).toEqual(body.map(plain));
    }
    for (const [i, row] of body.entries()) {
      const prefix = i ? grid(" │") + "  " : grid(" ├─ ");
      expect(row.startsWith(prefix)).toBe(true);
      expect(visibleWidth(row)).toBeLessThanOrEqual(width);
      const line = row.slice(prefix.length);
      if (width === 10) {
        continue;
      } // Pi's narrow raw Markdown fallback
      verifyGrid(line, reference, i);
    }
  }
});

test("literal diagrams in prose and code retain their native colors", () => {
  const box = "┌───┐\n│ a │\n├───┤\n│ b │\n└───┘";
  const text = `${box}\n\n\`\`\`\n${box}\n\`\`\``;
  const view = new Conversation(() => {});
  view.prose(text);
  const rows = new Markdown(text, 0, 0, getMarkdownTheme()).render(48);
  // The fence markers are hidden, but neither literal box is a GFM grid.
  const expected = rows.filter(
    (row) => plain(row).trim() && !plain(row).includes("```"),
  );
  const actual = view.render(52).filter((row) => plain(row).slice(4).trim());
  expect(actual).toEqual(
    expected.map(
      (row, i) =>
        (i % 5 === 0 ? grid(" ├─ ") : grid(" │") + "  ") +
        (monochrome ? plain(row) : row),
    ),
  );
});

function verifyGrid(line: string, reference: ReadonlyArray<string>, i: number) {
  if (plain(line).startsWith("│")) {
    expect(line.split(grid("│")).length - 1).toBe(
      monochrome ? plain(line).split("│").length - 1 : 3,
    );
    if (!monochrome) {
      expect(line.replaceAll(grid("│"), "│")).toBe(required(reference[i]));
    }
  } else {
    expect(line.trimEnd()).toBe(grid(plain(line).trimEnd()));
  }
}
