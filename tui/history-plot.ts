import { paint } from "./view-style.ts";
import type { Bin } from "./history.ts";

const gutter = 7;
// Partition the drawable columns once. Each mark and its entire hit area
// share the same half-open interval, even when the width is not divisible.
export function slots(width: number, n: number) {
  const edge = (i: number) => gutter + Math.floor((i * width) / n);
  return Array.from({ length: n }, (_, i) => {
    const left = edge(i),
      right = edge(i + 1);
    return { left, right, x: Math.floor((left + right - 1) / 2) };
  });
}
type Slots = ReturnType<typeof slots>;
function axis(value: number) {
  if (value >= 1_000_000) {
    return value.toExponential().replace("e+", "e");
  }
  return value >= 1000 ? value / 1000 + "k" : String(value);
}
function tickLabels(
  bins: Array<Bin>,
  layout: Slots,
  width: number,
  hits: Map<number, number>,
) {
  let next = 0,
    line = "";
  for (const [i, b] of bins.entries()) {
    const slot = layout[i];
    if (!slot) {
      continue;
    }
    const text = "#" + (b.start + 1);
    const x = Math.min(
      width - text.length,
      slot.x - Math.floor(text.length / 2),
    );
    if (x < next) {
      continue;
    }
    line = line.padEnd(x) + text;
    for (let j = x; j < line.length; j++) {
      hits.set(j, i);
    }
    next = line.length + 4;
  }
  return paint("muted", line);
}
function guide(y: number, height: number, top: number) {
  if (y === 0) {
    return "0";
  }
  if (y === height - 1) {
    return axis(top);
  }
  if (height >= 7 && y === Math.floor(height / 2) && top % 2 === 0) {
    const half = axis(top / 2);
    return half.length <= 5 ? half : "";
  }
  return "";
}
function column(
  b: Bin,
  active: boolean,
  sparse: boolean,
  level: (v: number) => number,
) {
  if (b.high < 0) {
    return () => (active ? "┊" : "");
  }
  const low = level(b.low),
    high = level(b.high);
  const single = b.start + 1 === b.end;
  const cursor = active ? "┊" : "";
  const dot = sparse ? (active ? "◉" : "●") : high % 2 ? "▀" : "▄";
  return (y: number) => {
    if (!single) {
      if (y === Math.floor(high / 2) || y === Math.floor(low / 2)) {
        return "◆";
      }
      return y * 2 > low && y * 2 < high ? "┃" : cursor;
    }
    if (y === Math.floor(high / 2)) {
      return dot;
    }
    if (sparse && y * 2 < high) {
      return active ? "║" : "│";
    }
    return cursor;
  };
}
function lanes(bins: Array<Bin>, layout: Slots, focus: number) {
  const flags = [
    ["checkpoint", "C"],
    ["edit", "E"],
    ["missing", "?"],
  ] as const;
  const rows = flags.map(([key, text]) => {
    let line = "";
    for (const [i, b] of bins.entries()) {
      const slot = layout[i];
      if (slot && b[key]) {
        line = line.padEnd(slot.x) + text;
      }
    }
    return line ? paint("warning", line) : "";
  });
  const active = layout[focus];
  rows.push(active ? paint("accent", " ".repeat(active.x) + "▲") : "");
  return rows;
}
function ink(part: Array<string>) {
  const text = part.join("");
  return text.trim() ? paint("handoff", text) : text;
}
function seriesRow(cells: Array<string>, x: number) {
  return (
    ink(cells.slice(0, x)) +
    paint("accent", cells[x] ?? "") +
    ink(cells.slice(x + 1))
  );
}
export function plot(
  bins: Array<Bin>,
  layout: Slots,
  focus: number,
  room: number,
  ticks: Map<number, number>,
  top: number,
  width: number,
) {
  const height = room > 2 ? room - 1 : room;
  const level = (v: number) => Math.round(((height * 2 - 1) * v) / top);
  const cols = bins.map((b, i) =>
    column(b, i === focus, bins.length * 3 <= width - gutter, level),
  );
  const rows: Array<string> = [];
  const x = (layout[focus]?.x ?? gutter) - gutter;
  for (let y = height - 1; y >= 0; y--) {
    const value = guide(y, height, top);
    const cells = Array<string>(width - gutter).fill(" ");
    if (value) {
      for (let i = 0; i < cells.length; i += 4) {
        cells[i] = "·";
      }
    }
    for (const [i, slot] of layout.entries()) {
      const glyph = cols[i]?.(y);
      if (glyph) {
        cells[slot.x - gutter] = glyph;
      }
    }
    rows.push(
      paint("muted", value.padStart(5) + (value ? " ┤" : " │")) +
        seriesRow(cells, x).trimEnd(),
    );
  }
  rows.push(...lanes(bins, layout, focus));
  if (room > 2) {
    rows.push(tickLabels(bins, layout, width, ticks));
  }
  return rows;
}
