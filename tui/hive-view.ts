import {
  getTerminalColorMode,
  okhslColor,
  rgbColor,
  stripTerminalSequences,
  styleText,
  truncateToWidth,
  visibleWidth,
} from "@earendil-works/pi-tui";
import type { RgbColorValue } from "@earendil-works/pi-tui";
import type { Entry } from "../src/context/inspector.ts";
import { present } from "../src/values.ts";
import { monochrome } from "./activity.ts";
import { paint, palette, luminance } from "./view-style.ts";
import type { InspectorModel } from "./inspector-model.ts";
import { category, density, hiveGrid, logOutput, weight } from "./hive.ts";

const ramp = ["·", "░", "▒", "▓", "▉", "█"];
const count = (n: number) => n.toLocaleString("en-US");
// Match the strip and the map. A shared perceptual lightness ladder keeps
// a large tool result comparable to a large reply, independent of UI accent.
const buckets = ["Shell", "Chat", "Images", "Other"] as const;
const hues = { Shell: 180, Chat: 235, Images: 302, Other: 67 };
function spectrum(light: boolean) {
  const levels = light
    ? [0.85, 0.74, 0.63, 0.51, 0.39, 0.26]
    : [0.2, 0.31, 0.42, 0.55, 0.68, 0.81];
  return new Map(
    buckets.map((name) => {
      const colors = levels.map((l) => okhslColor(hues[name], 0.85, l));
      // Just enough separation to distinguish equal neighbors, less than a heat step.
      const alternate = levels.map((l) =>
        okhslColor(hues[name], 0.85, l + (light ? -0.04 : 0.04)),
      );
      return [
        name,
        {
          colors,
          alternate,
          label: okhslColor(hues[name], 0.92, light ? 0.34 : 0.77),
        },
      ];
    }),
  );
}
const lightScale = spectrum(true),
  darkScale = spectrum(false);
function ladder(name: (typeof buckets)[number]) {
  return present(
    (luminance(palette.background) > 0.5 ? lightScale : darkScale).get(name),
  );
}
function tint(text: string, fg: RgbColorValue, bg?: RgbColorValue) {
  return monochrome
    ? text
    : styleText(text, { fg, bg }, getTerminalColorMode());
}
type Tile = {
  entry: Entry;
  level: number;
  focus: boolean;
  marked: boolean;
  dim: boolean;
  alternate: boolean;
};
function chip(tile: Tile) {
  const { entry, level, focus, marked, dim } = tile;
  if (monochrome) {
    return plainBlock(tile);
  }
  const scale = ladder(category(entry));
  const tone = present(
    (tile.alternate ? scale.alternate : scale.colors)[level],
  );
  const fg =
    luminance(palette.background) > 0.5
      ? rgbColor(0, 0, 0)
      : rgbColor(255, 255, 255);
  const bg = dim ? muted(tone) : tone;
  const fill = " ";
  if (focus) {
    return marked ? tint("▀", fg, palette.warning) : tint(fill, fg, fg);
  }
  if (marked) {
    return tint("▀", dim ? palette.dim : palette.warning, bg);
  }
  return tint(fill, bg, bg);
}
function plainBlock(tile: Tile) {
  if (tile.focus) {
    return tile.marked ? "@" : "#";
  }
  if (tile.marked) {
    return "+";
  }
  return tile.dim ? " " : present(ramp[tile.level]);
}
function muted(color: RgbColorValue) {
  const base = palette.background;
  const amount = 0.22;
  const mix = (v: number, b: number) =>
    Math.round(amount * v + (1 - amount) * b);
  return rgbColor(
    mix(color.r, base.r),
    mix(color.g, base.g),
    mix(color.b, base.b),
  );
}
function line(text: string, width: number) {
  const cut = truncateToWidth(text, width - 2);
  const clipped = monochrome ? stripTerminalSequences(cut) : cut;
  return " " + clipped + " ".repeat(width - 1 - visibleWidth(clipped));
}
function split(head: string, tail: string, w: number) {
  const space = w - 2 - visibleWidth(head) - visibleWidth(tail);
  return line(space >= 1 ? head + " ".repeat(space) + tail : head, w);
}
function tag(e: Entry) {
  const tags = [
    e.latest ? "Latest turn" : "",
    e.grouped ? `Batch lock ×${e.grouped}` : e.lock ? "Manual lock" : "",
    logOutput(e) ? "Large log" : "",
    e.summary ? `${e.origin === "model" ? "Model" : "Manual"} summary` : "",
    e.omitted ? "Omitted" : "",
    e.role === "Private !!" ? "Local only" : "",
  ];
  return tags.filter(Boolean).join(" · ");
}
function tokenPair(entries: Array<Entry>) {
  let original = 0,
    current = 0;
  for (const e of entries) {
    if (e.originalTokens === undefined || e.tokens === undefined) {
      return "Estimate unavailable";
    }
    original += e.originalTokens;
    current += e.tokens;
  }
  return original === current
    ? `~${count(current)} tokens`
    : `~${count(original)} → ${count(current)} tokens`;
}
function fitTokens(entries: Array<Entry>, room: number) {
  const full = tokenPair(entries);
  if (full.length <= room) {
    return full;
  }
  const short = full.replace(/ tokens$/u, "");
  return short.length <= room
    ? short
    : short.replaceAll(",", "").replace(" → ", "→");
}
function focused(focus: Entry, id: string, width: number) {
  const label =
    `${id} ${tint(category(focus), ladder(category(focus)).label)} ${tag(focus)}`.trimEnd();
  const tokens = fitTokens([focus], width - 3 - visibleWidth(label));
  return split(
    truncateToWidth(label, Math.max(2, width - 3 - tokens.length)),
    tokens,
    width,
  );
}
function header(m: InspectorModel, width: number, range: string) {
  const hive = m.state.hive;
  const label = paint(
    "accent",
    hive.original ? "Original heat" : "Working heat",
  );
  const kind = m.state.largest ? "Largest first" : "Oldest first";
  const title = split(label, paint("muted", range || kind), width);
  const focus = m.entry;
  const id = focus
    ? `#${count(m.snapshot.entries.length - (m.rows[m.position] ?? 0))}`
    : "";
  return [
    title,
    focus
      ? focused(focus, id, width)
      : line(
          paint(
            "warning",
            m.rows.length ? "Select a cell" : "No matches · try another filter",
          ),
          width,
        ),
  ];
}
// A proportional strip answers "where did the tokens go?" without
// changing the individual heat scale or combining attachment and text bytes.
export type InspectorHit = {
  x: number;
  end: number;
  y: number;
  action: number | string;
};
type Strip = { width: number; y: number; targets: Array<InspectorHit> };
function composition(items: Array<Entry>, m: InspectorModel, strip: Strip) {
  const { width, y, targets } = strip;
  const original = m.state.hive.original;
  const totals = { Shell: 0, Chat: 0, Images: 0, Other: 0 };
  let total = 0;
  for (const e of items) {
    const cost = weight(e, original);
    totals[category(e)] += cost;
    total += cost;
  }
  const compact =
    Object.values(totals).filter((n) => n > 0).length * 11 > width - 1;
  let bar = "",
    labels = "",
    used = 0,
    acc = 0;
  for (const [i, b] of buckets.entries()) {
    const n = totals[b];
    if (!n) {
      continue;
    }
    acc += n;
    const end = Math.round(((width - 2) * acc) / total);
    const tone = ladder(b).label;
    bar += tint(
      (monochrome ? present(["█", "▓", "▒", "░"][i]) : "━").repeat(end - used),
      tone,
    );
    const action = m.tab === b ? 0 : m.tabs.indexOf(b);
    targets.push({ x: 2 + used, end: 2 + end, y, action });
    used = end;
    const pct =
      Math.round((100 * acc) / total) - Math.round((100 * (acc - n)) / total);
    const name = compact ? present(["Sh", "Ch", "Im", "Et"][i]) : b;
    const label = `${name} ${pct || "<1"}%`;
    const x = 2 + visibleWidth(labels);
    if (x + label.length <= width) {
      targets.push({ x, end: x + label.length, y: y + 1, action });
    }
    labels += tint(label, tone) + (compact ? " " : "  ");
  }
  return [
    line(bar, width),
    line(labels.trimEnd() || "No estimated tokens", width),
  ];
}
function footer(m: InspectorModel, strip: Strip, rows: number) {
  const { width } = strip;
  const hive = m.state.hive;
  const marked = hive.marks.size > 0;
  const items = marked
    ? m.snapshot.entries.filter((e) => hive.marks.has(e.id))
    : m.rows.map((i) => present(m.snapshot.entries[i]));
  const noun = m.state.query
    ? items.length === 1
      ? "match"
      : "matches"
    : items.length === 1
      ? "cell"
      : "cells";
  const label = `${count(items.length)} ${marked ? "marked" : noun}`;
  const metrics = split(
    paint(marked ? "success" : "accent", label),
    fitTokens(items, width - 3 - label.length),
    width,
  );
  return rows === 3
    ? [metrics, ...composition(items, m, strip)]
    : [metrics].slice(0, rows);
}
export type CellHit = {
  x: number;
  y: number;
  position: number;
};
function hiveHeader(
  m: InspectorModel,
  width: number,
  range: string,
  height: number,
) {
  if (height === 1) {
    const e = m.entry;
    const label = e
      ? `#${m.snapshot.entries.length - (m.rows[m.position] ?? 0)} ${m.state.hive.original ? "Original" : "Working"} ~${weight(e, m.state.hive.original)} ${tag(e)}`
      : m.rows.length
        ? "Select a cell"
        : "No matches";
    return [
      split(
        truncateToWidth(label, Math.max(1, width - 3 - range.length)),
        paint("muted", range),
        width,
      ),
    ];
  }
  return header(m, width, range);
}
export function hiveRows(
  m: InspectorModel,
  width: number,
  height: number,
  hits: Array<CellHit>,
  targets: Array<InspectorHit>,
) {
  const h = m.state.hive;
  const g = hiveGrid(width, height, h.slots.length);
  const cursor = h.slots.indexOf(m.rows[m.position] ?? -1);
  const row = Math.floor(cursor / g.columns);
  const last = Math.ceil(h.slots.length / g.columns);
  const max = Math.max(0, last - g.rows);
  if (cursor >= 0) {
    h.top = Math.min(Math.max(h.top, row - g.rows + 1), row);
  }
  h.top = Math.max(0, Math.min(max, h.top));
  const range = !h.slots.length
    ? "Empty"
    : max === 0
      ? ""
      : `${h.top * g.columns + 1}–${Math.min((h.top + g.rows) * g.columns, h.slots.length)} / ${h.slots.length}`;
  const lines = hiveHeader(m, width, range, g.header);
  const left = Math.floor((width - g.columns) / 2);
  const inset = Math.floor((g.rows - Math.min(g.rows, last)) / 2);
  const blank = " ".repeat(width);
  for (let i = 0; i < inset; i++) {
    lines.push(blank);
  }
  for (let r = h.top; r < Math.min(h.top + g.rows, last); r++) {
    const rowText =
      " ".repeat(left) +
      cellRow(m, r, g, { x: left + 1, y: 4 + lines.length }, hits, cursor);
    const line = rowText + " ".repeat(width - visibleWidth(rowText));
    lines.push(line);
  }
  while (lines.length < g.header + g.rows) {
    lines.push(blank);
  }
  return [
    ...lines,
    ...footer(m, { width, y: 5 + lines.length, targets }, g.legend),
  ];
}

function cellRow(
  m: InspectorModel,
  r: number,
  g: ReturnType<typeof hiveGrid>,
  start: { x: number; y: number },
  hits: Array<CellHit>,
  cursor: number,
) {
  const h = m.state.hive;
  let text = "";
  for (let col = 0; col < g.columns; col++) {
    const slot = r * g.columns + col,
      index = h.slots[slot];
    if (index === undefined) {
      break;
    }
    const entry = present(m.snapshot.entries[index]);
    const position = h.positions.get(index);
    if (position !== undefined) {
      hits.push({
        x: start.x + col,
        y: start.y,
        position,
      });
    }
    text += chip({
      entry,
      level: density(weight(entry, h.original)),
      focus: cursor === slot,
      marked: h.marks.has(entry.id),
      dim: position === undefined,
      alternate: (col + r) % 2 === 1,
    });
  }
  return text;
}
