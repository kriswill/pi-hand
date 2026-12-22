import { present } from "../src/values.ts";

import { lightMode, monochrome } from "./activity.ts";
import { getMarkdownTheme } from "@earendil-works/pi-coding-agent";
import {
  Markdown,
  stripTerminalSequences,
  visibleWidth,
} from "@earendil-works/pi-tui";

import { syntaxLines } from "./syntax.ts";
import { paint } from "./view-style.ts";
export class Reply extends Markdown {
  private light = lightMode;
  private previous?: ReadonlyArray<string>;
  private styled: ReadonlyArray<string> = [];
  constructor(private source: string) {
    const theme = getMarkdownTheme();
    super(source, 0, 0, {
      ...theme,
      highlightCode: syntaxLines,
      // Pi passes the synthetic heading marker as a separate styled fragment.
      heading: (text) =>
        /^#{3,6} $/u.test(stripTerminalSequences(text))
          ? ""
          : theme.heading(text),
      codeBlockBorder: () => "",
    });
  }
  override setText(text: string) {
    this.source = text;
    super.setText(text);
  }
  override render(width: number) {
    if (this.light !== lightMode) {
      this.invalidate();
      this.light = lightMode;
    }
    const rows = super.render(width);
    if (rows !== this.previous) {
      this.previous = rows;
      this.styled = monochrome
        ? rows.map((line) => stripTerminalSequences(line))
        : tableGrid(rows, this.source);
    }
    return this.styled;
  }
}

// Pi emits unstyled GFM borders. Use the top rule as a column ruler: a
// literal │ inside a (possibly wide or ANSI-styled) cell is not a separator.
function tableGrid(rows: ReadonlyArray<string>, source: string) {
  if (!rows.some((row) => row.startsWith("┌"))) {
    return rows;
  }
  // A literal diagram can have the same shape as a grid. Prefer leaving an
  // ambiguous outline unstyled over painting the user's artwork.
  const literal = new Set(
    source.includes("┌") ? source.split("\n").map((line) => line.trim()) : [],
  );
  const output = rows.slice();
  for (let i = 0; i < rows.length; i++) {
    const top = present(rows[i]).trimEnd();
    if (!/^┌─{3,}(?:┬─{3,})*┐$/.test(top) || literal.has(top)) {
      continue;
    }
    i = styleTable(rows, output, i, top);
  }
  return output;
}
function styleTable(
  rows: ReadonlyArray<string>,
  output: Array<string>,
  i: number,
  top: string,
) {
  const separator = top
    .replace("┌", "├")
    .replaceAll("┬", "┼")
    .replace("┐", "┤");
  const bottom = top.replace("┌", "└").replaceAll("┬", "┴").replace("┐", "┘");
  const columns = new Set(Array.from(top.matchAll(/[┌┬┐]/g), (m) => m.index));
  const block: Array<string> = [];
  let divided = false;
  for (let j = i; j < rows.length; j++) {
    const row = present(rows[j]);
    const rule = row.trimEnd();
    if (j === i || rule === separator || rule === bottom) {
      block.push(paint("dim", rule) + row.slice(rule.length));
      if (rule === separator) {
        divided = true;
      }
      if (rule === bottom) {
        const complete = divided ? block : [];
        complete.forEach((line, offset) => {
          output[i + offset] = line;
        });
        return j;
      }
      continue;
    }
    if (!row.startsWith("│") || !rule.endsWith("│")) {
      break;
    }
    const line = styleRow(row, columns);
    if (!line) {
      break;
    }
    block.push(line);
  }
  return i;
}
function styleRow(row: string, columns: Set<number>) {
  let from = 0,
    column = 0,
    count = 0;
  const line = row.replaceAll("│", (bar, index: number) => {
    column += visibleWidth(row.slice(from, index));
    from = index + 1;
    const border = columns.has(column);
    column++;
    if (!border) {
      return bar;
    }
    count++;
    return paint("dim", bar);
  });
  return count === columns.size ? line : undefined;
}
