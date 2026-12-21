import {
  compositeTuiLine,
  stripTerminalSequences,
  sliceByColumn,
  styleText,
  visibleWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import { field, present } from "../src/values.ts";
import { monochrome } from "../tui/activity.ts";
import { paint, palette } from "../tui/view-style.ts";

const corners = new Set([
  "top-right",
  "top-left",
  "bottom-right",
  "bottom-left",
]);
function phrase(value: unknown) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > 140 ||
    /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value)
  ) {
    throw Error("Use 1–140 printable characters for the note and target");
  }
  return value.trim();
}
export function annotation(value: unknown) {
  const text = phrase(field(value, "text"));
  const at = field(value, "at") ?? "auto";
  if (typeof at !== "string" || (at !== "auto" && !corners.has(at))) {
    throw Error("Use auto, top-left, top-right, bottom-left or bottom-right");
  }
  const label = field(value, "target");
  return { text, at, target: label === undefined ? undefined : phrase(label) };
}
export type Annotation = ReturnType<typeof annotation>;

function card(text: string, width: number) {
  const room = Math.min(38, width - 4, Math.max(14, visibleWidth(text)));
  const edge = paint("accent", "│");
  return [
    paint("accent", `╭─ Note ${"─".repeat(room - 5)}╮`),
    ...wrapTextWithAnsi(text, room).map((line) => {
      const padded = ` ${line}${" ".repeat(Math.max(0, room - visibleWidth(line)))} `;
      return (
        edge +
        (monochrome
          ? padded
          : styleText(
              padded,
              { fg: palette.text, bg: palette.panel },
              "truecolor",
            )) +
        edge
      );
    }),
    paint("accent", `╰${"─".repeat(room + 2)}╯`),
  ];
}
export function mark(rows: Array<string>, target: string, width: number) {
  const y = rows.findIndex((row) =>
    stripTerminalSequences(row).includes(target),
  );
  if (y < 0) {
    return -1;
  }
  const row = present(rows[y]);
  const plain = stripTerminalSequences(row);
  const x = visibleWidth(plain.slice(0, plain.indexOf(target)));
  const ink = monochrome
    ? target
    : styleText(
        target,
        { fg: palette.background, bg: palette.accent, bold: true },
        "truecolor",
      );
  rows[y] = compositeTuiLine(row, ink, x, visibleWidth(target), width);
  return y;
}

// Protect the whole target row, including surrounding labels and shortcuts.
// If neither end is free, use the preview footer instead of obscuring it.
export function annotate(rows: Array<string>, width: number, note: Annotation) {
  if (width < 18) {
    return note.text;
  }
  const target = note.target ? mark(rows, note.target, width) : -1;
  if (note.target && target < 0) {
    return `Resize to see ${note.target} · ${note.text}`;
  }
  const box = card(note.text, width);
  return place(rows, width, box, target, note.at) ? undefined : note.text;
}
function place(
  rows: Array<string>,
  width: number,
  box: Array<string>,
  target: number,
  at: string,
) {
  const size = visibleWidth(present(box[0]));
  const margin = rows.length >= box.length + 2 ? 1 : 0;
  const left = width > size + 1 ? 1 : 0;
  const right = width - left - size;
  const bottom = rows.length - margin - box.length;
  const fits = (y: number) =>
    target < 0 || target < y - 1 || target > y + box.length;
  const preferred = (x: number, y: number) =>
    at !== "auto" &&
    y === (at.startsWith("top") ? margin : bottom) &&
    x === (at.endsWith("left") ? left : right);
  let best: { x: number; y: number; score: number } | undefined;
  for (let y = margin; y <= bottom; y++) {
    if (!fits(y)) {
      continue;
    }
    for (const x of [right, left]) {
      const score = preferred(x, y)
        ? -1
        : covered(rows, x, y, size, box.length);
      if (!best || score < best.score) {
        best = { x, y, score };
      }
    }
  }
  if (!best) {
    return false;
  }
  const { x, y } = best;
  for (const [i, line] of box.entries()) {
    rows[y + i] = compositeTuiLine(present(rows[y + i]), line, x, size, width);
  }
  return true;
}
function covered(
  rows: Array<string>,
  x: number,
  y: number,
  width: number,
  height: number,
) {
  return rows.slice(y, y + height).reduce((total, row) => {
    const part = sliceByColumn(row, x, width, true);
    // Colored spaces can be the Hive map, not unused screen real estate.
    const pixels = part.match(/\[([0-9;]*;)?48;/gu)?.length ?? 0;
    return (
      total +
      pixels +
      visibleWidth(stripTerminalSequences(part).replaceAll(/\s/gu, ""))
    );
  }, 0);
}
